import { pastUpgrades, type ScanSessionState, type ScanStep } from "./scanSession"

export type SameCardReference = { picture?: string; art?: string }
export type ScanFocus = {
  readsPicture: boolean
  readEveryMs: number
  sameCard?: SameCardReference
}

export const FULL_FOCUS: ScanFocus = { readsPicture: true, readEveryMs: 0 }
const SETTLED_READ_MS = 600
const SHINE_READ_MS = 300

function settled(
  session: Pick<ScanSessionState, "lastAccepted" | "languageRead">,
  now: number,
  watchesShine: boolean,
  finishLocked: boolean,
) {
  const last = session.lastAccepted
  if (!last || last.symbolOnly) return false
  // why: without the light, a nonfoil card can still turn foil when a later frame reads its star, so keep reading its text.
  const finishSettled =
    finishLocked || watchesShine || last.finish !== "nonfoil" || Boolean(last.onlyFinish)
  if (!finishSettled) return false
  if (pastUpgrades(session, now)) return true
  const language = session.languageRead
  return (
    Boolean(last.onlyPrinting) &&
    last.evidence === "setAndNumber" &&
    language?.agreed === last.language &&
    language.last === last.language
  )
}

export function scanFocus(
  step: Pick<ScanStep, "kind" | "match">,
  session: Pick<ScanSessionState, "lastAccepted" | "languageRead">,
  now: number,
  watchesShine = false,
  sameCard?: SameCardReference,
  finishLocked = false,
): ScanFocus {
  if (step.kind !== "held") return FULL_FOCUS
  const couldShine = watchesShine && session.lastAccepted?.finish === "nonfoil"
  if (sameCard && settled(session, now, watchesShine, finishLocked)) {
    return {
      readsPicture: false,
      readEveryMs: couldShine ? SHINE_READ_MS : 0,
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
