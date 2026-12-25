import { supportsCardScanning } from "@/features/collection/systemCapabilities"

import {
  FREE_DECK_LIMIT,
  FREE_DECK_VERSIONS,
  MAX_DECK_VERSIONS,
  MAX_PLAYERS,
  MAX_PREMIUM_DECKS,
} from "../../convex/lib/policy"
import { MAX_SYNC_RECORDS } from "../../convex/lib/syncLimits"
import { gameLabel, GAMES } from "./stage/systems"

// The site's words and what it highlights. Edit copy here, and reorder `highlights` to change what
// leads. Games come from the app's registry (stage/systems.ts).

const list = new Intl.ListFormat("en")
const games = list.format(GAMES.map(gameLabel))
const scanGames = list.format(GAMES.filter(supportsCardScanning).map(gameLabel))

export const hero = {
  headline: "Count life, scan cards, run events.",
  sub: `For ${games}. The phone works, so tap it.`,
}

export const meta = {
  title: `Scryve: life counter, card scanner, and events for ${games}`,
  description: `A life counter for 2 to ${MAX_PLAYERS} players, a card scanner with prices, decks with a record for every version, trades, pull lists, and store events. For ${games}, in your browser and on iPhone and Android.`,
}

// The phone screen each highlight opens (stage/screens.ts).
export type Demo = "board" | "nearby" | "scan" | "deck" | "pull" | "history" | "event" | "trade"

export interface Highlight {
  demo: Demo
  nav: string
  heading: string
  body: string
}

export const highlights: readonly Highlight[] = [
  {
    demo: "board",
    nav: "Play",
    heading: "On the table in seconds.",
    body: `2 to ${MAX_PLAYERS} players, seated the way you sit. A game on one phone needs no account.`,
  },
  {
    demo: "nearby",
    nav: "No signal",
    heading: "No signal? Still one game.",
    body: "Phones on the same Wi-Fi join with a code or QR. Every tap shows on every phone.",
  },
  {
    demo: "scan",
    nav: "Scan",
    heading: "Scan a card, see its price.",
    body: `On iPhone and Android, for ${scanGames}. Cards land in the binder you pick, and export as CSV.`,
  },
  {
    demo: "deck",
    nav: "Decks",
    heading: "Did your last change help?",
    body: "Save a version before you swap cards, and each version keeps its own record.",
  },
  {
    demo: "pull",
    nav: "Pull lists",
    heading: "Send a link, get the cards pulled.",
    body: "Anyone with the link can mark cards as they pull. Scanning a card checks it off.",
  },
  {
    demo: "history",
    nav: "History",
    heading: "Every game, one record.",
    body: "Every game you play lands in one history, with a win rate for each deck.",
  },
  {
    demo: "event",
    nav: "Events",
    heading: "Run Friday night from your phone.",
    body: "Swiss rounds or Commander pods. Players report their own results, and the store TV shows pairings, the clock, and standings.",
  },
  {
    demo: "trade",
    nav: "Trades",
    heading: "Know when a trade is even.",
    body: "Add cards to both sides and the prices total up. Commit the trade and your collection updates.",
  },
]

export const plans = [
  [`Life counter for 2 to ${MAX_PLAYERS} players`, "Yes", "Yes"],
  ["Nearby and connected play", "Yes", "Yes"],
  ["Rules and card search", "Yes", "Yes"],
  ["Scan and price cards", "Yes", "Yes"],
  ["Synced collection", "No", `${MAX_SYNC_RECORDS.toLocaleString("en")} cards`],
  ["Synced decks", `${FREE_DECK_LIMIT}`, `${MAX_PREMIUM_DECKS}`],
  ["Versions per deck", `${FREE_DECK_VERSIONS}`, `${MAX_DECK_VERSIONS}`],
  ["Compare lists side by side", "No", "Yes"],
] as const

export const facts = [
  ["No account for local play", "Sign in to sync decks or play over the internet."],
  ["No internet needed", "Local and nearby games work with no signal."],
  ["Seven languages", "Arabic reads right to left."],
  ["Open source, no ads", "MIT licensed on GitHub. Pro pays for the servers."],
] as const
