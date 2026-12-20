import Foundation

@main
struct AcquisitionTimerCheck {
  static func main() {
    let timer = CardAcquisitionTimer()

    // 1. Active cycle: miss frame -> outline + band 0 -> steady frame (no payload) -> band 1 -> steady frame
    let c1 = timer.beginFrame(atMs: 1_000, sceneChanged: false, bandCount: 2)
    let miss = timer.finishFrame(cycleId: c1, newlyLatchedOutlineMs: nil, bandCompletedAtMs: [])
    expectNil("miss emits no payload", miss)

    let outline1 = timer.recordOutline(cycleId: c1, atMs: 1_120, bandCount: 2)
    expectEq("first outline ms", outline1.firstOutlineMs, 120)
    // Whitespace-only OCR should not latch a band.
    expectFalse("whitespace only is empty", bandHasNonEmptyText([["text": "   \n"]]))
    expectTrue("nonempty text detected", bandHasNonEmptyText([["text": "Pikachu"]]))

    let snap1 = timer.finishFrame(
      cycleId: outline1.cycleId,
      newlyLatchedOutlineMs: outline1.firstOutlineMs,
      bandCompletedAtMs: [1_180, nil]
    )
    expectNotNil("first milestone emits snapshot", snap1)
    expectEq("startSignal active", snap1?.startSignal.rawValue, "active")
    expectEq("snap1 outline", snap1?.firstOutlineMs, 120)
    expectEq("snap1 band0", snap1?.firstBandOcrMs?[0], 180)
    expectNil("snap1 band1", snap1?.firstBandOcrMs?[1])

    // Duplicate outline and already-latched band 0 emit nothing (same held card is never re-timed).
    expectNil("second outline does not re-latch", timer.recordOutline(cycleId: c1, atMs: 1_250, bandCount: 2).firstOutlineMs)
    let steady = timer.finishFrame(
      cycleId: c1,
      newlyLatchedOutlineMs: nil,
      bandCompletedAtMs: [1_280, nil]
    )
    expectNil("steady frame emits nothing", steady)

    // Band 1 latches later with its own completion timestamp.
    let snap2 = timer.finishFrame(
      cycleId: c1,
      newlyLatchedOutlineMs: nil,
      bandCompletedAtMs: [1_320, 1_360]
    )
    expectNotNil("band1 milestone emits snapshot", snap2)
    expectNil("snap2 outline omitted", snap2?.firstOutlineMs)
    expectNil("snap2 band0 omitted", snap2?.firstBandOcrMs?[0])
    expectEq("snap2 band1", snap2?.firstBandOcrMs?[1], 360)

    // 2. Card 1 removed -> onCardLost() -> empty table frames do NOT start a timer -> Card 2 & Card 3
    timer.onCardLost()
    let emptyFrame = timer.beginFrame(atMs: 5_000, sceneChanged: false, bandCount: 2)
    expectNil("empty table frame emits nothing", timer.finishFrame(cycleId: emptyFrame, newlyLatchedOutlineMs: nil, bandCompletedAtMs: []))

    // Card 2 appears at 9_000ms: startSignal is "outline", firstOutlineMs is omitted (entry time unavailable).
    let c2Frame = timer.beginFrame(atMs: 9_000, sceneChanged: false, bandCount: 2)
    let outline2 = timer.recordOutline(cycleId: c2Frame, atMs: 9_020, bandCount: 2)
    expectNil("card2 outlineMs omitted honestly", outline2.firstOutlineMs)
    let snapCard2 = timer.finishFrame(
      cycleId: outline2.cycleId,
      newlyLatchedOutlineMs: outline2.firstOutlineMs,
      bandCompletedAtMs: [9_060, 9_110]
    )
    expectEq("card2 startSignal outline", snapCard2?.startSignal.rawValue, "outline")
    expectNil("card2 firstOutlineMs nil", snapCard2?.firstOutlineMs)
    expectEq("card2 band0 from outline", snapCard2?.firstBandOcrMs?[0], 40)
    expectEq("card2 band1 from outline", snapCard2?.firstBandOcrMs?[1], 90)

    // Second held-card frame in an outline-anchored cycle must NOT latch a bogus firstOutlineMs.
    let c2Held = timer.beginFrame(atMs: 9_150, sceneChanged: false, bandCount: 2)
    let o2Held = timer.recordOutline(cycleId: c2Held, atMs: 9_160, bandCount: 2)
    expectNil("held outline-cycle frame emits no outlineMs", o2Held.firstOutlineMs)
    expectNil(
      "held outline-cycle frame emits no snapshot",
      timer.finishFrame(cycleId: o2Held.cycleId, newlyLatchedOutlineMs: o2Held.firstOutlineMs, bandCompletedAtMs: [9_180, 9_190])
    )

    // Card 3 after another onCardLost()
    timer.onCardLost()
    let c3Frame = timer.beginFrame(atMs: 12_000, sceneChanged: false, bandCount: 2)
    let outline3Card = timer.recordOutline(cycleId: c3Frame, atMs: 12_010, bandCount: 2)
    let snapCard3 = timer.finishFrame(
      cycleId: outline3Card.cycleId,
      newlyLatchedOutlineMs: outline3Card.firstOutlineMs,
      bandCompletedAtMs: [12_045, 12_085]
    )
    expectEq("card3 startSignal outline", snapCard3?.startSignal.rawValue, "outline")
    expectEq("card3 band0 from outline", snapCard3?.firstBandOcrMs?[0], 35)
    expectEq("card3 band1 from outline", snapCard3?.firstBandOcrMs?[1], 75)

    // 3. Scene transition starts a fresh cycle; stale in-flight frame from c1 is ignored.
    let cScene = timer.beginFrame(atMs: 15_000, sceneChanged: true, bandCount: 2)
    expectNil("stale outline from c1 ignored", timer.recordOutline(cycleId: c1, atMs: 15_010, bandCount: 2).firstOutlineMs)
    expectNil(
      "stale finish from c1 ignored",
      timer.finishFrame(cycleId: c1, newlyLatchedOutlineMs: 10, bandCompletedAtMs: [15_020, 15_030])
    )

    let outlineScene = timer.recordOutline(cycleId: cScene, atMs: 15_050, bandCount: 2)
    let snap3 = timer.finishFrame(
      cycleId: outlineScene.cycleId,
      newlyLatchedOutlineMs: outlineScene.firstOutlineMs,
      bandCompletedAtMs: [15_070, 15_095]
    )
    expectEq("startSignal sceneChanged", snap3?.startSignal.rawValue, "sceneChanged")
    expectEq("cScene outline", snap3?.firstOutlineMs, 50)
    expectEq("cScene band0", snap3?.firstBandOcrMs?[0], 70)
    expectEq("cScene band1", snap3?.firstBandOcrMs?[1], 95)

    // 4. Reset clears active cycle so in-flight frames are ignored and next frame starts fresh.
    timer.reset()
    expectNil("post-reset outline ignored", timer.recordOutline(cycleId: cScene, atMs: 16_500, bandCount: 2).firstOutlineMs)
    expectNil(
      "post-reset finish ignored",
      timer.finishFrame(cycleId: cScene, newlyLatchedOutlineMs: 10, bandCompletedAtMs: [16_510, 16_520])
    )

    let c4 = timer.beginFrame(atMs: 17_000, sceneChanged: false, bandCount: 1)
    let outline4 = timer.recordOutline(cycleId: c4, atMs: 17_030, bandCount: 1)
    let snap4 = timer.finishFrame(
      cycleId: outline4.cycleId,
      newlyLatchedOutlineMs: outline4.firstOutlineMs,
      bandCompletedAtMs: [17_075]
    )
    expectEq("c4 signal active", snap4?.startSignal.rawValue, "active")
    expectEq("c4 outline", snap4?.firstOutlineMs, 30)
    expectEq("c4 band0", snap4?.firstBandOcrMs?[0], 75)
  }

  static func expectNil<T>(_ label: String, _ value: T?) {
    if value != nil {
      fputs("FAIL \(label): expected nil, got \(String(describing: value))\n", stderr)
      exit(1)
    }
  }

  static func expectNotNil<T>(_ label: String, _ value: T?) {
    if value == nil {
      fputs("FAIL \(label): expected non-nil\n", stderr)
      exit(1)
    }
  }

  static func expectEq<T: Equatable>(_ label: String, _ got: T?, _ want: T?) {
    if got != want {
      fputs("FAIL \(label): got \(String(describing: got)) != want \(String(describing: want))\n", stderr)
      exit(1)
    }
  }

  static func expectTrue(_ label: String, _ value: Bool) {
    if !value {
      fputs("FAIL \(label): expected true\n", stderr)
      exit(1)
    }
  }

  static func expectFalse(_ label: String, _ value: Bool) {
    if value {
      fputs("FAIL \(label): expected false\n", stderr)
      exit(1)
    }
  }
}
