import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import {
  counterValueLabel,
  defaultStartingLife,
  playFormatLabel,
  playSystemFormats,
  playSystemShortLabel,
  type PlaySystemId,
} from "./playSystems"
import { isSystemVisible, VISIBLE_SYSTEM_IDS } from "./systemVisibility"
import type { GameVariant } from "../../../convex/lib/treachery"
import { defaultTeamLife } from "../../../convex/lib/twoHeadedGiant"

export interface GameType {
  id: string
  system?: PlaySystemId
  format?: string
  variant?: GameVariant
}

const FEATURED: readonly GameType[] = [
  { id: "commander", system: "mtg", format: "commander" },
  { id: "treachery", system: "mtg", format: "commander", variant: "treachery" },
  { id: "archenemy", system: "mtg", format: "constructed", variant: "archenemy" },
  { id: "2hg", system: "mtg", format: "limited", variant: "twoHeadedGiant" },
  { id: "2hg-commander", system: "mtg", format: "commander", variant: "twoHeadedGiant" },
  { id: "mtg-standard", system: "mtg", format: "standard" },
  { id: "ygo-advanced", system: "ygo", format: "advanced" },
  { id: "pokemon-standard", system: "pokemon", format: "standard" },
  { id: "lorcana-core", system: "lorcana", format: "core" },
  { id: "fab-cc", system: "fab", format: "cc" },
  { id: "riftbound-constructed", system: "riftbound", format: "constructed" },
  { id: "riftbound-2v2", system: "riftbound", format: "constructed", variant: "twoVsTwo" },
  { id: "onepiece-standard", system: "onepiece", format: "standard" },
  { id: "gundam-standard", system: "gundam", format: "standard" },
  { id: "none" },
]

export const FEATURED_GAME_TYPES = FEATURED.filter(
  (type) => !type.system || isSystemVisible(type.system),
)

function featuredFormat(system: PlaySystemId, format: string) {
  return FEATURED_GAME_TYPES.find(
    (type) => !type.variant && type.system === system && type.format === format,
  )
}

export const MORE_GAME_TYPES: readonly GameType[] = VISIBLE_SYSTEM_IDS.flatMap((system) =>
  playSystemFormats(system)
    .filter(({ id }) => !featuredFormat(system, id))
    .map(({ id }) => ({ id: `${system}-${id}`, system, format: id })),
)

export function gameTypeId(
  system: PlaySystemId | undefined,
  format?: string,
  variant?: GameVariant,
) {
  if (!system || !format) return "none"
  if (variant === "treachery" || variant === "archenemy") return variant
  if (variant === "twoHeadedGiant") return format === "commander" ? "2hg-commander" : "2hg"
  if (variant === "twoVsTwo") return `${system}-2v2`
  return featuredFormat(system, format)?.id ?? `${system}-${format}`
}

export function gameTypesBySystem(types: readonly GameType[]) {
  return VISIBLE_SYSTEM_IDS.map((system) => ({
    system,
    types: types.filter((type) => type.system === system),
  })).filter((group) => group.types.length > 0)
}

const SUGGESTED_COUNT = 1

type Played = Pick<GameType, "system" | "format" | "variant">

export function newGameTypes({
  chosen,
  recent,
  recentRow = Boolean(recent),
  connected,
}: {
  chosen?: Played
  recent?: Played
  recentRow?: boolean
  connected: boolean
}) {
  const offered = [...FEATURED_GAME_TYPES, ...MORE_GAME_TYPES].filter(
    (type) => connected || type.variant !== "treachery",
  )
  const recentId = recent && gameTypeId(recent.system, recent.format, recent.variant)
  const candidates = offered.filter((type) => type.id !== recentId)
  const chosenId = chosen && gameTypeId(chosen.system, chosen.format)
  const played = [chosen?.system, recent?.system]
  const featured = candidates.filter((type) => type.system && FEATURED_GAME_TYPES.includes(type))
  const ranked = new Set([
    ...candidates.filter((type) => type.system && type.id === chosenId),
    ...featured.filter((type) => played.includes(type.system)),
    ...featured,
  ])
  const suggested = [
    ...[...ranked].slice(0, SUGGESTED_COUNT - (recentRow ? 1 : 0)),
    ...candidates.filter((type) => !type.system),
  ]
  const more = offered.filter((type) => !suggested.includes(type))
  return {
    suggested,
    more: gameTypesBySystem(more),
  }
}

export interface GameTab {
  system?: PlaySystemId
  types: readonly GameType[]
}

// why: ranking only by what was played, never by the current pick, keeps tabs from moving under a player's taps.
export function newGameTabs({
  chosen,
  played = [],
  recent,
  connected,
}: {
  chosen?: Played
  played?: readonly PlaySystemId[]
  recent: readonly Played[]
  connected: boolean
}): GameTab[] {
  const offered = [...FEATURED_GAME_TYPES, ...MORE_GAME_TYPES].filter(
    (type) => connected || type.variant !== "treachery",
  )
  const playedIds = [...recent, ...(chosen ? [chosen] : [])].map((played) =>
    gameTypeId(played.system, played.format, played.variant),
  )
  const systems = [
    ...new Set([
      chosen?.system,
      ...recent.map(({ system }) => system),
      ...played,
      ...VISIBLE_SYSTEM_IDS,
    ]),
  ].filter((system): system is PlaySystemId => system !== undefined && isSystemVisible(system))
  return [
    ...systems.map((system) => {
      const types = offered.filter((type) => type.system === system)
      const played = [...new Set(playedIds)].flatMap((id) => types.filter((type) => type.id === id))
      return { system, types: [...played, ...types.filter((type) => !played.includes(type))] }
    }),
    { types: offered.filter((type) => !type.system) },
  ]
}

export function recentGameTypes({
  tabs,
  recent,
  limit = 3,
}: {
  tabs: readonly GameTab[]
  recent: readonly Played[]
  limit?: number
}): GameType[] {
  const byId = new Map<string, GameType>()
  for (const tab of tabs) {
    for (const type of tab.types) byId.set(type.id, type)
  }
  const seen = new Set<string>()
  const result: GameType[] = []
  for (const played of recent) {
    const id = gameTypeId(played.system, played.format, played.variant)
    if (seen.has(id)) continue
    const type = byId.get(id)
    if (!type) continue
    seen.add(id)
    result.push(type)
    if (result.length >= limit) break
  }
  return result
}

export function gameTypeLabel(type: GameType) {
  if (type.variant === "treachery") return translate("connected:treachery.name")
  if (type.variant === "archenemy") return translate("board:scheme.title")
  if (type.variant === "twoHeadedGiant")
    return translate(
      type.format === "commander"
        ? "play:newGame.twoHeadedGiantCommander"
        : "play:newGame.twoHeadedGiant",
    )
  if (type.variant === "twoVsTwo") return translate("play:newGame.twoVsTwo")
  if (!type.system) return translate("systems:noSystem")
  return playFormatLabel(type.system, type.format)
}

export function gameTypeCounterDetail(type: GameType, seats: number) {
  return counterValueLabel(
    type.system,
    type.variant === "twoHeadedGiant"
      ? defaultTeamLife(type.format)
      : defaultStartingLife(type.system, type.format, seats),
  )
}

export function gameTypeDetail(type: GameType, seats: number) {
  const life = gameTypeCounterDetail(type, seats)
  return type.system ? joinParts([playSystemShortLabel(type.system), life]) : life
}
