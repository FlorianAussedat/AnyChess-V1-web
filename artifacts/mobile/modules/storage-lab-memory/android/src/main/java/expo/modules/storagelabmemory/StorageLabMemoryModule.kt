package expo.modules.storagelabmemory

import android.app.ActivityManager
import android.content.Context
import android.os.Debug
import android.os.Process
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Lab-only memory probe. Samples process PSS via [ActivityManager.getProcessMemoryInfo]
 * and [Debug.MemoryInfo]. A single sample is never a guaranteed peak — the sampler
 * tracks the observed max across the sampling window.
 *
 * vc12: also records wall-clock timestamps for first/last sample so the lab can
 * report requested vs observed interval and diagnose missed samples.
 */
class StorageLabMemoryModule : Module() {
  private val sampler = Executors.newSingleThreadScheduledExecutor { r ->
    Thread(r, "storage-lab-memory").apply { isDaemon = true }
  }
  private var future: ScheduledFuture<*>? = null
  private val peakPssKb = AtomicLong(0)
  private val sampleCount = AtomicLong(0)
  private val lastPssKb = AtomicLong(-1)
  private val firstSampleAtMs = AtomicLong(-1)
  private val lastSampleAtMs = AtomicLong(-1)
  private val windowStartedAtMs = AtomicLong(-1)
  private val requestedIntervalMs = AtomicLong(-1)

  private val context: Context
    get() = appContext.reactContext
      ?: throw IllegalStateException("React context unavailable")

  private fun readPssKb(): Long {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val infos = am.getProcessMemoryInfo(intArrayOf(Process.myPid()))
    if (infos.isNotEmpty()) {
      return infos[0].totalPss.toLong()
    }
    val mi = Debug.MemoryInfo()
    Debug.getMemoryInfo(mi)
    return mi.totalPss.toLong()
  }

  private fun recordSample(pss: Long) {
    val now = System.currentTimeMillis()
    lastPssKb.set(pss)
    peakPssKb.updateAndGet { cur -> if (pss > cur) pss else cur }
    sampleCount.incrementAndGet()
    firstSampleAtMs.compareAndSet(-1, now)
    lastSampleAtMs.set(now)
  }

  override fun definition() = ModuleDefinition {
    Name("StorageLabMemory")

    AsyncFunction("sampleOnce") {
      val pss = readPssKb()
      recordSample(pss)
      mapOf(
        "pssKb" to pss,
        "peakPssKb" to peakPssKb.get(),
        "sampleCount" to sampleCount.get(),
        "sampledAtMs" to System.currentTimeMillis(),
        "note" to "Point sample — not a guaranteed absolute peak",
      )
    }

    AsyncFunction("startSampling") { intervalMs: Int ->
      val period = intervalMs.coerceIn(50, 5_000).toLong()
      peakPssKb.set(0)
      sampleCount.set(0)
      lastPssKb.set(-1)
      firstSampleAtMs.set(-1)
      lastSampleAtMs.set(-1)
      requestedIntervalMs.set(period)
      windowStartedAtMs.set(System.currentTimeMillis())
      future?.cancel(false)
      future = sampler.scheduleAtFixedRate(
        {
          try {
            recordSample(readPssKb())
          } catch (_: Throwable) {
            // keep sampler alive
          }
        },
        0,
        period,
        TimeUnit.MILLISECONDS,
      )
      mapOf(
        "started" to true,
        "intervalMs" to period,
        "windowStartedAtMs" to windowStartedAtMs.get(),
        "note" to "Observed peak across samples; absolute peak may be missed between ticks",
      )
    }

    AsyncFunction("stopSampling") {
      val stoppedAt = System.currentTimeMillis()
      future?.cancel(false)
      future = null
      val count = sampleCount.get()
      val first = firstSampleAtMs.get()
      val last = lastSampleAtMs.get()
      val requested = requestedIntervalMs.get()
      val windowStart = windowStartedAtMs.get()
      val windowMs = if (windowStart > 0) stoppedAt - windowStart else -1L
      val observedIntervalMs =
        if (count >= 2 && first > 0 && last > first) (last - first).toDouble() / (count - 1) else -1.0
      val expectedSamples =
        if (requested > 0 && windowMs > 0) (windowMs / requested) + 1 else -1L
      val missed =
        if (expectedSamples > 0 && count >= 0) (expectedSamples - count).coerceAtLeast(0) else -1L
      mapOf(
        "peakPssKb" to peakPssKb.get(),
        "lastPssKb" to lastPssKb.get(),
        "sampleCount" to count,
        "requestedIntervalMs" to requested,
        "observedIntervalMs" to observedIntervalMs,
        "firstSampleAtMs" to first,
        "lastSampleAtMs" to last,
        "windowStartedAtMs" to windowStart,
        "windowEndedAtMs" to stoppedAt,
        "windowMs" to windowMs,
        "expectedSampleCount" to expectedSamples,
        "missedSampleEstimate" to missed,
        "note" to "Observed peak only — not a guaranteed absolute peak",
      )
    }

    AsyncFunction("resetPeak") {
      peakPssKb.set(0)
      sampleCount.set(0)
      lastPssKb.set(-1)
      firstSampleAtMs.set(-1)
      lastSampleAtMs.set(-1)
      windowStartedAtMs.set(-1)
      requestedIntervalMs.set(-1)
      mapOf("reset" to true)
    }
  }
}
