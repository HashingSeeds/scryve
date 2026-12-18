import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatNumber, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import {
  classifyPokemonCard,
  classifyYgoCard,
  fabHeroIntellect,
  onePieceLeaderLife,
  parseCardFacets,
  resolveOpeningRule,
  type AnalysisTone,
} from "./analysis"
import { isLand, magicPrimaryCardType, manaValue } from "./deckAnalysis"
import { cardSection, type DeckCard } from "./deckCards"
import {
  systemDefinition,
  type DeckAnalysisModel,
  type OpeningHandRule,
  type SampleHandRule,
} from "../../../convex/lib/systems"

type SampleHandDefinition = OpeningHandRule & SampleHandRule

function resolveSampleHandDefinition(
  game: string,
  format?: string,
): { model: DeckAnalysisModel; sampleHand: SampleHandDefinition } | undefined {
  const config = systemDefinition(game)?.deckAnalysis
  const resolved = resolveOpeningRule(game, format)
  if (!config || !resolved) return undefined
  return {
    model: resolved.model,
    sampleHand: { ...resolved.opening, ...config.sampleHand },
  }
}

export type SampleCard = {
  id: string
  name: string
  source: DeckCard
  cost?: string
  meta?: string
  tone: AnalysisTone
  flags: {
    land?: boolean
    basicPokemon?: boolean
    supporter?: boolean
    inkable?: boolean
    ygoKind?: "monster" | "spell" | "trap"
    pitch?: number
    block?: number
    counter?: number
  }
}

export type SampleHandState = {
  model?: DeckAnalysisModel
  handSize: number
  mulliganMode: SampleHandDefinition["mulligan"]
  maxMulligans?: number
  hand: SampleCard[]
  deck: SampleCard[]
  extraDraw?: SampleCard
  sidePile: SampleCard[]
  sidePileKind?: SampleHandDefinition["sidePile"]
  mulligans: number
  selectedIndices: number[]
  setupIssue?: "noBasic" | "missedBasic"
}

const MAX_POKEMON_AUTO_MULLIGANS = 20

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

type CardBuilder = (
  id: string,
  name: string,
  info: FocusedCardDetails,
) => Omit<SampleCard, "source">

const CARD_BUILDERS = {
  mtg: (id, name, info) => {
    const land = isLand(info)
    const primary = magicPrimaryCardType(info)
    const mv = land ? undefined : manaValue(info)
    const typeText = primary ? translate(`decks:analysis.type.${primary}`) : undefined
    const meta = joinParts([
      mv !== undefined && !info.manaCost ? formatNumber(mv) : undefined,
      typeText,
    ])
    const tone: AnalysisTone = land
      ? "green"
      : primary === "creature"
        ? "accent"
        : primary === "sorcery"
          ? "purple"
          : primary === "artifact"
            ? "amber"
            : primary === "enchantment"
              ? "rose"
              : "blue"
    return {
      id,
      name,
      cost: info.manaCost || undefined,
      meta: meta || undefined,
      tone,
      flags: { land },
    }
  },
  pokemon: (id, name, info) => {
    const parsed = classifyPokemonCard(info, parseCardFacets(info.facets))
    const tone: AnalysisTone =
      parsed.category === "pokemon" ? "accent" : parsed.category === "trainer" ? "blue" : "amber"
    return {
      id,
      name,
      meta: info.typeLine,
      tone,
      flags: {
        basicPokemon: parsed.category === "pokemon" && parsed.stage === "basic",
        supporter: parsed.category === "trainer" && parsed.subtype === "supporter",
      },
    }
  },
  ygo: (id, name, info) => {
    const parsed = classifyYgoCard(info, parseCardFacets(info.facets))
    const tone: AnalysisTone =
      parsed.kind === "spell"
        ? "green"
        : parsed.kind === "trap"
          ? "rose"
          : parsed.isTuner
            ? "blue"
            : "amber"
    return { id, name, meta: info.typeLine, tone, flags: { ygoKind: parsed.kind } }
  },
  lorcana: (id, name, info) => {
    const facets = parseCardFacets(info.facets)
    const rawInkwell = facets.get("inkwell")
    const inkable = rawInkwell === "true" ? true : rawInkwell === "false" ? false : undefined
    const cost = facets.get("cost")
    const formattedCost =
      cost !== undefined && Number.isFinite(Number(cost)) ? formatNumber(Number(cost)) : undefined
    const meta = joinParts([
      inkable === true
        ? translate("decks:analysis.lorcana.inkable")
        : inkable === false
          ? translate("decks:analysis.lorcana.uninkable")
          : undefined,
    ])
    return {
      id,
      name,
      cost: formattedCost,
      meta: meta || info.typeLine,
      tone: inkable === true ? "green" : inkable === false ? "accent" : "neutral",
      flags: inkable === undefined ? {} : { inkable },
    }
  },
  fab: (id, name, info) => {
    const facets = parseCardFacets(info.facets)
    const pitch = Number(facets.get("pitch"))
    const defense = Number(facets.get("defense"))
    const validPitch = Number.isFinite(pitch) ? pitch : undefined
    const validDef = Number.isFinite(defense) ? defense : undefined
    const tone: AnalysisTone =
      validPitch === 3 ? "blue" : validPitch === 2 ? "amber" : validPitch === 1 ? "red" : "neutral"
    const pitchLabel =
      validPitch !== undefined
        ? translate("decks:analysis.hand.pitchTotal", { value: validPitch })
        : undefined
    const blockLabel =
      validDef !== undefined
        ? translate("decks:analysis.hand.blockTotal", { value: validDef })
        : undefined
    return {
      id,
      name,
      meta: joinParts([pitchLabel, blockLabel]),
      tone,
      flags: { pitch: validPitch, block: validDef },
    }
  },
  onepiece: (id, name, info) => {
    const facets = parseCardFacets(info.facets)
    const counter = Number(facets.get("counter"))
    const validCounter = Number.isFinite(counter) ? counter : 0
    const cost = facets.get("cost")
    const formattedCost =
      cost !== undefined && Number.isFinite(Number(cost)) ? formatNumber(Number(cost)) : undefined
    return {
      id,
      name,
      cost: formattedCost,
      meta: joinParts([
        validCounter > 0
          ? translate("decks:analysis.onepiece.counterPlus", { value: validCounter })
          : translate("decks:analysis.onepiece.noCounter"),
      ]),
      tone: validCounter >= 2000 ? "green" : validCounter >= 1000 ? "blue" : "accent",
      flags: { counter: validCounter },
    }
  },
} satisfies Record<DeckAnalysisModel, CardBuilder>

