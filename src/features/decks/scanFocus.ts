import {
  acceptedKey,
  AGREEING_READS_TO_SETTLE,
  pastUpgrades,
  type ScanSessionState,
  type ScanStep,
} from "./scanSession"

export type SameCardReference = { picture?: string; art?: string }
export type ScanFocus = {
  readsPicture: boolean
  readEveryMs: number
  sameCard?: SameCardReference
}

export const FULL_FOCUS: ScanFocus = { readsPicture: true, readEveryMs: 0 }

export function sameScanFocus(a: ScanFocus, b: ScanFocus) {
  return (
    a.readsPicture === b.readsPicture &&
    a.readEveryMs === b.readEveryMs &&
    a.sameCard?.picture === b.sameCard?.picture &&
    a.sameCard?.art === b.sameCard?.art
  )
}
const SETTLED_READ_MS = 600
const SHINE_READ_MS = 300
const SAME_CARD_READ_MS = 300

function settled(session: Pick<ScanSessionState, "lastAccepted" | "agreeingReads">) {
  const last = session.lastAccepted
  if (!last || last.symbolOnly) return false
  const reads = session.agreeingReads
  if (!reads || reads.count < AGREEING_READS_TO_SETTLE || reads.key !== acceptedKey(last))
    return false
  return true
}

export function scanFocus(
  step: Pick<ScanStep, "kind" | "match">,
  session: Pick<ScanSessionState, "lastAccepted" | "agreeingReads">,
  now: number,
  watchesShine = false,
  sameCard?: SameCardReference,
): ScanFocus {
  if (step.kind !== "held") return FULL_FOCUS
  const couldShine = watchesShine && session.lastAccepted?.finish === "nonfoil"
  if (sameCard && settled(session)) {
    return {
      readsPicture: false,
      readEveryMs: SAME_CARD_READ_MS,
      sameCard,
    }
  }
  if (pastUpgrades(session, now)) {
    return {
      readsPicture: step.match?.similarity !== 1,
      readEveryMs: couldShine ? SHINE_READ_MS : SETTLED_READ_MS,
    }
  }
  return FULL_FOCUS
}
