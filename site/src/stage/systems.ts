import { defaultStartingLife, type PlaySystemId } from "@/features/game/playSystems"

import { SYSTEM_IDS, SYSTEMS } from "../../../convex/lib/systems"

// Every game the site names, lists, or gives a page. A game shows up here once the app's registry
// (convex/lib/systems/definitions.ts) marks it "general", so alpha and beta games stay hidden.
export const GAMES: readonly PlaySystemId[] = SYSTEM_IDS.filter(
  (id) => SYSTEMS[id].release === "general",
)

interface Extras {
  // The page's address. A game without one uses its registry id.
  path?: string
  // Drawn on a 24 unit box.
  icon?: { color: string; paths: string }
  // Seats at the demo table. Two unless set.
  seats?: number
  // Totals mid-game, one per seat, so the demo board looks played.
  values?: readonly number[]
  // What the board tracks that the registry doesn't list.
  board?: readonly string[]
}

// Optional polish. A released game works without an entry.
const EXTRAS: Partial<Record<PlaySystemId, Extras>> = {
  mtg: {
    path: "magic",
    icon: {
      color: "#e8c1b4",
      paths: '<path d="M12 3 14.7 9.3 21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z"/>',
    },
    seats: 5,
    values: [32, 27, 40, 18, 35],
    board: ["Commander damage"],
  },
  ygo: {
    path: "yugioh",
    icon: {
      color: "#b48ce0",
      paths: '<path d="M4 6h16l-8 14Z"/><circle cx="12" cy="11.5" r="2"/>',
    },
    values: [8000, 5300],
    board: ["Attack calculator"],
  },
  pokemon: {
    icon: {
      color: "#e8c872",
      paths:
        '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.5"/><path d="M3.5 12h6m5 0h6"/>',
    },
    values: [3, 4],
    board: ["Active and bench HP"],
  },
}

export const gameExtras = (id: PlaySystemId): Extras => EXTRAS[id] ?? {}
export const gamePath = (id: PlaySystemId) => gameExtras(id).path ?? id
export const gameLabel = (id: PlaySystemId) => SYSTEMS[id].shortLabel

// The site's Magic demo is a Commander table, so its life and counters are Commander's.
export function demoFormat(system: PlaySystemId) {
  return system === "mtg" ? "commander" : undefined
}

export const demoStartingLife = (id: PlaySystemId) => defaultStartingLife(id, demoFormat(id))
