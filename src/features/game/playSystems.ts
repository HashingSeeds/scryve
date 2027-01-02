import systems from "@/i18n/en/systems"
import { formatNumber } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { deckFormats, deckSections } from "../../../convex/lib/deckGames"
import {
  formatDefinition,
  isSystemId,
  NO_TABLE,
  SYSTEM_IDS,
  startingValueRange,
  SYSTEMS,
  tableRules,
  type CardFilterDefinition,
  type CounterDefinition,
  type DeckSection,
  type SystemId,
  type TableDefinition,
} from "../../../convex/lib/systems"

export const PLAY_SYSTEM_IDS = SYSTEM_IDS
export type PlaySystemId = SystemId
export const NO_PLAY_SYSTEM = "none"

export type CounterRules = CounterDefinition
export type TableRules = TableDefinition

export type PlaySystemRules = {
  id: PlaySystemId
  label: string
  shortLabel: string
  defaultFormat: string
  counter: CounterRules
}

function playRulesFor(id: PlaySystemId): PlaySystemRules {
  const { label, shortLabel, defaultFormat, counter } = SYSTEMS[id]
  return { id, label, shortLabel, defaultFormat: defaultFormat.play, counter }
}

// why: rules feed render paths, so each system keeps one stable object.
const PLAY_SYSTEMS: Record<PlaySystemId, PlaySystemRules> = {
  mtg: playRulesFor("mtg"),
  ygo: playRulesFor("ygo"),
  pokemon: playRulesFor("pokemon"),
  lorcana: playRulesFor("lorcana"),
  fab: playRulesFor("fab"),
  riftbound: playRulesFor("riftbound"),
  onepiece: playRulesFor("onepiece"),
  gundam: playRulesFor("gundam"),
}

const GENERIC_COUNTER: CounterRules = {
  label: "life",
  heading: "Life",
  singular: "life",
  plural: "life",
  defaultValue: 20,
  presets: [],
  tapStep: 1,
  quickAdjustments: [10, 5],
  scrubStep: 1,
  scrubSteps: 20,
  longPressStep: undefined,
  goal: { kind: "survive" },
  maxStartingValue: 999,
}

const GENERIC_PLAY_RULES = {
  id: NO_PLAY_SYSTEM,
  defaultFormat: "",
  counter: GENERIC_COUNTER,
} as const

export const isPlaySystemId = isSystemId

export function playSystemId(value: unknown): PlaySystemId {
  return isPlaySystemId(value) ? value : "mtg"
}

/** why: games saved before `system` existed are Magic, but an unknown system must show as No system. */
export function storedPlaySystem(value: unknown): PlaySystemId | undefined {
  if (value === undefined) return "mtg"
  return isPlaySystemId(value) ? value : undefined
}

export function playSystemRules(value?: unknown) {
  return isPlaySystemId(value) ? PLAY_SYSTEMS[value] : GENERIC_PLAY_RULES
}

export function playSystemFormats(value?: unknown) {
  return deckFormats(playSystemId(value))
}

export function playSystemFormat(value?: unknown, format?: string): string {
  const system = playSystemId(value)
  if (format && deckFormats(system).some((candidate) => candidate.id === format)) return format
  return SYSTEMS[system].defaultFormat.play
}

function playFormatDefinition(system: unknown, format?: string) {
  return formatDefinition(system, playSystemFormat(system, format))
}

export function defaultStartingLife(system?: unknown, format?: string, playerCount = 2): number {
  const counter = playSystemRules(system).counter
  if (!isPlaySystemId(system)) return counter.defaultValue
  const definition = playFormatDefinition(system, format)
  return (
    (playerCount > 2 ? definition?.multiplayerStartingValue : undefined) ??
    definition?.startingValue ??
    counter.defaultValue
  )
}

// why: system definitions hold one preset list per game, but setup offers what each format starts at. Empty means one fixed start, so setup shows no life row.
const LIFE_PRESETS: Record<
  PlaySystemId,
  { formats?: Record<string, readonly number[]>; rest: readonly number[] }
> = {
  mtg: {
    formats: {
      commander: [20, 30, 40, 50],
      paupercommander: [20, 30, 40],
      brawl: [25, 30],
    },
    rest: [20, 30],
  },
  ygo: { rest: [4000, 8000] },
  fab: { rest: [20, 40] },
  pokemon: { rest: [] },
  lorcana: { rest: [] },
  riftbound: { rest: [] },
  onepiece: { rest: [4, 5] },
  gundam: { rest: [6] },
}
const NO_SYSTEM_LIFE_PRESETS = [20, 30, 40]

export function lifePresets(system: unknown, format?: string): readonly number[] {
  if (!isPlaySystemId(system)) return NO_SYSTEM_LIFE_PRESETS
  const presets = LIFE_PRESETS[system]
  return presets.formats?.[playSystemFormat(system, format)] ?? presets.rest
}

export function playCommanderLethal(value: unknown, format?: string) {
  return playFormatDefinition(playSystemId(value), format)?.commanderDamage?.lethal
}

export function supportsCommanderDamage(value: unknown, format?: string): boolean {
  return playCommanderLethal(value, format) !== undefined
}

export function playTableRules(value: unknown, format?: string): TableRules {
  if (value === undefined || value === NO_PLAY_SYSTEM) return tableRules(undefined, undefined)
  return isPlaySystemId(value) ? tableRules(value, playSystemFormat(value, format)) : NO_TABLE
}

export function playFormatLabel(value: unknown, format?: string): string {
  const system = playSystemId(value)
  return formatName(system, playSystemFormat(system, format))
}

export function gameName(game: string): string {
  return hasOwnKey(systems.gameName, game) ? translate(`systems:gameName.${game}`) : game
}

