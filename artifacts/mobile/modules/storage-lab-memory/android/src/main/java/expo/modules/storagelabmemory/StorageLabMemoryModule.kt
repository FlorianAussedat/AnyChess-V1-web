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
 */
class StorageLabMemoryModule : Module() {
  private val sampler = Executors.newSingleThreadScheduledExecutor { r ->
    Thread(r, "storage-lab-memory").apply { isDaemon = true }
  }
  private var future: ScheduledFuture<*>? = null
  private val peakPssKb = AtomicLong(0)
  private val sampleCount = AtomicLong(0)
  private val lastPssKb = AtomicLong(-1)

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

  override fun definition() = ModuleDefinition {
    Name("StorageLabMemory")

    AsyncFunction("sampleOnce") {
      val pss = readPssKb()
      lastPssKb.set(pss)
      peakPssKb.updateAndGet { cur -> if (pss > cur) pss else cur }
      sampleCount.incrementAndGet()
      mapOf(
        "pssKb" to pss,
        "peakPssKb" to peakPssKb.get(),
        "sampleCount" to sampleCount.get(),
        "note" to "Point sample — not a guaranteed absolute peak",
      )
    }

    AsyncFunction("startSampling") { intervalMs: Int ->
      val period = intervalMs.coerceIn(50, 5_000).toLong()
      peakPssKb.set(0)
      sampleCount.set(0)
      future?.cancel(false)
      future = sampler.scheduleAtFixedRate(
        {
          try {
            val pss = readPssKb()
            lastPssKb.set(pss)
            peakPssKb.updateAndGet { cur -> if (pss > cur) pss else cur }
            sampleCount.incrementAndGet()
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
        "note" to "Observed peak across samples; absolute peak may be missed between ticks",
      )
    }

    AsyncFunction("stopSampling") {
      future?.cancel(false)
      future = null
      mapOf(
        "peakPssKb" to peakPssKb.get(),
        "lastPssKb" to lastPssKb.get(),
        "sampleCount" to sampleCount.get(),
        "note" to "Observed peak only — not a guaranteed absolute peak",
      )
    }

    AsyncFunction("resetPeak") {
      peakPssKb.set(0)
      sampleCount.set(0)
      lastPssKb.set(-1)
      mapOf("reset" to true)
    }
  }
}
