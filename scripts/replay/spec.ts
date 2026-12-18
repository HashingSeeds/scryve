import { writeFileSync } from "node:fs"

import {
  cardScanSpec,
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
    // why: the app passes these resolved bands to the camera, so replay reads with the same levels.
    bands: scanOcrBands(spec, "ios"),
    artBand: spec.artBand,
  }),
)
console.log(`scripts/replay/.${profile}-${mode}-spec.json`)
