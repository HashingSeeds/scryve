import {
  CUE_MIN_DWELL_MS,
  newFrameCueState,
  observeFrameCue,
  resetFrameCueTiming,
  resolveFrameCue,
  heldStatus,
  type RawFrameStatus,
  TOO_FAR_CLEAR_DELAY_MS,
  TOO_FAR_SHOW_DELAY_MS,
  UNREAD_HINT_DELAY_MS,
} from "./scanFrameCue"
import { holdRescan, IN_FRAME_UPGRADE_WINDOW_MS, newScanSession, sameCardName } from "./scanSession"

const baseResolve = {
  status: "looking" as const,
  catalogUnavailable: false,
  catalogOffline: false,
  catalogLoading: false,
  showLanguageHint: false,
  showChineseHint: false,
  lastMatchesHeld: false,
  printingUncertain: false,
}

describe("scanFrameCue", () => {
  test("never shows a cue without a detected card outline", () => {
    const state = newFrameCueState()
    for (let t = 0; t <= 3_000; t += 200) {
      const noisy = (t / 200) % 2 === 0
      observeFrameCue(state, {
        now: t,
        hasCardOutline: false,
        cardTooFar: false,
        acceptedOrHeld: false,
        unreadableStep: noisy,
      })
      const status = noisy ? "unsure" : "looking"
      expect(resolveFrameCue(state, { ...baseResolve, now: t, status })).toEqual({ kind: "none" })
    }
  })

  test("suppresses steady text and delays unsure hint until sustained outlined unread, then respects min dwell", () => {
    const state = newFrameCueState()
    observeFrameCue(state, {
      now: 1_000,
      hasCardOutline: true,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: true,
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: 1_000, status: "steady" })).toEqual({
      kind: "none",
    })
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: 1_000 + UNREAD_HINT_DELAY_MS - 100,
        status: "unsure",
      }),
    ).toEqual({ kind: "none" })

    const shownAt = 1_000 + UNREAD_HINT_DELAY_MS
    observeFrameCue(state, {
      now: shownAt,
      hasCardOutline: true,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: true,
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: shownAt, status: "unsure" })).toEqual({
      kind: "unsure",
    })

    observeFrameCue(state, {
      now: shownAt + CUE_MIN_DWELL_MS - 100,
      hasCardOutline: false,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: shownAt + CUE_MIN_DWELL_MS - 100,
        status: "looking",
      }),
    ).toEqual({ kind: "unsure" })

    const clearedAt = shownAt + CUE_MIN_DWELL_MS + 50
    observeFrameCue(state, {
      now: clearedAt,
      hasCardOutline: false,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: clearedAt,
        status: "looking",
      }),
    ).toEqual({ kind: "none" })
  })

  test("debounces cardTooFar both on show and clear", () => {
    const state = newFrameCueState()
    observeFrameCue(state, {
      now: 1_000,
      hasCardOutline: true,
      cardTooFar: true,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: 1_000 })).toEqual({ kind: "none" })

    const activeAt = 1_000 + TOO_FAR_SHOW_DELAY_MS
    observeFrameCue(state, {
      now: activeAt,
      hasCardOutline: true,
      cardTooFar: true,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: activeAt })).toEqual({ kind: "tooFar" })

    observeFrameCue(state, {
      now: activeAt + 100,
      hasCardOutline: true,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: activeAt + 100 })).toEqual({
      kind: "tooFar",
    })

    observeFrameCue(state, {
      now: activeAt + 100 + TOO_FAR_CLEAR_DELAY_MS,
      hasCardOutline: true,
      cardTooFar: false,
      acceptedOrHeld: false,
      unreadableStep: false,
    })
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: activeAt + 100 + TOO_FAR_CLEAR_DELAY_MS,
      }),
    ).toEqual({ kind: "none" })
  })

  test("keeps post-accept cues mutually exclusive and switches reading guide to rescan after upgrade window", () => {
    const state = newFrameCueState()
    const acceptedAt = 5_000

    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: acceptedAt + 500,
        status: "same",
        lastMatchesHeld: true,
        printingUncertain: true,
        lastAcceptedAt: acceptedAt,
      }),
    ).toEqual({ kind: "collectorGuide", mode: "reading" })

    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: acceptedAt + IN_FRAME_UPGRADE_WINDOW_MS + 10,
        status: "same",
        lastMatchesHeld: true,
        printingUncertain: true,
        lastAcceptedAt: acceptedAt,
      }),
    ).toEqual({ kind: "collectorGuide", mode: "rescan" })

    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: acceptedAt + 800,
        status: "same",
        lastMatchesHeld: true,
        printingUncertain: false,
        lastAcceptedAt: acceptedAt,
      }),
    ).toEqual({ kind: "same" })
  })

  test("a card that was turned away always shows why, while an added one can ask for its set", () => {
    const held = {
      ...baseResolve,
      now: 5_000,
      lastMatchesHeld: true,
      printingUncertain: true,
      lastAcceptedAt: 4_500,
    }
    const cue = (status: RawFrameStatus) => resolveFrameCue(newFrameCueState(), { ...held, status })

    expect(cue("alreadyInDeck")).toEqual({ kind: "alreadyInDeck" })
    expect(cue({ error: "Not in FDN" })).toEqual({ kind: "rejected", message: "Not in FDN" })
    expect(cue({ feedback: "Not on list", tone: "notFound" })).toEqual({
      kind: "rejected",
      message: "Not on list",
    })
    expect(cue({ added: "Sol Ring" })).toEqual({ kind: "collectorGuide", mode: "reading" })
    expect(
      resolveFrameCue(newFrameCueState(), {
        ...held,
        printingUncertain: false,
        status: { added: "Sol Ring" },
      }),
    ).toEqual({ kind: "added" })
  })

  test("a singleton card reads as added while its own scan is held, and as in the deck when a second copy is", () => {
    const held = {
      inDeck: true,
      heldScanId: 7,
      added: [{ id: 7, name: "Sol Ring" }],
    }
    expect(heldStatus("Sol Ring", held)).toEqual({ added: "Sol Ring" })
    expect(heldStatus("Sol Ring", { ...held, heldScanId: undefined })).toBe("alreadyInDeck")
    expect(heldStatus("Arcane Signet", held)).toBe("alreadyInDeck")
  })

  test("a printing listed under a bracketed name is still the same card", () => {
    expect(sameCardName("Boss's Orders", "Boss's Orders [Ghetsis]")).toBe(true)
    expect(sameCardName("Boss's Orders [Ghetsis]", "Boss's Orders")).toBe(true)
    expect(sameCardName("Boss's Orders [Ghetsis]", "Professor's Research")).toBe(false)

    const scan = newScanSession()
    scan.held = "Boss's Orders [Ghetsis]"
    holdRescan(scan, "Boss's Orders [Ghetsis]", { id: 7, name: "Boss's Orders" }, 1_000)
    expect(scan.held).toBe("Boss's Orders")
    expect(scan.heldScanId).toBe(7)
  })

  test("resetFrameCueTiming prevents stale unsure or tooFar cues on the first frame after a pause", () => {
    const state = newFrameCueState()
    observeFrameCue(state, {
      now: 1_000,
      hasCardOutline: true,
      cardTooFar: true,
      acceptedOrHeld: false,
      unreadableStep: true,
    })
    resetFrameCueTiming(state)
    observeFrameCue(state, {
      now: 12_000,
      hasCardOutline: true,
      cardTooFar: true,
      acceptedOrHeld: false,
      unreadableStep: true,
    })
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: 12_000,
        status: "unsure",
      }),
    ).toEqual({ kind: "none" })
  })
})