function buildMainPool(
  model: DeckAnalysisModel,
  cards: readonly DeckCard[],
  details: (card: DeckCard) => FocusedCardDetails | undefined,
): SampleCard[] {
  const builder = CARD_BUILDERS[model]
  const pool: SampleCard[] = []
  cards.forEach((card, rowIndex) => {
    if (cardSection(card) !== "main" || card.quantity <= 0) return
    const info = details(card)
    for (let copy = 0; copy < card.quantity; copy++) {
      const id = `${rowIndex}:${card.name}:${copy}`
      pool.push(
        info
          ? { ...builder(id, card.name, info), source: card }
          : { id, name: card.name, source: card, tone: "neutral", flags: {} },
      )
    }
  })
  return pool
}

export function canMulliganSampleHand(state: SampleHandState): boolean {
  if (state.mulliganMode !== "full" && state.mulliganMode !== "selective") return false
  if (state.maxMulligans !== undefined && state.mulligans >= state.maxMulligans) return false
  return true
}

export function dealSampleHand({
  game,
  format,
  cards,
  details,
  mulligans = 0,
  rng = Math.random,
}: {
  game: string
  format?: string
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
  mulligans?: number
  rng?: () => number
}): SampleHandState {
  const resolved = resolveSampleHandDefinition(game, format)
  if (!resolved) {
    return {
      handSize: 7,
      mulliganMode: "none",
      hand: [],
      deck: [],
      sidePile: [],
      mulligans: 0,
      selectedIndices: [],
    }
  }
  const { model, sampleHand } = resolved
  const handSize = model === "fab" ? fabHeroIntellect(cards, details) : sampleHand.handSize
  const pool = buildMainPool(model, cards, details)

  if (pool.length === 0) {
    return {
      model,
      handSize,
      mulliganMode: sampleHand.mulligan,
      maxMulligans: sampleHand.maxMulligans,
      hand: [],
      deck: [],
      sidePile: [],
      sidePileKind: sampleHand.sidePile,
      mulligans: 0,
      selectedIndices: [],
    }
  }

  let deck = shuffle(pool, rng)
  let hand = deck.splice(0, Math.min(handSize, deck.length))
  let actualMulligans =
    sampleHand.maxMulligans !== undefined ? Math.min(mulligans, sampleHand.maxMulligans) : mulligans
  let setupIssue: SampleHandState["setupIssue"]

  if (sampleHand.mulligan === "pokemonBasic") {
    const hasAnyBasic = pool.some((card) => card.flags.basicPokemon)
    let forced = 0
    while (
      hasAnyBasic &&
      !hand.some((card) => card.flags.basicPokemon) &&
      forced < MAX_POKEMON_AUTO_MULLIGANS
    ) {
      forced++
      deck = shuffle(pool, rng)
      hand = deck.splice(0, Math.min(handSize, deck.length))
    }
    actualMulligans = forced
    if (!hand.some((card) => card.flags.basicPokemon)) {
      setupIssue = hasAnyBasic ? "missedBasic" : "noBasic"
    }
  }

  const extraDraw = sampleHand.extraDraw ? deck.shift() : undefined
  const sidePileCount = setupIssue
    ? 0
    : sampleHand.sidePile === "prizes"
      ? 6
      : sampleHand.sidePile === "life"
        ? onePieceLeaderLife(cards, details)
        : 0
  const sidePile = sidePileCount > 0 ? deck.splice(0, Math.min(sidePileCount, deck.length)) : []

  return {
    model,
    handSize,
    mulliganMode: sampleHand.mulligan,
    maxMulligans: sampleHand.maxMulligans,
    hand,
    deck,
    extraDraw,
    sidePile,
    sidePileKind: sampleHand.sidePile,
    mulligans: actualMulligans,
    selectedIndices: [],
    ...(setupIssue ? { setupIssue } : {}),
  }
}

