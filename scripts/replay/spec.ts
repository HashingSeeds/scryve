import { writeFileSync } from "node:fs"

import { catalogGame } from "./game"
import { systemCommerceCapabilities } from "../../src/features/collection/systemCapabilities"
import {
  cardScanSpec,
  COLLECTOR_LANGUAGES,
  scanOcrBands,
  type CollectorScanProfile,
} from "../../src/features/decks/cardScan"

const profile = (process.argv[2] ?? "onepiece") as CollectorScanProfile
const mode = process.argv[3] ?? "raw"
const spec = cardScanSpec(profile)
writeFileSync(
  `scripts/replay/.${profile}-${mode}-spec.json`,
  JSON.stringify({
    mode,
    profile,
    cardAspect: spec.cardAspect,
    bands: scanOcrBands(spec, "ios"),
    artBand: spec.artBand,
    // why: mirrors the languages CardScanner passes the camera; omitted means the camera's defaults.
    foilLanguages: systemCommerceCapabilities(catalogGame(profile)).foilStarDetection
      ? COLLECTOR_LANGUAGES
      : undefined,
  }),
)
console.log(`scripts/replay/.${profile}-${mode}-spec.json`)
