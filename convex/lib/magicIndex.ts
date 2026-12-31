import { v } from "convex/values"

import { normalizeCardName } from "./games/cards"
import { objectRecord } from "./scryfall"

export const magicIndexCardValidator = v.object({
  name: v.string(),
  manaValue: v.optional(v.number()),
  typeLine: v.optional(v.string()),
  colorIdentity: v.optional(v.string()),
  legalFormats: v.array(v.string()),
})

export type MagicIndexCard = {
  name: string
  manaValue?: number
  typeLine?: string
  colorIdentity?: string
  legalFormats: string[]
}

export function parseMagicIndexDataset(body: unknown) {
  const root = objectRecord(body)
  const version = typeof root?.version === "string" ? root.version.trim() : ""
  const rawCards = root?.cards
  if (!version || !Array.isArray(rawCards)) return null
  const byName = new Map<string, MagicIndexCard>()
  for (const raw of rawCards) {
    const card = objectRecord(raw)
    const name = typeof card?.name === "string" ? card.name.trim() : ""
    if (!card || !name || name.length > 300) continue
    const nameKey = normalizeCardName(name)
    if (!nameKey) continue
    const manaValue =
      typeof card.manaValue === "number" && Number.isFinite(card.manaValue) && card.manaValue >= 0
        ? card.manaValue
        : undefined
    const typeLine =
      typeof card.typeLine === "string" && card.typeLine.trim()
        ? card.typeLine.trim().slice(0, 200)
        : undefined
    const colorIdentity =
      typeof card.colorIdentity === "string" && /^[WUBRG]*$/.test(card.colorIdentity)
        ? card.colorIdentity
        : undefined
    const legalFormats = Array.isArray(card.legalFormats)
      ? [
          ...new Set(
            card.legalFormats.filter(
              (format): format is string => typeof format === "string" && format.length <= 32,
            ),
          ),
        ]
      : []
    byName.set(nameKey, {
      name,
      ...(manaValue === undefined ? {} : { manaValue }),
      ...(typeLine === undefined ? {} : { typeLine }),
      ...(colorIdentity === undefined ? {} : { colorIdentity }),
      legalFormats,
    })
  }
  const cards = [...byName.entries()]
    .map(([nameKey, card]) => ({ nameKey, card }))
    .sort((left, right) =>
      left.nameKey < right.nameKey ? -1 : left.nameKey > right.nameKey ? 1 : 0,
    )
    .map(({ card }) => card)
  return { version, cards }
}