export function mulliganSampleHand({
  state,
  game,
  format,
  cards,
  details,
  rng = Math.random,
}: {
  state: SampleHandState
  game: string
  format?: string
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
  rng?: () => number
}): SampleHandState {
  if (state.mulliganMode !== "full" || !canMulliganSampleHand(state)) return state
  return dealSampleHand({
    game,
    format,
    cards,
    details,
    mulligans: state.mulligans + 1,
    rng,
  })
}

export function drawSampleCard(state: SampleHandState): SampleHandState {
  if (state.extraDraw) {
    return { ...state, hand: [...state.hand, state.extraDraw], extraDraw: undefined }
  }
  if (state.deck.length === 0) return state
  const [next, ...rest] = state.deck
  return { ...state, hand: [...state.hand, next], deck: rest }
}

export function toggleSampleSelection(state: SampleHandState, index: number): SampleHandState {
  if (
    state.mulliganMode !== "selective" ||
    !canMulliganSampleHand(state) ||
    index < 0 ||
    index >= state.hand.length
  ) {
    return state
  }
  const selected = new Set(state.selectedIndices)
  if (selected.has(index)) selected.delete(index)
  else selected.add(index)
  return { ...state, selectedIndices: [...selected].sort((a, b) => a - b) }
}

export function redrawSelectedCards(
  state: SampleHandState,
  rng: () => number = Math.random,
): SampleHandState {
  if (
    state.mulliganMode !== "selective" ||
    !canMulliganSampleHand(state) ||
    state.selectedIndices.length === 0 ||
    state.deck.length === 0
  ) {
    return state
  }
  const chosen = new Set(state.selectedIndices)
  const kept: SampleCard[] = []
  const returned: SampleCard[] = []
  state.hand.forEach((card, index) => {
    if (chosen.has(index)) returned.push(card)
    else kept.push(card)
  })
  const combined = [...state.deck, ...returned]
  const drawn = combined.slice(0, returned.length)
  const reshuffled = shuffle(combined.slice(returned.length), rng)
  return {
    ...state,
    hand: [...kept, ...drawn],
    deck: reshuffled,
    mulligans: state.mulligans + 1,
    selectedIndices: [],
  }
}

