import type { HostInstance, ViewStyle } from "react-native"
import { AccessibilityInfo, Platform } from "react-native"

import { translate } from "@/i18n/translate"

import {
  MAX_POKEMON_HP,
  remainingHp,
  type PokemonCard,
  type PokemonInPlay,
} from "../../../convex/lib/table"
import { menuCornerStep, menuEdgeDepth, pentagonReach, type MenuPentagon } from "../menuPentagon"
import {
  getLifeFontSizeThatFits,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
  type LifeCardMenuCorner,
  type LifeCardMenuEdge,
} from "../playerCardTypes"
import { CONTENT_EDGES } from "../playerGridLayout"

export function contentInsetsFor(
  rotation: LifeCardContentRotation,
  insets: LifeCardContentInsets | undefined,
): LifeCardContentInsets {
  const edges = CONTENT_EDGES[rotation]
  return {
    top: insets?.[edges.top] ?? 0,
    right: insets?.[edges.right] ?? 0,
    bottom: insets?.[edges.bottom] ?? 0,
    left: insets?.[edges.left] ?? 0,
  }
}

export type MenuClearance = { top: number; left: number; right: number; middle: number }

/** why: what a header row flush with the seat's top edge keeps clear of the pentagon. One centered on that edge pushes rows spanning the seat `top` down, or holds `middle` free across the center; one on a top corner holds `left` or `right` free from that corner. */
export function menuClearance(
  rotation: LifeCardContentRotation,
  menuCorner: LifeCardMenuCorner | undefined,
  menuEdgeCenter: LifeCardMenuEdge | undefined,
  pentagon: MenuPentagon,
): MenuClearance {
  const edges = CONTENT_EDGES[rotation]
  if (menuEdgeCenter === edges.top) {
    const across = (side: "left" | "right") =>
      pentagonReach(pentagon, edges[side], { edge: edges.top, depth: 0 })
    return {
      top: menuEdgeDepth(pentagon, edges.top),
      left: 0,
      right: 0,
      middle: across("left") + across("right"),
    }
  }
  const along = (side: "left" | "right") =>
    menuCornerStep(pentagon, menuCorner, edges.top, edges[side], 0)
  return { top: 0, left: along("left"), right: along("right"), middle: 0 }
}

export function moveFocus(target: HostInstance | null | undefined) {
  if (!target) return
  if (Platform.OS === "web") target.focus()
  else AccessibilityInfo.sendAccessibilityEvent(target, "focus")
}

export function rotatedLayerStyle(
  rotation: LifeCardContentRotation,
  cardWidth: number,
  cardHeight: number,
): ViewStyle {
  const sideways = Math.abs(rotation) === 90
  const bounds: ViewStyle =
    sideways && cardWidth > 0 && cardHeight > 0
      ? {
          width: cardHeight,
          height: cardWidth,
          left: (cardWidth - cardHeight) / 2,
          top: (cardHeight - cardWidth) / 2,
          right: undefined,
          bottom: undefined,
        }
      : {}
  return { ...bounds, transform: [{ rotate: `${rotation}deg` }] }
}

export const HERO_FONT_MAX = 96
const HERO_FONT_FALLBACK = 80
const HERO_FONT_MIN = 30
const HERO_GUTTER = 56

export function heroFontSize(input: {
  width: number
  height: number
  digits: number
  fontScale: number
}): number {
  if (!(input.width > 0)) return HERO_FONT_FALLBACK
  return Math.max(
    HERO_FONT_MIN,
    Math.min(
      HERO_FONT_MAX,
      getLifeFontSizeThatFits({
        availableWidth: input.width - HERO_GUTTER * 2,
        availableHeight: Math.max(input.height, 1),
        digits: Math.max(input.digits, 2),
        fontScale: input.fontScale,
      }),
    ),
  )
}

export const CHIP_BAR_HEIGHT = 3
const BENCH_MAX_FONT_SCALE = 1.3
const BENCH_CHIP = {
  regular: { height: 56, nameSize: 12, nameLine: 18, hpSize: 22, hpLine: 24 },
  compact: { height: 44, nameSize: 12, nameLine: 14, hpSize: 17, hpLine: 19 },
}

// why: Android caps font size at maxFontSizeMultiplier but not explicit lineHeight, so chip text opts out of scaling and scales once here.
export function benchChipMetrics(compact: boolean, fontScale: number) {
  const chip = compact ? BENCH_CHIP.compact : BENCH_CHIP.regular
  const scale = Math.min(fontScale, BENCH_MAX_FONT_SCALE)
  return {
    height: chip.height + (chip.nameLine + chip.hpLine) * (scale - 1),
    nameSize: chip.nameSize * scale,
    nameLine: chip.nameLine * scale,
    hpSize: chip.hpSize * scale,
    hpLine: chip.hpLine * scale,
  }
}
export type BenchChipMetrics = ReturnType<typeof benchChipMetrics>

// why: the table requires HP that installed clients can read, and real damage never reaches max HP, so a Pokémon placed before its card is chosen stays in play.
export const CARDLESS_POKEMON: PokemonCard = { hp: MAX_POKEMON_HP, prizes: 1 }

export function isCardless(pokemon: Pick<PokemonInPlay, "hp" | "cardId">) {
  return pokemon.hp === MAX_POKEMON_HP && pokemon.cardId === undefined
}

export function pokemonReadout(pokemon: Pick<PokemonInPlay, "hp" | "damage" | "cardId">) {
  return isCardless(pokemon) ? pokemon.damage : remainingHp(pokemon)
}

export function pokemonName(pokemon: Pick<PokemonInPlay, "name">): string {
  return pokemon.name?.trim() || translate("board:pokemon.unnamed")
}

export function knockoutMessage(input: {
  pokemon: Pick<PokemonInPlay, "name">
  takerName?: string
  prizesTaken: number
}): string {
  const name = pokemonName(input.pokemon)
  if (!input.takerName || input.prizesTaken === 0)
    return translate("board:pokemon.knockedOut", { name })
  return translate("board:pokemon.knockedOutTakes", {
    name,
    taker: input.takerName,
    count: input.prizesTaken,
  })
}

export function parseHp(value: string): number | undefined {
  const trimmed = value.trim()
  if (!/^\d{1,3}$/.test(trimmed)) return undefined
  const hp = Number(trimmed)
  return hp > 0 ? hp : undefined
}
