package expo.modules.cardtextreader

enum class AcquisitionStartSignal(val wire: String) {
  ACTIVE("active"),
  SCENE_CHANGED("sceneChanged"),
}

data class AcquisitionSnapshot(
  val startSignal: AcquisitionStartSignal,
  val firstOutlineMs: Long?,
  val firstBandOcrMs: List<Long?>?,
) {
  fun toPayload(): Map<String, Any> {
    val out = mutableMapOf<String, Any>("startSignal" to startSignal.wire)
    if (firstOutlineMs != null) {
      out["firstOutlineMs"] = firstOutlineMs.toDouble()
    }
    if (firstBandOcrMs != null) {
      out["firstBandOcrMs"] = firstBandOcrMs.map { it?.toDouble() }
    }
    return out
  }
}

/**
 * Tracks monotonic time from the exact native acquisition start signal (`active` or `sceneChanged`)
 * to the first detected card outline and the first nonempty OCR read per configured band.
 */
class CardAcquisitionTimer {
  private var cycleId = 0
  private var activeCycleId: Int? = null
  private var startSignal: AcquisitionStartSignal? = null
  private var startedAtMs = 0L
  private var firstOutlineMs: Long? = null
  private var firstBandOcrMs = mutableListOf<Long?>()

  @Synchronized
  fun reset() {
    cycleId += 1
    activeCycleId = null
    startSignal = null
    startedAtMs = 0L
    firstOutlineMs = null
    firstBandOcrMs.clear()
  }

  /**
   * Starts a new acquisition cycle on `sceneChanged` or when no cycle is active, and returns
   * the cycle token for this frame. Skipped/throttled frames do not call this method.
   */
  @Synchronized
  fun beginFrame(atMs: Long, sceneChanged: Boolean, bandCount: Int): Int {
    val count = maxOf(0, bandCount)
    if (sceneChanged) {
      cycleId += 1
      activeCycleId = cycleId
      startSignal = AcquisitionStartSignal.SCENE_CHANGED
      startedAtMs = atMs
      firstOutlineMs = null
      firstBandOcrMs = MutableList(count) { null }
    } else if (activeCycleId == null || firstBandOcrMs.size != count) {
      cycleId += 1
      activeCycleId = cycleId
      startSignal = AcquisitionStartSignal.ACTIVE
      startedAtMs = atMs
      firstOutlineMs = null
      firstBandOcrMs = MutableList(count) { null }
    }
    return activeCycleId!!
  }

  /**
   * Latches `firstOutlineMs` once per cycle. Returns the elapsed ms only on the frame that latches it.
   */
  @Synchronized
  fun recordOutline(cycleId: Int, atMs: Long): Long? {
    if (cycleId != activeCycleId || firstOutlineMs != null) return null
    val elapsed = maxOf(0L, atMs - startedAtMs)
    firstOutlineMs = elapsed
    return elapsed
  }

  /**
   * Latches `firstBandOcrMs[i]` once per band per cycle using each band's own completion timestamp
   * (null when that band had no nonempty OCR text). Returns a snapshot only if this frame newly
   * latched an outline or at least one band.
   */
  @Synchronized
  fun finishFrame(
    cycleId: Int,
    newlyLatchedOutlineMs: Long?,
    bandCompletedAtMs: List<Long?>,
  ): AcquisitionSnapshot? {
    val signal = startSignal ?: return null
    if (cycleId != activeCycleId) return null

    var newlyLatchedBands: List<Long?>? = null
    if (bandCompletedAtMs.isNotEmpty()) {
      while (firstBandOcrMs.size < bandCompletedAtMs.size) {
        firstBandOcrMs.add(null)
      }
      val delta = MutableList<Long?>(bandCompletedAtMs.size) { null }
      var anyNew = false
      for (index in bandCompletedAtMs.indices) {
        val completedAtMs = bandCompletedAtMs[index]
        if (completedAtMs != null && firstBandOcrMs[index] == null) {
          val elapsed = maxOf(0L, completedAtMs - startedAtMs)
          firstBandOcrMs[index] = elapsed
          delta[index] = elapsed
          anyNew = true
        }
      }
      if (anyNew) {
        newlyLatchedBands = delta
      }
    }

    if (newlyLatchedOutlineMs == null && newlyLatchedBands == null) return null
    return AcquisitionSnapshot(
      startSignal = signal,
      firstOutlineMs = newlyLatchedOutlineMs,
      firstBandOcrMs = newlyLatchedBands,
    )
  }
}

internal fun bandHasNonEmptyText(lines: List<Map<String, Any>>): Boolean =
  lines.any { item -> !(item["text"] as? String).isNullOrBlank() }
