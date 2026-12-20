import { createHash } from "node:crypto"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { CardEnergySample } from "../../modules/card-text-reader"
import {
  ENERGY_TYPES,
  energySampleParts,
  type EnergyTemplateSource,
  type EnergyType,
} from "../../src/features/decks/energySymbol"

function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const replayPath = take("--replay")
  const photos = take("--photos")
  const out = take("--out") ?? "src/features/decks/energySymbolTemplates.ts"
  if (!replayPath || !photos) {
    console.error(
      "usage: energyTemplates.ts --replay <crop.jsonl> --photos <dir of <Type>-<card id>.png> [--out <file.ts>]",
    )
    process.exit(2)
  }
  const nameByHash = new Map(
    readdirSync(photos).map((file) => [
      createHash("sha256")
        .update(readFileSync(join(photos, file)))
        .digest("hex"),
      file,
    ]),
  )
  const templates: EnergyTemplateSource[] = []
  for (const line of readFileSync(replayPath, "utf8").split("\n").filter(Boolean)) {
    const record = JSON.parse(line) as { image: string; energy?: CardEnergySample }
    const file = nameByHash.get(record.image)
    const [type, ...card] = file?.replace(/\.[^.]+$/, "").split("-") ?? []
    if (!file || !ENERGY_TYPES.includes(type as EnergyType)) continue
    const parts = record.energy && energySampleParts(record.energy)
    if (!parts) throw new Error(`${file} has no energy sample`)
    const lab = parts.lab.map((value) => Math.round(value * 100) / 100) as [number, number, number]
    templates.push({
      type: type as EnergyType,
      center: record.energy!.center,
      lab,
      card: card.join("-"),
    })
  }
  templates.sort(
    (a, b) =>
      ENERGY_TYPES.indexOf(a.type) - ENERGY_TYPES.indexOf(b.type) || a.card.localeCompare(b.card),
  )
  const rows = templates.map(
    ({ type, center, lab, card }) =>
      `  { card: "${card}", type: "${type}", lab: [${lab.join(", ")}], center:\n    "${center}" },`,
  )
  writeFileSync(out, `export const ENERGY_TEMPLATE_SOURCES = [\n${rows.join("\n")}\n] as const\n`)
  console.log(`${templates.length} templates -> ${out}`)
}

main()
