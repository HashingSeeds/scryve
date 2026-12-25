import { supportsCardPricing, supportsCardScanning } from "@/features/collection/systemCapabilities"
import type { PlaySystemId } from "@/features/game/playSystems"

import { SYSTEMS, type SystemDefinition } from "../../convex/lib/systems"
import { demoFormat, demoStartingLife, gameExtras } from "./stage/systems"

const list = new Intl.ListFormat("en")
const FORMATS_SHOWN = 5

// What Scryve does for a game, read from the app's registry so a new game's page writes itself.
export function gameFacts(id: PlaySystemId) {
  const game: SystemDefinition = SYSTEMS[id]
  const { heading, goal } = game.counter
  const race = goal.kind === "race" && goal.to > 0
  const start = demoStartingLife(id).toLocaleString("en")
  const format = game.formats.find((entry) => entry.id === demoFormat(id))
  const inFormat = format ? ` in ${format.label}` : ""
  const table = game.table
  const board = [
    ...(gameExtras(id).board ?? []),
    ...(table ? [...table.counters, ...table.designations].map(({ label }) => label) : []),
  ]
  const formats = game.formats.map(({ label }) => label)
  const more = formats.length - FORMATS_SHOWN
  const tracked = list.format(board.length ? board : ["Dice and coin flips"])
  const rows: readonly (readonly [string, string])[] = [
    [heading, race ? `Race to ${goal.to}` : `Starts at ${start}${inFormat}`],
    ["On the board", tracked],
    [
      "Formats",
      more > 0
        ? `${formats.slice(0, FORMATS_SHOWN).join(", ")} and ${more} more`
        : list.format(formats),
    ],
    ["Scanning", supportsCardScanning(id) ? "Yes, on iPhone and Android" : "Not yet"],
    ["Prices", supportsCardPricing(id) ? "Yes" : "Not yet"],
    ["Events", `${game.roundClock.minutes}-minute rounds`],
  ]
  const goalLine = race ? `Race to ${goal.to} ${heading}` : `${start} ${heading}${inFormat}`
  return { rows, summary: `${goalLine} · ${tracked}` }
}
