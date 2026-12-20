import Foundation

@main
struct AcquisitionTimerCheck {
  static func main() {
    let timer = CardAcquisitionTimer()

    // 1. Active cycle: miss frame -> outline + band 0 -> steady frame (no payload) -> band 1 -> steady frame
    let c1 = timer.beginFrame(atMs: 1_000, sceneChanged: false, bandCount: 2)
    let miss = timer.finishFrame(cycleId: c1, newlyLatchedOutlineMs: nil, bandHasText: [], atMs: 1_040)
    expectNil("miss emits no payload", miss)

    let outline1 = timer.recordOutline(cycleId: c1, atMs: 1_120)
    expectEq("first outline ms", outline1, 120)
    // Whitespace-only OCR should not latch a band.
    expectFalse("whitespace only is empty", bandHasNonEmptyText([["text": "   \n"]]))
    expectTrue("nonempty text detected", bandHasNonEmptyText([["text": "Pikachu"]]))

    let snap1 = timer.finishFrame(
      cycleId: c1,
      newlyLatchedOutlineMs: outline1,
      bandHasText: [true, false],
      atMs: 1_180
    )
    expectNotNil("first milestone emits snapshot", snap1)
    expectEq("startSignal active", snap1?.startSignal.rawValue, "active")
    expectEq("snap1 outline", snap1?.firstOutlineMs, 120)
    expectEq("snap1 band0", snap1?.firstBandOcrMs?[0], 180)
    expectNil("snap1 band1", snap1?.firstBandOcrMs?[1])

    // Duplicate outline and already-latched band 0 emit nothing.
    expectNil("second outline does not re-latch", timer.recordOutline(cycleId: c1, atMs: 1_250))
    let steady = timer.finishFrame(
      cycleId: c1,
      newlyLatchedOutlineMs: nil,
      bandHasText: [true, false],
      atMs: 1_280
    )
    expectNil("steady frame emits nothing", steady)

    // Band 1 latches later.
    let snap2 = timer.finishFrame(
      cycleId: c1,
      newlyLatchedOutlineMs: nil,
      bandHasText: [true, true],
      atMs: 1_360
    )
    expectNotNil("band1 milestone emits snapshot", snap2)
    expectNil("snap2 outline omitted", snap2?.firstOutlineMs)
    expectNil("snap2 band0 omitted", snap2?.firstBandOcrMs?[0])
    expectEq("snap2 band1", snap2?.firstBandOcrMs?[1], 360)

    // 2. Scene transition starts a fresh cycle; stale in-flight frame from c1 is ignored.
    let c2 = timer.beginFrame(atMs: 2_000, sceneChanged: true, bandCount: 2)
    expectNil("stale outline from c1 ignored", timer.recordOutline(cycleId: c1, atMs: 2_010))
    expectNil(
      "stale finish from c1 ignored",
      timer.finishFrame(cycleId: c1, newlyLatchedOutlineMs: 10, bandHasText: [true, true], atMs: 2_020)
    )

    let outline2 = timer.recordOutline(cycleId: c2, atMs: 2_050)
    let snap3 = timer.finishFrame(
      cycleId: c2,
      newlyLatchedOutlineMs: outline2,
      bandHasText: [true, true],
      atMs: 2_090
    )
    expectEq("startSignal sceneChanged", snap3?.startSignal.rawValue, "sceneChanged")
    expectEq("c2 outline", snap3?.firstOutlineMs, 50)
    expectEq("c2 band0", snap3?.firstBandOcrMs?[0], 90)
    expectEq("c2 band1", snap3?.firstBandOcrMs?[1], 90)

    // 3. Reset clears active cycle so in-flight frames are ignored and next frame starts fresh.
    timer.reset()
    expectNil("post-reset outline ignored", timer.recordOutline(cycleId: c2, atMs: 2_500))
    expectNil(
      "post-reset finish ignored",
      timer.finishFrame(cycleId: c2, newlyLatchedOutlineMs: 10, bandHasText: [true, true], atMs: 2_510)
    )

    let c3 = timer.beginFrame(atMs: 3_000, sceneChanged: false, bandCount: 1)
    let outline3 = timer.recordOutline(cycleId: c3, atMs: 3_030)
    let snap4 = timer.finishFrame(
      cycleId: c3,
      newlyLatchedOutlineMs: outline3,
      bandHasText: [true],
      atMs: 3_075
    )
    expectEq("c3 signal active", snap4?.startSignal.rawValue, "active")
    expectEq("c3 outline", snap4?.firstOutlineMs, 30)
    expectEq("c3 band0", snap4?.firstBandOcrMs?[0], 75)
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
