import { pastUpgrades, type ScanSessionState, type ScanStep } from "./scanSession"

export type ScanFocus = { readsPicture: boolean; readEveryMs: number }

export const FULL_FOCUS: ScanFocus = { readsPicture: true, readEveryMs: 0 }
const SETTLED_READ_MS = 600
const SHINE_READ_MS = 300

export function scanFocus(
  step: Pick<ScanStep, "kind" | "match">,
  session: Pick<ScanSessionState, "lastAccepted">,
  now: number,
  watchesShine = false,
): ScanFocus {
  if (step.kind !== "held" || !pastUpgrades(session, now)) return FULL_FOCUS
  const couldShine = watchesShine && session.lastAccepted?.finish === "nonfoil"
  return {
    readsPicture: step.match?.similarity !== 1,
    readEveryMs: couldShine ? SHINE_READ_MS : SETTLED_READ_MS,
  }
}
