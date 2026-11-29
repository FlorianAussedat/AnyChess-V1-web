package expo.modules.voskasr

import android.Manifest
import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.StatFs
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.ZipInputStream

class VoskAsrModule : Module() {
  private val io = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "vosk-asr").apply { isDaemon = true }
  }
  private val cancelDownload = AtomicBoolean(false)
  private val pauseDownload = AtomicBoolean(false)
  private val activeTransferId = AtomicInteger(0)
  private val activeSession = AtomicInteger(-1)
  /** Latest start requested by JS. A stop or a newer start supersedes an older one. */
  private val requestedSession = AtomicInteger(-1)
  private val lastLoadError = AtomicReference<String?>(null)

  private var model: Model? = null
  private var modelPath: String? = null
  private var recognizer: Recognizer? = null
  private var speech: SpeechService? = null
  private var grammarJson: String = "[]"

  private val context: android.content.Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
  override fun definition() = ModuleDefinition {
    Name("VoskAsr")

    Events("onResult", "onError", "onProgress", "onDownloadDone")

    // transferId is optional for older JS clients; new ones always pass it.
    AsyncFunction("download") { url: String, destPath: String, sha256: String, transferId: Int? ->
      val id = transferId ?: activeTransferId.incrementAndGet()
      // Signal any in-flight transfer to stop, then queue this id on the single worker.
      cancelDownload.set(true)
      pauseDownload.set(false)
      activeTransferId.set(id)
      io.submit<Unit> {
        cancelDownload.set(false)
        pauseDownload.set(false)
        if (activeTransferId.get() != id) {
          sendEvent(
            "onDownloadDone",
            mapOf("ok" to false, "reason" to "cancelled", "transferId" to id),
          )
          return@submit
        }
        try {
          downloadFile(url, File(destPath), sha256, id)
          if (activeTransferId.get() != id) {
            sendEvent(
              "onDownloadDone",
              mapOf("ok" to false, "reason" to "cancelled", "transferId" to id),
            )
            return@submit
          }
          sendEvent(
            "onDownloadDone",
            mapOf("ok" to true, "path" to destPath, "transferId" to id),
          )
        } catch (err: Exception) {
          if (activeTransferId.get() != id) {
            sendEvent(
              "onDownloadDone",
              mapOf("ok" to false, "reason" to "cancelled", "transferId" to id),
            )
            return@submit
          }
          if (cancelDownload.get()) {
            sendEvent(
              "onDownloadDone",
              mapOf("ok" to false, "reason" to "cancelled", "transferId" to id),
            )
          } else {
            sendEvent(
              "onDownloadDone",
              mapOf(
                "ok" to false,
                "reason" to reasonOf(err),
                "message" to (err.message ?: ""),
                "transferId" to id,
              ),
            )
          }
        }
      }
    }

    Function("cancelDownload") {
      cancelDownload.set(true)
    }

    Function("pauseDownload") {
      pauseDownload.set(true)
    }

    Function("freeBytes") {
      StatFs(context.filesDir.absolutePath).availableBytes.toDouble()
    }

    Function("zipBytes") { language: String ->
      val safe = if (language == "en") "en" else "fr"
      val zip = File(context.filesDir, "vosk/$safe.download.zip")
      if (zip.isFile) zip.length().toDouble() else 0.0
    }

    Function("paths") { language: String ->
      val safe = if (language == "en") "en" else "fr"
      val base = File(context.filesDir, "vosk")
      val root = File(base, safe)
      mapOf(
        // The archive stays beside the model directory so install can replace the directory.
        "zip" to File(base, "$safe.download.zip").absolutePath,
        "root" to root.absolutePath,
      )
    }

    Function("status") { language: String, directory: String ->
      val safe = if (language == "en") "en" else "fr"
      val root = File(context.filesDir, "vosk/$safe")
      val modelDir = File(root, directory)
      val ready = File(root, "READY")
      val filesOk = modelTreeOk(modelDir)
      val marked = ready.isFile && ready.readText().trim() == directory
      when {
        marked && filesOk -> "installed"
        // Complete tree without READY: load/prepare only, no re-download.
        filesOk -> "unpacked"
        // Incomplete/partial trees used to report "unpacked", which locked the
        // UI into repairOnly forever (Download ↔ Retry). Treat them as missing
        // so the session can download (or wipe + reinstall from zip).
        else -> "missing"
      }
    }

    Function("clearModel") { language: String, keepZip: Boolean ->
      val safe = if (language == "en") "en" else "fr"
      val root = File(context.filesDir, "vosk/$safe")
      if (root.exists()) root.deleteRecursively()
      if (!keepZip) File(context.filesDir, "vosk/$safe.download.zip").delete()
      if (modelPath?.startsWith(root.absolutePath) == true) {
        recognizer?.close()
        recognizer = null
        model?.close()
        model = null
        modelPath = null
      }
      true
    }

    /** True when the APK ships the language zip under assets/vosk/. */
    Function("hasBundledModel") { language: String ->
      bundledAssetExists(if (language == "en") "en" else "fr")
    }

    /**
     * Prepare + load one language from the APK asset. Reuses a valid on-disk
     * tree. No network. Only this language is loaded into memory.
     */
    AsyncFunction("ensureFromAssets") { language: String, directory: String, sha256: String ->
      try {
        io.submit<String> {
          ensureModelFromAssets(language, directory, sha256)
        }.get()
      } catch (err: ExecutionException) {
        throw remapAsyncError(err)
      }
    }

    AsyncFunction("diagnose") { language: String, directory: String, probeLoad: Boolean ->
      io.submit<Map<String, Any?>> {
        buildLanguageDiagnose(language, directory, probeLoad)
      }.get()
    }

    AsyncFunction("diagnoseAll") { probeLoad: Boolean ->
      io.submit<Map<String, Any?>> {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)
        val variantLabel = when {
          context.packageName.endsWith(".preview") -> "preview"
          context.packageName.endsWith(".dev") -> "development"
          else -> "release"
        }
        mapOf(
          "capturedAt" to System.currentTimeMillis().toDouble(),
          "packageName" to context.packageName,
          "variant" to variantLabel,
          "androidSdk" to Build.VERSION.SDK_INT,
          "device" to "${Build.MANUFACTURER} ${Build.MODEL}",
          "abis" to Build.SUPPORTED_ABIS.toList(),
          "freeBytes" to StatFs(context.filesDir.absolutePath).availableBytes.toDouble(),
          "totalMemoryMb" to if (am != null) (memInfo.totalMem / (1024.0 * 1024.0)) else null,
          "availMemoryMb" to if (am != null) (memInfo.availMem / (1024.0 * 1024.0)) else null,
          "voskMaven" to "com.alphacephei:vosk-android:0.3.75",
          "nativeLibLoaded" to probeNativeLib(),
          "bundledFr" to bundledAssetExists("fr"),
          "bundledEn" to bundledAssetExists("en"),
          "languages" to listOf(
            buildLanguageDiagnose("fr", "vosk-model-small-fr-0.22", probeLoad),
            buildLanguageDiagnose("en", "vosk-model-small-en-us-0.15", probeLoad),
          ),
        )
      }.get()
    }

    AsyncFunction("install") { zipPath: String, destDir: String, sha256: String, directory: String ->
      try {
        io.submit<String> {
          unpackZip(File(zipPath), File(destDir), sha256, directory)
        }.get()
      } catch (err: ExecutionException) {
        throw remapAsyncError(err)
      }
    }

    AsyncFunction("load") { path: String ->
      try {
        io.submit<Unit> {
          loadModelAt(path, allowRetune = true)
        }.get()
      } catch (err: ExecutionException) {
        throw remapAsyncError(err)
      }
    }

    Function("setGrammar") { json: String ->
      grammarJson = if (json.isBlank()) "[]" else json
      io.execute { recognizer?.setGrammar(grammarJson) }
    }

    Function("hasMicPermission") {
      ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
        PackageManager.PERMISSION_GRANTED
    }

    AsyncFunction("start") { sessionId: Int ->
      requestedSession.set(sessionId)
      io.submit<Unit> {
        if (requestedSession.get() != sessionId) return@submit
        if (!hasPermission()) throw IllegalStateException("permission")
        val rec = recognizer ?: throw IllegalStateException("model")
        stopListening()
        if (requestedSession.get() != sessionId) return@submit
        rec.setGrammar(grammarJson)
        activeSession.set(sessionId)
        val service = SpeechService(rec, SAMPLE_RATE)
        speech = service
        service.startListening(listener)
      }.get()
    }

    Function("stop") {
      requestedSession.set(-1)
      activeSession.set(-1)
      io.execute { stopListening() }
    }

    OnDestroy {
      cancelDownload.set(true)
      requestedSession.set(-1)
      activeSession.set(-1)
      io.execute {
        stopListening()
        recognizer?.close()
        recognizer = null
        model?.close()
        model = null
      }
    }

    OnActivityEntersBackground {
      requestedSession.set(-1)
      activeSession.set(-1)
      io.execute { stopListening() }
    }
  }

  private fun bundledAssetName(safe: String): String = "vosk/$safe.model.zip"

  private fun bundledAssetExists(safe: String): Boolean {
    return try {
      context.assets.open(bundledAssetName(safe)).close()
      true
    } catch (_: Exception) {
      false
    }
  }

  private fun bundledAssetLength(safe: String): Long {
    return try {
      context.assets.openFd(bundledAssetName(safe)).use { it.length }
    } catch (_: Exception) {
      -1L
    }
  }

  private fun copyBundledAsset(safe: String, dest: File) {
    dest.parentFile?.mkdirs()
    if (dest.exists()) dest.delete()
    val total = bundledAssetLength(safe)
    context.assets.open(bundledAssetName(safe)).use { input ->
      FileOutputStream(dest).use { output ->
        val buffer = ByteArray(256 * 1024)
        var copied = 0L
        while (true) {
          val n = input.read(buffer)
          if (n <= 0) break
          output.write(buffer, 0, n)
          copied += n
          if (total > 0L) {
            sendEvent(
              "onProgress",
              mapOf(
                "received" to copied.toDouble(),
                "total" to total.toDouble(),
                "transferId" to -1,
              ),
            )
          }
        }
      }
    }
  }

  /**
   * Install one language from APK assets into filesDir, then load it.
   * Valid existing trees are reused. The temporary zip is deleted after unpack
   * so repair always re-reads the immutable APK asset (airplane-mode safe).
   */
  private fun ensureModelFromAssets(language: String, directory: String, sha256: String): String {
    val safe = if (language == "en") "en" else "fr"
    val root = File(context.filesDir, "vosk/$safe")
    val modelDir = File(root, directory)
    val ready = File(root, "READY")
    if (ready.isFile && ready.readText().trim() == directory && modelTreeOk(modelDir)) {
      loadModelAt(modelDir.absolutePath, allowRetune = true)
      return modelDir.absolutePath
    }
    if (modelTreeOk(modelDir)) {
      loadModelAt(modelDir.absolutePath, allowRetune = true)
      return modelDir.absolutePath
    }
    if (!bundledAssetExists(safe)) {
      lastLoadError.set("bundled-missing:$safe")
      throw IllegalStateException("incompatible")
    }
    val assetBytes = bundledAssetLength(safe).coerceAtLeast(40_000_000L)
    val free = StatFs(context.filesDir.absolutePath).availableBytes
    // Zip copy + unpack coexist briefly; keep an 8 MiB margin.
    val need = assetBytes + 80_000_000L + 8_000_000L
    if (free < need) {
      lastLoadError.set("bundled-space:free=$free need=$need")
      throw IllegalStateException("space")
    }
    val zip = File(context.filesDir, "vosk/$safe.download.zip")
    try {
      copyBundledAsset(safe, zip)
      if (!sha256.equals(hashFile(zip), ignoreCase = true)) {
        zip.delete()
        lastLoadError.set("bundled-sha-mismatch:$safe")
        throw IllegalStateException("integrity")
      }
      val path = unpackZip(zip, root, sha256, directory)
      zip.delete()
      loadModelAt(path, allowRetune = true)
      return path
    } catch (err: Exception) {
      zip.delete()
      throw err
    }
  }

  private fun hasPermission(): Boolean {
    return ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
      PackageManager.PERMISSION_GRANTED
  }

  private fun stopListening() {
    try {
      speech?.stop()
    } catch (_: Exception) {
    }
    try {
      speech?.shutdown()
    } catch (_: Exception) {
    }
    speech = null
  }

  private val listener = object : RecognitionListener {
    override fun onPartialResult(hypothesis: String?) = Unit

    override fun onResult(hypothesis: String?) {
      emitHypothesis(hypothesis)
    }

    override fun onFinalResult(hypothesis: String?) {
      emitHypothesis(hypothesis)
    }

    override fun onError(exception: Exception?) {
      sendEvent(
        "onError",
        mapOf(
        "session" to activeSession.get(),
        "message" to (exception?.message ?: "recognition"),
        ),
      )
    }

    override fun onTimeout() = Unit
  }

  private fun emitHypothesis(hypothesis: String?) {
    if (hypothesis.isNullOrBlank()) return
    val alternatives = parseAlternatives(hypothesis)
    if (alternatives.isEmpty()) return
    sendEvent(
      "onResult",
      mapOf(
        "session" to activeSession.get(),
        "alternatives" to alternatives,
      ),
    )
  }

  private fun downloadFile(url: String, dest: File, expectedSha: String, transferId: Int) {
    downloadFile(url, dest, expectedSha, transferId, resume = true)
  }

  private fun downloadFile(
    url: String,
    dest: File,
    expectedSha: String,
    transferId: Int,
    resume: Boolean,
  ) {
    dest.parentFile?.mkdirs()
    var existing = if (resume && dest.exists()) dest.length() else 0L
    if (!resume && dest.exists()) dest.delete()
    val connection = open(url, existing)
    try {
      val code = connection.responseCode
      if (code == 416 && existing > 0L && resume) {
        connection.disconnect()
        if (expectedSha.equals(hashFile(dest), ignoreCase = true)) return
        dest.delete()
        downloadFile(url, dest, expectedSha, transferId, resume = false)
        return
      }
      if (code != HttpURLConnection.HTTP_PARTIAL && code != HttpURLConnection.HTTP_OK) {
        throw IllegalStateException("network")
      }
      if (code == HttpURLConnection.HTTP_OK) existing = 0L
      val totalHeader = connection.getHeaderField("Content-Length")?.toLongOrNull() ?: -1L
      val total = if (code == HttpURLConnection.HTTP_PARTIAL && totalHeader >= 0) {
        existing + totalHeader
      } else {
        totalHeader
      }
      val stat = StatFs(dest.parentFile?.absolutePath ?: dest.absolutePath)
      val remaining = if (total > existing) total - existing else if (total > 0) total else 0
      if (total > 0 && stat.availableBytes < remaining + UNPACK_HEADROOM) {
        throw IllegalStateException("space")
      }
      connection.inputStream.use { input ->
        FileOutputStream(dest, code == HttpURLConnection.HTTP_PARTIAL).use { output ->
          val buffer = ByteArray(64 * 1024)
          var received = existing
          while (true) {
            if (activeTransferId.get() != transferId) throw IllegalStateException("cancelled")
            if (cancelDownload.get()) throw IllegalStateException("cancelled")
            if (pauseDownload.get()) throw IllegalStateException("paused")
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
            received += read
            sendEvent(
              "onProgress",
              mapOf(
                "received" to received.toDouble(),
                "total" to total.toDouble(),
                "transferId" to transferId,
              ),
            )
          }
        }
      }
    } finally {
      connection.disconnect()
    }
    if (!expectedSha.equals(hashFile(dest), ignoreCase = true)) {
      dest.delete()
      throw IllegalStateException("integrity")
    }
  }

  private fun open(url: String, existing: Long): HttpURLConnection {
    val connection = (URL(url).openConnection() as HttpURLConnection).apply {
      instanceFollowRedirects = true
      connectTimeout = 20_000
      readTimeout = 60_000
      if (existing > 0L) setRequestProperty("Range", "bytes=$existing-")
    }
    connection.connect()
    return connection
  }

  private fun hashFile(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { byte -> "%02x".format(byte) }
  }

  private fun unzip(zip: File, dest: File) {
    ZipInputStream(FileInputStream(zip)).use { input ->
      while (true) {
        val entry = input.nextEntry ?: break
        val out = File(dest, entry.name)
        val canonicalDest = dest.canonicalPath + File.separator
        if (!out.canonicalPath.startsWith(canonicalDest) && out.canonicalPath != dest.canonicalPath) {
          throw IllegalStateException("integrity")
        }
        if (entry.isDirectory) {
          out.mkdirs()
        } else {
          out.parentFile?.mkdirs()
          FileOutputStream(out).use { output -> input.copyTo(output) }
        }
        input.closeEntry()
      }
    }
  }

  private fun parseAlternatives(hypothesis: String): List<Map<String, Any>> {
    val json = try {
      JSONObject(hypothesis)
    } catch (_: Exception) {
      return emptyList()
    }
    val list = mutableListOf<Map<String, Any>>()
    val alternatives = json.optJSONArray("alternatives")
    if (alternatives != null) {
      for (i in 0 until alternatives.length()) {
        val item = alternatives.optJSONObject(i) ?: continue
        addAlternative(list, item.optString("text"), item.optDouble("confidence", 0.0))
      }
    } else {
      addAlternative(list, json.optString("text"), 0.0)
    }
    return list
  }

  private fun addAlternative(list: MutableList<Map<String, Any>>, raw: String, score: Double) {
    val text = raw.split(Regex("\\s+")).filter { it.isNotBlank() && it != "[unk]" }.joinToString(" ")
    // Keep an empty hypothesis when the best path is unknown, so a weaker chess fragment cannot win.
    if (text.isBlank()) {
      if (raw.isNotBlank()) list.add(mapOf("text" to "", "score" to score))
      return
    }
    list.add(mapOf("text" to text, "score" to score))
  }

  private fun reasonOf(err: Exception): String {
    val message = (err.message ?: "").lowercase()
    return when {
      message.contains("integrity") || message.contains("incompatible") -> message
      message.contains("enospc") || message.contains("no space") -> "space"
      message.contains("paused") -> "paused"
      message.contains("cancelled") -> "cancelled"
      message.contains("load") -> "load"
      else -> "network"
    }
  }

  private fun remapAsyncError(err: ExecutionException): Exception {
    val cause = err.cause
    if (cause is IllegalStateException) return cause
    if (cause is Exception) return IllegalStateException(cause.message ?: "load", cause)
    return IllegalStateException(err.message ?: "load", err)
  }

  private fun tuneDecoder(modelDir: File) {
    val conf = File(modelDir, "conf/model.conf")
    if (!conf.isFile) return
    val text = conf.readText()
    val match = Regex("(?m)^--lattice-beam=(\\S+)").find(text) ?: return
    val value = match.groupValues[1].toDoubleOrNull() ?: return
    if (value >= 4.0) return
    val tuned = text
      .replace(Regex("(?m)^--beam=.*$"), "--beam=15.0")
      .replace(Regex("(?m)^--lattice-beam=.*$"), "--lattice-beam=8.0")
      .replace(Regex("(?m)^--max-active=.*$"), "--max-active=7000")
    if (tuned != text) conf.writeText(tuned)
  }

  private fun requiredFiles(): List<Pair<String, Long>> = listOf(
    "am/final.mdl" to 1_000_000L,
    "conf/model.conf" to 40L,
    "conf/mfcc.conf" to 20L,
    "graph/HCLr.fst" to 1_000_000L,
    "graph/Gr.fst" to 1_000_000L,
    "graph/phones/word_boundary.int" to 10L,
    "ivector/final.ie" to 1_000_000L,
    "ivector/final.dubm" to 1_000L,
    "ivector/final.mat" to 1_000L,
    "ivector/global_cmvn.stats" to 10L,
    "ivector/splice.conf" to 1L,
  )

  private fun modelTreeOk(modelDir: File): Boolean {
    if (!modelDir.isDirectory) return false
    return requiredFiles().all { (relative, minBytes) ->
      val file = File(modelDir, relative)
      file.isFile && file.length() >= minBytes
    }
  }

  private fun fileDiag(modelDir: File): List<Map<String, Any?>> {
    return requiredFiles().map { (relative, minBytes) ->
      val file = File(modelDir, relative)
      val bytes = if (file.isFile) file.length() else 0L
      mapOf(
        "relativePath" to relative,
        "exists" to file.isFile,
        "bytes" to bytes.toDouble(),
        "minBytes" to minBytes.toDouble(),
        "ok" to (file.isFile && bytes >= minBytes),
      )
    }
  }

  private fun expectedSha(language: String): String {
    return if (language == "en") {
      "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498"
    } else {
      "cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad"
    }
  }

  private fun unpackZip(zip: File, root: File, sha256: String, directory: String): String {
    val zipCanon = zip.canonicalPath
    val rootPrefix = root.canonicalPath + File.separator
    if (zipCanon == root.canonicalPath || zipCanon.startsWith(rootPrefix)) {
      throw IllegalStateException("integrity")
    }
    if (!zip.isFile) {
      throw IllegalStateException("integrity")
    }
    if (!sha256.equals(hashFile(zip), ignoreCase = true)) {
      zip.delete()
      throw IllegalStateException("integrity")
    }
    val previousReady = File(root, "READY")
    if (previousReady.exists()) previousReady.delete()
    if (root.exists()) root.deleteRecursively()
    root.mkdirs()
    unzip(zip, root)
    val modelDir = File(root, directory)
    if (!modelTreeOk(modelDir)) {
      val detail = fileDiag(modelDir)
        .filter { it["ok"] != true }
        .joinToString(",") { "${it["relativePath"]}=${it["bytes"]}" }
      root.deleteRecursively()
      lastLoadError.set("unpack-incomplete:$detail")
      throw IllegalStateException("incompatible")
    }
    return modelDir.absolutePath
  }

  /**
   * Load a model directory into the native engine.
   * READY is written only after Model() succeeds.
   * When the tree is incomplete or Model() fails and a verified zip remains,
   * re-extract once so existing installs can heal without a new download.
   */
  private fun loadModelAt(path: String, allowRetune: Boolean) {
    if (modelPath == path && model != null) {
      val modelDir = File(path)
      File(modelDir.parentFile, "READY").writeText(modelDir.name)
      lastLoadError.set(null)
      return
    }
    stopListening()
    recognizer?.close()
    recognizer = null
    model?.close()
    model = null
    modelPath = null

    val modelDir = File(path)
    val root = modelDir.parentFile
      ?: throw IllegalStateException("load:missing-parent:$path")
    val language = root.name
    val zip = File(context.filesDir, "vosk/$language.download.zip")
    val sha = expectedSha(language)

    if (!modelTreeOk(modelDir) && zip.isFile) {
      try {
        unpackZip(zip, root, sha, modelDir.name)
      } catch (err: Exception) {
        lastLoadError.set("repair-unpack:${err.message}")
        throw IllegalStateException("load", err)
      }
    }
    if (!modelTreeOk(modelDir)) {
      val detail = fileDiag(modelDir)
        .filter { it["ok"] != true }
        .joinToString(",") { "${it["relativePath"]}=${it["bytes"]}" }
      lastLoadError.set("tree-incomplete:$detail")
      File(root, "READY").delete()
      throw IllegalStateException("load")
    }

    if (allowRetune) tuneDecoder(modelDir)

    try {
      model = Model(path)
    } catch (first: Exception) {
      model = null
      val firstDetail = describeThrowable(first)
      lastLoadError.set("model-ctor:$firstDetail")
      if (zip.isFile) {
        try {
          unpackZip(zip, root, sha, modelDir.name)
          if (allowRetune) tuneDecoder(modelDir)
          model = Model(path)
          lastLoadError.set("repaired-after:$firstDetail")
        } catch (second: Exception) {
          model = null
          modelPath = null
          File(root, "READY").delete()
          lastLoadError.set("model-ctor-retry:${describeThrowable(second)}|first:$firstDetail")
          throw IllegalStateException("load", second)
        }
      } else {
        modelPath = null
        File(root, "READY").delete()
        throw IllegalStateException("load", first)
      }
    }

    modelPath = path
    recognizer = Recognizer(model, SAMPLE_RATE, grammarJson).also {
      it.setMaxAlternatives(MAX_ALTERNATIVES)
      it.setWords(true)
    }
    File(root, "READY").writeText(modelDir.name)
    if (lastLoadError.get()?.startsWith("repaired-after:") != true) {
      lastLoadError.set(null)
    }
    zip.delete()
  }

  private fun describeThrowable(err: Throwable): String {
    val parts = mutableListOf<String>()
    var cur: Throwable? = err
    var depth = 0
    while (cur != null && depth < 4) {
      parts.add("${cur.javaClass.simpleName}:${cur.message ?: ""}")
      cur = cur.cause
      depth += 1
    }
    return parts.joinToString(" <- ")
  }

  private fun probeNativeLib(): Boolean {
    return try {
      System.loadLibrary("vosk")
      true
    } catch (_: UnsatisfiedLinkError) {
      // Already loaded by vosk-android, or unavailable.
      try {
        Class.forName("org.vosk.Model")
        true
      } catch (_: Throwable) {
        false
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun buildLanguageDiagnose(
    language: String,
    directory: String,
    probeLoad: Boolean,
  ): Map<String, Any?> {
    val safe = if (language == "en") "en" else "fr"
    val root = File(context.filesDir, "vosk/$safe")
    val modelDir = File(root, directory)
    val zip = File(context.filesDir, "vosk/$safe.download.zip")
    val ready = File(root, "READY")
    val files = fileDiag(modelDir)
    val treeOk = modelTreeOk(modelDir)
    val status = when {
      ready.isFile && ready.readText().trim() == directory && treeOk -> "installed"
      treeOk -> "unpacked"
      modelDir.isDirectory -> "incomplete"
      else -> "missing"
    }
    var zipShaOk: Boolean? = null
    if (zip.isFile) {
      zipShaOk = expectedSha(safe).equals(hashFile(zip), ignoreCase = true)
    }
    var loadProbeOk: Boolean? = null
    var loadProbeError: String? = null
    if (probeLoad && treeOk) {
      try {
        val probe = Model(modelDir.absolutePath)
        probe.close()
        loadProbeOk = true
      } catch (err: Exception) {
        loadProbeOk = false
        loadProbeError = describeThrowable(err)
        lastLoadError.set(loadProbeError)
      }
    }
    return mapOf(
      "language" to safe,
      "status" to status,
      "zipPath" to zip.absolutePath,
      "zipBytes" to if (zip.isFile) zip.length().toDouble() else 0.0,
      "zipShaOk" to zipShaOk,
      "bundledAsset" to bundledAssetExists(safe),
      "bundledAssetBytes" to bundledAssetLength(safe).toDouble(),
      "rootPath" to root.absolutePath,
      "modelPath" to modelDir.absolutePath,
      "readyMarker" to if (ready.isFile) ready.readText().trim() else null,
      "files" to files,
      "treeOk" to treeOk,
      "lastLoadError" to lastLoadError.get(),
      "loadProbeOk" to loadProbeOk,
      "loadProbeError" to loadProbeError,
      "loadedInProcess" to (modelPath == modelDir.absolutePath && model != null),
    )
  }

  companion object {
    private const val SAMPLE_RATE = 16000.0f
    private const val MAX_ALTERNATIVES = 8
    /** Zip and unpacked model overlap, plus a small margin. */
    private const val UNPACK_HEADROOM = 80_000_000L
  }
}
