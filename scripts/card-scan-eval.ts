/** why: Scryfall's live name lists keep this out of CI, so scanner accuracy regressions go untested. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import type { CardPhotoText } from "../modules/card-text-reader"
import {
  cardNameIndex,
  firstUnambiguousCardName,
  nameFromCardTop,
  type CardNameIndex,
} from "../src/features/decks/cardNameMatch"
import { cardTextLinesTopFirst } from "../src/features/decks/cardScan"
import { framedRowsFromCardTop, type ScanFraming } from "../src/features/decks/cardTextLayout"

const TEXT_ONLY_NAME_LINES = 6
const LABEL_LINES_FROM_TOP = 3
const SCRYFALL = "https://api.scryfall.com"
const scansDir = path.join(__dirname, "card-scans")
// why: Scryfall asks for few catalog requests, and the flavor-name search pages for about a minute.
const catalogCache = path.join(
  __dirname,
  "..",
  "node_modules",
  ".cache",
  "card-scan-eval-catalog.json",
)

type RecordedScan = { card: string } & (
  { textBlocks: string[] } | { photo: CardPhotoText; framing: ScanFraming }
)

async function scryfall(url: string) {
  await new Promise((resolve) => setTimeout(resolve, 120))
  const response = await fetch(url, {
    headers: {
      "User-Agent": "ScryveDeckBuilder/1.0 (https://scryve.sow.care)",
      "Accept": "application/json",
    },
  })
  return (await response.json()) as {
    data: (string | { name: string; flavor_name?: string })[]
    next_page?: string
  }
}

async function liveIndex() {
  if (existsSync(catalogCache)) {
    const saved = JSON.parse(readFileSync(catalogCache, "utf8")) as {
      names: string[]
      alternates: [string, string][]
    }
    return cardNameIndex(saved.names, saved.alternates)
  }
  const names = (await scryfall(`${SCRYFALL}/catalog/card-names`)).data as string[]
  const alternates: [string, string][] = []
  let next: string | undefined = `${SCRYFALL}/cards/search?q=has%3Aflavorname&unique=prints`
  while (next) {
    const page = await scryfall(next)
    for (const card of page.data)
      if (typeof card === "object" && card.flavor_name)
        alternates.push([card.flavor_name, card.name])
    next = page.next_page
  }
  mkdirSync(path.dirname(catalogCache), { recursive: true })
  writeFileSync(catalogCache, JSON.stringify({ names, alternates }))
  return cardNameIndex(names, alternates)
}

function scannedName(index: CardNameIndex, scan: RecordedScan) {
  if ("textBlocks" in scan) {
    const lines = cardTextLinesTopFirst(scan.textBlocks).slice(0, TEXT_ONLY_NAME_LINES)
    return firstUnambiguousCardName(index, lines)
  }
  return nameFromCardTop(index, framedRowsFromCardTop(scan.photo, scan.framing))
}

function labeledCardIsAtFrameTop(index: CardNameIndex, scan: RecordedScan) {
  if ("textBlocks" in scan) return true
  const top = cardTextLinesTopFirst(framedRowsFromCardTop(scan.photo, scan.framing).flat())
  return top
    .slice(0, LABEL_LINES_FROM_TOP)
    .some((line) => firstUnambiguousCardName(index, [line])?.name === scan.card)
}

async function main() {
  const index = await liveIndex()
  for (const file of readdirSync(scansDir).filter((name) => name.endsWith(".json"))) {
    const scans: RecordedScan[] = JSON.parse(readFileSync(path.join(scansDir, file), "utf8"))
    const wrong = new Map<string, number>()
    let right = 0
    let unsure = 0
    let atTop = 0
    let rightAtTop = 0
    for (const scan of scans) {
      const top = labeledCardIsAtFrameTop(index, scan)
      const match = scannedName(index, scan)
      const framedAtTop = top && "photo" in scan
      if (framedAtTop) atTop++
      if (!match) unsure++
      else if (match.name === scan.card) {
        right++
        if (framedAtTop) rightAtTop++
      } else {
        const entry = `${match.name} (was ${scan.card})`
        wrong.set(entry, (wrong.get(entry) ?? 0) + 1)
      }
    }
    const wrongCount = scans.length - right - unsure
    console.log(
      `${file}: ${scans.length} photos, ${right} right, ${wrongCount} wrong, ${unsure} unsure` +
        (atTop ? ` (labeled card at the top of the frame: ${rightAtTop} of ${atTop} right)` : ""),
    )
    for (const [entry, count] of wrong) console.log(`  wrong ×${count}: ${entry}`)
  }
}

void main()
