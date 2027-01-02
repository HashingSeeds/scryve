import { isScryfallGame, supportsLocalCatalog } from "@/features/rules/localCards"

import { FACET_SOURCES } from "./facetSources"

/** why: games other than Magic filter on the offline card file, which web doesn't keep. */
export function facetSource(game: string) {
  return supportsLocalCatalog(game) ? FACET_SOURCES[game] : undefined
}

export function hasCardFilters(game: string) {
  return isScryfallGame(game) || supportsLocalCatalog(game)
}
