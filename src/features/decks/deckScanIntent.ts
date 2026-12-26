import { loadString, saveString } from "@/utils/storage"

const intentKey = (deckKey: string) => `decks.scanIntent.v1.${deckKey}`

export const hasDeckScanIntent = (deckKey: string) => loadString(intentKey(deckKey)) !== null

export const isListDeck = (deckKey: string) => loadString(intentKey(deckKey)) === "list"

// why: cards scanned by name stay in the deck with printings nobody chose, so scanning owned cards later must not clear "list".
export function saveDeckScanIntent(deckKey: string, intent: "list" | "own") {
  if (intent === "list" || !hasDeckScanIntent(deckKey)) saveString(intentKey(deckKey), intent)
}
