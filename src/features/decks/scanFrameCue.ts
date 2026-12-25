import { IN_FRAME_UPGRADE_WINDOW_MS } from "./scanSession"

export const UNREAD_HINT_DELAY_MS = 1_600
export const TOO_FAR_SHOW_DELAY_MS = 700
export const TOO_FAR_CLEAR_DELAY_MS = 400
export const CUE_MIN_DWELL_MS = 850
const OUTLINE_DROP_GRACE_MS = 350

export type RawFrameStatus =
  | "looking"
  | "loading"
  | "steady"
  | "unsure"
  | "same"
  | { error: string }
  | "alreadyInDeck"
  | { added: string }
  | { feedback: string; tone: "matched" | "already" | "notFound" }

export type FrameCue =
  | { kind: "none" }
  | { kind: "catalogOffline" }
  | { kind: "catalogRetry" }
  | { kind: "catalogLoading" }
  | { kind: "matched"; message: string }
  | { kind: "rejected"; message: string }
  | { kind: "alreadyInDeck" }
  | { kind: "added" }
  | { kind: "languageHint" }
  | { kind: "chineseHint" }
  | { kind: "collectorGuide"; mode: "reading" | "moveCloser" | "rescan" }
  | { kind: "same" }
  | { kind: "tooFar" }
  | { kind: "unsure" }

export type FrameCueState = {
  outlinedSince?: number
  lastOutlinedAt?: number
  tooFarSince?: number
  notTooFarSince?: number
  tooFarActive: boolean
  unsureShownAt?: number
}

export function newFrameCueState(): FrameCueState {
  return { tooFarActive: false }
}

export function resetFrameCueTiming(state: FrameCueState) {
  state.outlinedSince = undefined
  state.lastOutlinedAt = undefined
  state.tooFarSince = undefined
  state.notTooFarSince = undefined
  state.tooFarActive = false
  state.unsureShownAt = undefined
}

export function observeFrameCue(
  state: FrameCueState,
  input: {
    now: number
    hasCardOutline: boolean
    cardTooFar: boolean
    acceptedOrHeld: boolean
    unreadableStep: boolean
  },
) {
  const { now, hasCardOutline, cardTooFar, acceptedOrHeld, unreadableStep } = input
  if (acceptedOrHeld) {
    state.outlinedSince = undefined
    state.lastOutlinedAt = undefined
    state.unsureShownAt = undefined
  } else if (hasCardOutline) {
    if (state.outlinedSince === undefined) state.outlinedSince = now
    state.lastOutlinedAt = now
    if (
      unreadableStep &&
      now - state.outlinedSince >= UNREAD_HINT_DELAY_MS &&
      state.unsureShownAt === undefined
    ) {
      state.unsureShownAt = now
    }
  } else if (
    state.lastOutlinedAt === undefined ||
    now - state.lastOutlinedAt > OUTLINE_DROP_GRACE_MS
  ) {
    state.outlinedSince = undefined
    state.lastOutlinedAt = undefined
    if (state.unsureShownAt !== undefined && now - state.unsureShownAt >= CUE_MIN_DWELL_MS) {
      state.unsureShownAt = undefined
    }
  }

  if (
    state.unsureShownAt !== undefined &&
    !unreadableStep &&
    now - state.unsureShownAt >= CUE_MIN_DWELL_MS
  ) {
    state.unsureShownAt = undefined
  }

  if (cardTooFar) {
    state.notTooFarSince = undefined
    if (state.tooFarSince === undefined) state.tooFarSince = now
    if (!state.tooFarActive && now - state.tooFarSince >= TOO_FAR_SHOW_DELAY_MS) {
      state.tooFarActive = true
    }
  } else {
    state.tooFarSince = undefined
    if (state.tooFarActive) {
      if (state.notTooFarSince === undefined) state.notTooFarSince = now
      if (now - state.notTooFarSince >= TOO_FAR_CLEAR_DELAY_MS) {
        state.tooFarActive = false
        state.notTooFarSince = undefined
      }
    }
  }
}

export function heldStatus(
  name: string,
  input: {
    inDeck: boolean
    heldScanId: number | undefined
    added: readonly { id: number; name: string }[]
    rescanName: string | undefined
  },
): RawFrameStatus {
  if (input.rescanName !== undefined && input.rescanName !== name) return "looking"
  if (!input.inDeck) return "same"
  return input.added.some((card) => card.id === input.heldScanId && card.name === name)
    ? { added: name }
    : "alreadyInDeck"
}

export function resolveFrameCue(
  state: FrameCueState,
  input: {
    now: number
    status: RawFrameStatus
    catalogUnavailable: boolean
    catalogOffline: boolean
    catalogLoading: boolean
    showLanguageHint: boolean
    showChineseHint: boolean
    lastMatchesHeld: boolean
    printingUncertain: boolean
    lastAcceptedAt?: number
  },
): FrameCue {
  if (input.catalogUnavailable) {
    return input.catalogOffline ? { kind: "catalogOffline" } : { kind: "catalogRetry" }
  }
  if (input.catalogLoading || input.status === "loading") {
    return { kind: "catalogLoading" }
  }

  const { status } = input
  if (typeof status === "object") {
    if ("feedback" in status) {
      return { kind: status.tone === "matched" ? "matched" : "rejected", message: status.feedback }
    }
    if ("error" in status) {
      return { kind: "rejected", message: status.error }
    }
    if ("added" in status) {
      if (input.lastMatchesHeld && input.printingUncertain) {
        return collectorGuideCue(state.tooFarActive, input.now, input.lastAcceptedAt)
      }
      return { kind: "added" }
    }
  }

  if (status === "alreadyInDeck") return { kind: "alreadyInDeck" }

  if (status === "same") {
    if (input.lastMatchesHeld && input.printingUncertain) {
      return collectorGuideCue(state.tooFarActive, input.now, input.lastAcceptedAt)
    }
    return { kind: "same" }
  }

  if (input.showLanguageHint) return { kind: "languageHint" }
  if (input.showChineseHint) return { kind: "chineseHint" }

  if (state.tooFarActive) return { kind: "tooFar" }

  const sustainedUnreadable =
    state.outlinedSince !== undefined && input.now - state.outlinedSince >= UNREAD_HINT_DELAY_MS
  if (sustainedUnreadable && (status === "unsure" || status === "steady")) {
    return { kind: "unsure" }
  }
  if (state.unsureShownAt !== undefined && input.now - state.unsureShownAt < CUE_MIN_DWELL_MS) {
    return { kind: "unsure" }
  }

  return { kind: "none" }
}

function collectorGuideCue(tooFarActive: boolean, now: number, lastAcceptedAt?: number): FrameCue {
  const windowOpen =
    lastAcceptedAt !== undefined && now - lastAcceptedAt <= IN_FRAME_UPGRADE_WINDOW_MS
  if (!windowOpen) return { kind: "collectorGuide", mode: "rescan" }
  return { kind: "collectorGuide", mode: tooFarActive ? "moveCloser" : "reading" }
}

export function frameCueEqual(a: FrameCue, b: FrameCue): boolean {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case "matched":
      return b.kind === "matched" && a.message === b.message
    case "rejected":
      return b.kind === "rejected" && a.message === b.message
    case "collectorGuide":
      return b.kind === "collectorGuide" && a.mode === b.mode
    default:
      return true
  }
}