export function modeDeckName({ id, name }: { id: string; name: string }): string {
  return hasOwnKey(systems.modeDeck, id) ? translate(`systems:modeDeck.${id}`) : name
}

const MODE_PRODUCT_YEARS: Partial<Record<string, number>> = { pc09: 2009, pc12: 2012, arc: 2010 }

export function modeProductName({ id, product }: { id: string; product: string }): string {
  const productId = id.split("-")[0]
  return hasOwnKey(systems.modeProduct, productId)
    ? translate(`systems:modeProduct.${productId}`, { year: MODE_PRODUCT_YEARS[productId] })
    : product
}

export function cardRarityLabel(rarity: string): string {
  const normalized = rarity.toLowerCase()
  return hasOwnKey(systems.cardRarity, normalized)
    ? translate(`systems:cardRarity.${normalized}`)
    : rarity.charAt(0).toUpperCase() + rarity.slice(1)
}

export function cardFilterOptionLabel(game: string, filterId: string, option: string): string {
  if (filterId === "format") return formatName(game, option)
  if (filterId === "domain") return domainName(option)
  if (filterId === "rarity")
    return hasOwnKey(systems.cardRarity, option)
      ? translate(`systems:cardRarity.${option}`)
      : option
  const labels = systems.cardFilterOption
  if (
    hasOwnKey(labels, game) &&
    hasOwnKey(labels[game], filterId) &&
    hasOwnKey(labels[game][filterId], option)
  )
    return translate(`systems:cardFilterOption.${game}.${filterId}.${option}`, {
      // why: only an option such as Pokémon's Stage1 carries a number, which its label shows in the reader's own digits.
      number: formatNumber(Number(/\d+$/.exec(option)?.[0] ?? 0)),
    })
  if (filterId === "counter") return formatNumber(Number(option))
  return hasOwnKey(systems.cardType, option) ? translate(`systems:cardType.${option}`) : option
}

export function domainName(domain: string): string {
  return hasOwnKey(systems.domain, domain) ? translate(`systems:domain.${domain}`) : domain
}

export function formatName(game: string, format: string): string {
  return hasOwnKey(systems.formatName, game) && hasOwnKey(systems.formatName[game], format)
    ? translate(`systems:formatName.${game}.${format}`)
    : format.charAt(0).toUpperCase() + format.slice(1)
}

export function counterValueLabel(value: unknown, count: number): string {
  return translate(`systems:counterValue.${playSystemRules(value).id}`, { count })
}

export function counterChangeLabel(value: unknown, count: number): string {
  return translate(`systems:counterChange.${playSystemRules(value).id}`, { count })
}

function hasOwnKey<Table extends object>(
  table: Table,
  key: string,
): key is Extract<keyof Table, string> {
  return Object.hasOwn(table, key)
}

export function playSystemShortLabel(value: unknown): string {
  return isPlaySystemId(value) ? gameName(value) : translate("systems:noSystem")
}

export function counterHeading(value: unknown): string {
  return translate(`systems:counterHeading.${playSystemRules(value).id}`)
}

export function counterLabel(value: unknown): string {
  return translate(`systems:counterLabel.${playSystemRules(value).id}`)
}

export function startingValueRangeMessage(value: unknown): string {
  const { id, counter } = playSystemRules(value)
  return translate(`systems:startingValueRange.${id}`, {
    min: startingValueRange(id).min,
    max: counter.maxStartingValue,
  })
}

export function tableItemLabel({ id, label }: { id: string; label: string }): string {
  return hasOwnKey(systems.tableItem, id) ? translate(`systems:tableItem.${id}`) : label
}

export function tableItemShortLabel(item: { id: string; label: string }): string {
  return hasOwnKey(systems.tableItemShort, item.id)
    ? translate(`systems:tableItemShort.${item.id}`)
    : tableItemLabel(item)
}

export function cardFilterLabel({ id, label }: Pick<CardFilterDefinition, "id" | "label">): string {
  return hasOwnKey(systems.cardFilter, id) ? translate(`systems:cardFilter.${id}`) : label
}

export function deckSectionLabel(game: string, { id, label }: DeckSection): string {
  if (id === "main") return isPlaySystemId(game) ? translate(`systems:section.main.${game}`) : label
  return hasOwnKey(systems.section, id) ? translate(`systems:section.${id}`) : label
}

const localizedSectionsCache = new Map<string, readonly DeckSection[]>()

export function localizedDeckSections(game: string, format: string): readonly DeckSection[] {
  const key = `${game}:${format}`
  const cached = localizedSectionsCache.get(key)
  if (cached) return cached
  const sections = deckSections(game, format).map((section) => ({
    ...section,
    label: deckSectionLabel(game, section),
  }))
  localizedSectionsCache.set(key, sections)
  return sections
}

const BLURB_VALUES: Partial<Record<string, Record<string, number>>> = {
  "mtg.commander": { cards: 100 },
  "mtg.brawl": { cards: 60 },
  "fab.cc": { cards: 60, copies: 3 },
  "fab.blitz": { cards: 40 },
  "riftbound.constructed": { cards: 40, copies: 3 },
  "onepiece.standard": { cards: 50, copies: 4 },
}

function formatBlurb(system: PlaySystemId, id: string, blurb: string): string {
  return hasOwnKey(systems.formatBlurb, system) && hasOwnKey(systems.formatBlurb[system], id)
    ? translate(`systems:formatBlurb.${system}.${id}`, BLURB_VALUES[`${system}.${id}`])
    : blurb
}

export function playFormatOptions(value: unknown) {
  const system = playSystemId(value)
  return deckFormats(system).map(({ id, blurb }) => ({
    id,
    label: formatName(system, id),
    ...(blurb ? { detail: formatBlurb(system, id, blurb) } : {}),
  }))
}
