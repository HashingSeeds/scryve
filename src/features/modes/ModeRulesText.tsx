import type { TextStyle } from "react-native"

import { CardSymbolText } from "@/components/CardSymbolText"

import modeCardText from "./modeCardText.json"
import type { ModeCard } from "../../../convex/lib/modeDecks"

const TEXT_BY_ID: Partial<Record<string, string>> = modeCardText

export function ModeRulesText({ card, size }: { card: ModeCard; size: "xs" | "sm" }) {
  const text = TEXT_BY_ID[card.id]
  return text ? (
    <CardSymbolText game="mtg" size={size} selectable style={$english} text={text} />
  ) : null
}

// why: the rules are English in every language, and iOS otherwise moves their punctuation in right-to-left ones.
const $english: TextStyle = { writingDirection: "ltr" }
