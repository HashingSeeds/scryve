import Foundation

enum AcquisitionStartSignal: String {
  case active
  case sceneChanged
  case outline
}

struct AcquisitionSnapshot {
  let startSignal: AcquisitionStartSignal
  let firstOutlineMs: Double?
  let firstBandOcrMs: [Double?]?

  func payload() -> [String: Any] {
    var out: [String: Any] = ["startSignal": startSignal.rawValue]
    if let firstOutlineMs {
      out["firstOutlineMs"] = firstOutlineMs
    }
    if let firstBandOcrMs {
      out["firstBandOcrMs"] = firstBandOcrMs.map { value -> Any in
        value ?? NSNull()
      }
    }
    return out
  }
}

/// Tracks monotonic time from the exact native acquisition start signal (`active` or `sceneChanged`)
/// to the first detected card outline and the first nonempty OCR read per configured band.
final class CardAcquisitionTimer {
  private let lock = NSLock()
  private var cycleId = 0
  private var activeCycleId: Int?
  private var awaitingNextOutline = false
  private var startSignal: AcquisitionStartSignal?
  private var startedAtMs: Double = 0
  private var firstOutlineMs: Double?
  private var firstBandOcrMs: [Double?] = []

  func reset() {
    lock.lock()
    defer { lock.unlock() }
    cycleId += 1
    activeCycleId = nil
    awaitingNextOutline = false
    startSignal = nil
    startedAtMs = 0
    firstOutlineMs = nil
    firstBandOcrMs = []
  }

  /// Called when the previous card outline has been lost for `loseCardAfter` (350ms).
  /// Clears the previous cycle without starting a timer during empty-table frames; the next
  /// detected outline will start an `"outline"`-anchored cycle for per-band OCR timing.
  func onCardLost() {
    lock.lock()
    defer { lock.unlock() }
    cycleId += 1
    activeCycleId = nil
    awaitingNextOutline = true
    startSignal = nil
    startedAtMs = 0
    firstOutlineMs = nil
    firstBandOcrMs = []
  }

  /// Starts a new acquisition cycle on `sceneChanged` or when no cycle is active (unless waiting
  /// for the next card after `onCardLost`), and returns the cycle token for this frame.
  /// Skipped/throttled frames do not call this method.
  func beginFrame(atMs: Double, sceneChanged: Bool, bandCount: Int) -> Int {
    lock.lock()
    defer { lock.unlock() }
    let count = max(0, bandCount)
    if sceneChanged {
      cycleId += 1
      activeCycleId = cycleId
      awaitingNextOutline = false
      startSignal = .sceneChanged
      startedAtMs = atMs
      firstOutlineMs = nil
      firstBandOcrMs = Array(repeating: nil, count: count)
    } else if awaitingNextOutline {
      return cycleId
    } else if activeCycleId == nil || firstBandOcrMs.count != count {
      cycleId += 1
      activeCycleId = cycleId
      startSignal = .active
      startedAtMs = atMs
      firstOutlineMs = nil
      firstBandOcrMs = Array(repeating: nil, count: count)
    }
    return activeCycleId!
  }

  /// Latches `firstOutlineMs` once per cycle. When `awaitingNextOutline` is true (after `onCardLost`),
  /// starts an `"outline"`-anchored cycle at `atMs` and returns `nil` for `firstOutlineMs` because
  /// physical card entry time before the outline was unavailable.
  func recordOutline(cycleId: Int, atMs: Double, bandCount: Int = 0) -> (cycleId: Int, firstOutlineMs: Double?) {
    lock.lock()
    defer { lock.unlock() }
    if awaitingNextOutline && cycleId == self.cycleId {
      self.cycleId += 1
      activeCycleId = self.cycleId
      awaitingNextOutline = false
      startSignal = .outline
      startedAtMs = atMs
      firstOutlineMs = nil
      firstBandOcrMs = Array(repeating: nil, count: max(0, bandCount))
      return (self.cycleId, nil)
    }
    guard cycleId == activeCycleId, startSignal != .outline, firstOutlineMs == nil else {
      return (cycleId, nil)
    }
    let elapsed = max(0, atMs - startedAtMs)
    firstOutlineMs = elapsed
    return (cycleId, elapsed)
  }

  /// Latches `firstBandOcrMs[i]` once per band per cycle using each band's own completion timestamp
  /// (nil when that band had no nonempty OCR text). Returns a snapshot only if this frame newly
  /// latched an outline or at least one band.
  func finishFrame(
    cycleId: Int,
    newlyLatchedOutlineMs: Double?,
    bandCompletedAtMs: [Double?]
  ) -> AcquisitionSnapshot? {
    lock.lock()
    defer { lock.unlock() }
    guard cycleId == activeCycleId, let signal = startSignal else { return nil }

    var newlyLatchedBands: [Double?]? = nil
    if !bandCompletedAtMs.isEmpty {
      if firstBandOcrMs.count < bandCompletedAtMs.count {
        firstBandOcrMs.append(contentsOf: Array(repeating: nil, count: bandCompletedAtMs.count - firstBandOcrMs.count))
      }
      var delta = [Double?](repeating: nil, count: bandCompletedAtMs.count)
      var anyNew = false
      for index in 0..<bandCompletedAtMs.count {
        if let completedAtMs = bandCompletedAtMs[index], firstBandOcrMs[index] == nil {
          let elapsed = max(0, completedAtMs - startedAtMs)
          firstBandOcrMs[index] = elapsed
          delta[index] = elapsed
          anyNew = true
        }
      }
      if anyNew {
        newlyLatchedBands = delta
      }
    }

    guard newlyLatchedOutlineMs != nil || newlyLatchedBands != nil else { return nil }
    return AcquisitionSnapshot(
      startSignal: signal,
      firstOutlineMs: newlyLatchedOutlineMs,
      firstBandOcrMs: newlyLatchedBands
    )
  }
}

func bandHasNonEmptyText(_ lines: [[String: Any]]) -> Bool {
  lines.contains { item in
    guard let text = item["text"] as? String else { return false }
    return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}
