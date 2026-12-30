import { pastUpgrades, type ScanSessionState, type ScanStep } from "./scanSession"

export type ScanFocus = { readsPicture: boolean; readEveryMs: number }

export const FULL_FOCUS: ScanFocus = { readsPicture: true, readEveryMs: 0 }
const SETTLED: ScanFocus = { readsPicture: false, readEveryMs: 600 }
// why: moving shine shows only across 8 looks within 4 s, so slower reads would miss foils.
const WATCHING_SHINE: ScanFocus = { readsPicture: false, readEveryMs: 300 }

/**
 * why: reading text and matching pictures is most of a scanning phone's heat, and a held card past
 * its upgrades can't change. Slow reads still catch another card, another printing of this one, or
 * a late foil star, and any read that isn't the held card starts everything again.
 */
export function scanFocus(
  step: Pick<ScanStep, "kind">,
  session: Pick<ScanSessionState, "lastAccepted">,
  now: number,
  watchesShine = false,
): ScanFocus {
  if (step.kind !== "held" || !pastUpgrades(session, now)) return FULL_FOCUS
  return watchesShine && session.lastAccepted?.finish === "nonfoil" ? WATCHING_SHINE : SETTLED
}
