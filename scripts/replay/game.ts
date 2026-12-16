import type { CollectorScanProfile } from "../../src/features/decks/cardScan"

export function catalogGame(profile: CollectorScanProfile) {
  switch (profile) {
    case "magic":
      return "mtg"
    case "yugioh":
      return "ygo"
    case "pokemon_tcg":
      return "pokemon"
    default:
      return profile
  }
}
