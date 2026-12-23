import {
  CUE_MIN_DWELL_MS,
  newFrameCueState,
  observeFrameCue,
  resetFrameCueTiming,
  resolveFrameCue,
  TOO_FAR_CLEAR_DELAY_MS,
  TOO_FAR_SHOW_DELAY_MS,
  UNREAD_HINT_DELAY_MS,
} from "./scanFrameCue"
import { IN_FRAME_UPGRADE_WINDOW_MS } from "./scanSession"

const baseResolve = {
  status: "looking" as const,
  catalogUnavailable: false,
  catalogOffline: false,
  catalogLoading: false,
  showLanguageHint: false,
  showChineseHint: false,
  hasScannedAny: false,
  lastMatchesHeld: false,
  printingUncertain: false,
}

describe("scanFrameCue", () => {
  test("never shows unsure cue or flickers looking without a detected card outline", () => {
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
      expect(resolveFrameCue(state, { ...baseResolve, now: t, status })).toEqual({
        kind: "looking",
      })
      expect(
        resolveFrameCue(state, { ...baseResolve, now: t, status, hasScannedAny: true }),
      ).toEqual({ kind: "none" })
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
        hasScannedAny: true,
      }),
    ).toEqual({ kind: "none" })
  })

  test("shows looking prompt only before first scan when no card outline is present", () => {
    const state = newFrameCueState()
    expect(resolveFrameCue(state, { ...baseResolve, now: 100, hasScannedAny: false })).toEqual({
      kind: "looking",
    })
    expect(resolveFrameCue(state, { ...baseResolve, now: 100, hasScannedAny: true })).toEqual({
      kind: "none",
    })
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
        hasScannedAny: true,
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
        hasScannedAny: true,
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
        hasScannedAny: true,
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
        hasScannedAny: true,
        lastMatchesHeld: true,
        printingUncertain: false,
        lastAcceptedAt: acceptedAt,
      }),
    ).toEqual({ kind: "same" })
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
    expect(state.tooFarActive).toBe(false)
    expect(state.unsureShownAt).toBeUndefined()
    expect(
      resolveFrameCue(state, {
        ...baseResolve,
        now: 12_000,
        status: "unsure",
        hasScannedAny: true,
      }),
    ).toEqual({ kind: "none" })
  })
})