const HAND_SUMMARIES = {
  mtg: ({ hand, mulligans, handSize }) => {
    const lands = hand.filter((card) => card.flags.land).length
    const spells = hand.length - lands
    return {
      left: joinParts([
        translate("decks:analysis.hand.landsCount", { count: lands }),
        translate("decks:analysis.hand.spellsCount", { count: spells }),
      ]),
      right:
        mulligans > 0
          ? translate("decks:analysis.hand.mulliganNumber", { count: mulligans })
          : translate("decks:analysis.hand.openingCount", { count: handSize }),
    }
  },
  pokemon: ({ hand, mulligans }) => {
    const basics = hand.filter((card) => card.flags.basicPokemon).length
    const supporters = hand.filter((card) => card.flags.supporter).length
    return {
      left: joinParts([
        translate("decks:analysis.hand.basicsCount", { count: basics }),
        translate("decks:analysis.hand.supportersCount", { count: supporters }),
      ]),
      right:
        mulligans > 0
          ? translate("decks:analysis.hand.forcedMulligans", { count: mulligans })
          : translate("decks:analysis.hand.noMulligans"),
    }
  },
  ygo: ({ hand, deck }) => {
    const monsters = hand.filter((card) => card.flags.ygoKind === "monster").length
    const spells = hand.filter((card) => card.flags.ygoKind === "spell").length
    const traps = hand.filter((card) => card.flags.ygoKind === "trap").length
    return {
      left: joinParts([
        translate("decks:analysis.hand.monstersCount", { count: monsters }),
        translate("decks:analysis.hand.spellsShort", { count: spells }),
        translate("decks:analysis.hand.trapsCount", { count: traps }),
      ]),
      right: translate("decks:analysis.hand.deckLeft", { count: deck.length }),
    }
  },
  lorcana: (state) => {
    const { hand, selectedIndices } = state
    const inkable = hand.filter((card) => card.flags.inkable === true).length
    const uninkable = hand.filter((card) => card.flags.inkable === false).length
    const known = inkable + uninkable
    return {
      left:
        known > 0
          ? joinParts([
              translate("decks:analysis.hand.inkableCount", { count: inkable }),
              translate("decks:analysis.hand.uninkableCount", { count: uninkable }),
            ])
          : translate("decks:cardCount", { count: hand.length }),
      right: !canMulliganSampleHand(state)
        ? translate("decks:analysis.hand.mulliganUsed")
        : selectedIndices.length > 0
          ? translate("decks:analysis.hand.selectedCount", { count: selectedIndices.length })
          : translate("decks:analysis.hand.tapToMulligan"),
    }
  },
  fab: ({ hand, handSize }) => {
    const pitch = hand.reduce((sum, card) => sum + (card.flags.pitch ?? 0), 0)
    const block = hand.reduce((sum, card) => sum + (card.flags.block ?? 0), 0)
    return {
      left: joinParts([
        translate("decks:analysis.hand.pitchTotal", { value: pitch }),
        translate("decks:analysis.hand.blockTotal", { value: block }),
      ]),
      right: translate("decks:analysis.hand.openingCount", { count: handSize }),
    }
  },
  onepiece: ({ hand, mulligans, handSize }) => {
    const counter = hand.reduce((sum, card) => sum + (card.flags.counter ?? 0), 0)
    const bricks = hand.filter((card) => (card.flags.counter ?? 0) === 0).length
    return {
      left: joinParts([
        translate("decks:analysis.hand.counterTotal", { value: counter }),
        translate("decks:analysis.hand.noCounterCount", { count: bricks }),
      ]),
      right:
        mulligans > 0
          ? translate("decks:analysis.hand.mulliganNumber", { count: mulligans })
          : translate("decks:analysis.hand.openingCount", { count: handSize }),
    }
  },
} satisfies Record<DeckAnalysisModel, (state: SampleHandState) => { left: string; right: string }>

export function refreshSampleHandDetails({
  state,
  cards,
  details,
}: {
  state: SampleHandState
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): SampleHandState {
  if (!state.model) return state
  const byId = new Map(buildMainPool(state.model, cards, details).map((card) => [card.id, card]))
  const update = (card: SampleCard) => byId.get(card.id) ?? card
  const hand = state.hand.map(update)
  let deck = state.deck.map(update)
  let sidePile = state.sidePile.map(update)
  const extraDraw = state.extraDraw ? update(state.extraDraw) : undefined
  let setupIssue = state.setupIssue
  if (state.mulliganMode === "pokemonBasic") {
    const hasBasicInHand = hand.some((card) => card.flags.basicPokemon)
    const hasAnyBasic =
      hasBasicInHand ||
      deck.some((card) => card.flags.basicPokemon) ||
      sidePile.some((card) => card.flags.basicPokemon)
    if (hasBasicInHand) {
      if (state.sidePileKind === "prizes" && sidePile.length === 0 && deck.length > 0) {
        const nextDeck = [...deck]
        sidePile = nextDeck.splice(0, Math.min(6, nextDeck.length))
        deck = nextDeck
      }
      setupIssue = undefined
    } else {
      setupIssue = hasAnyBasic ? "missedBasic" : "noBasic"
    }
  }
  return { ...state, hand, deck, sidePile, extraDraw, setupIssue }
}

export function summarizeSampleHand(state: SampleHandState): { left: string; right: string } {
  if (!state.model) {
    return {
      left: translate("decks:cardCount", { count: state.hand.length }),
      right: translate("decks:analysis.hand.deckLeft", { count: state.deck.length }),
    }
  }
  return HAND_SUMMARIES[state.model](state)
}
