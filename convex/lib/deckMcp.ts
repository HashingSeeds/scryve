import { ConvexError } from "convex/values"

import { handleMcp, McpInvalidParams, mcpJson, mcpText, type McpTool } from "./mcp"
import type { CardPriceCondition, CardPriceFinish, PricePrintingSelector } from "./mtgCardPrices"

const MAX_DECK_NAME_LENGTH = 80
const MAX_DECK_FORMAT_LENGTH = 32
const MAX_DECK_NOTE_LENGTH = 1000
const MAX_CARD_EDITS = 300

const BOARD_VALUES = ["main", "sideboard", "commander"] as const
export type DeckBoard = (typeof BOARD_VALUES)[number]

const cardEditSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, maxLength: 200, description: "Exact card name" },
    quantity: {
      type: "integer",
      minimum: 1,
      maximum: 999,
      description: "For add, defaults to 1. For remove, omit to remove all copies.",
    },
    board: {
      type: "string",
      enum: BOARD_VALUES,
      description: "Defaults to main.",
    },
  },
  required: ["name"],
  additionalProperties: false,
} as const

export const DECK_MCP_TOOLS = [
  {
    name: "list_decks",
    description:
      "List the signed-in player's synced decks. Local-only and guest decks are not included.",
    annotations: { title: "List synced decks", readOnlyHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_deck",
    description:
      "Read one synced deck: its format, versions, and the cards in its latest version (or a chosen version).",
    annotations: { title: "Read a deck", readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string", minLength: 1, description: "Deck ID from list_decks" },
        versionId: { type: "string", minLength: 1, description: "Optional version ID" },
      },
      required: ["deckId"],
      additionalProperties: false,
    },
  },
  {
    name: "search_cards",
    description:
      "Search the card catalog by name or rules text for a game system. Defaults to Magic: The Gathering (mtg).",
    annotations: { title: "Search cards", readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 120 },
        game: {
          type: "string",
          minLength: 1,
          description: "Game system ID, e.g. mtg, pokemon, yugioh",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "owned_cards",
    description:
      "Sum how many copies of each named card the player owns across their synced collection. Requires Pro and collection sync; free players get no collection data.",
    annotations: { title: "Check owned cards", readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string", minLength: 1 },
          minItems: 1,
          maxItems: 100,
          description: "Exact card names to check",
        },
      },
      required: ["names"],
      additionalProperties: false,
    },
  },
  {
    name: "find_owned_upgrades",
    description:
      "Find cards the player owns that fit a Magic deck: not already in the deck, legal in the deck's format, within the deck's color identity, and matching optional mana value and type filters. Uses the synced collection and requires Pro. Ordered by mana value then name. Use price_cards to price potential buys.",
    annotations: { title: "Find owned upgrades", readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string", minLength: 1, description: "Deck ID from list_decks" },
        versionId: {
          type: "string",
          minLength: 1,
          description: "Optional version ID, defaults to the latest version",
        },
        minManaValue: { type: "number", minimum: 0, maximum: 30 },
        maxManaValue: { type: "number", minimum: 0, maximum: 30 },
        types: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 40 },
          maxItems: 5,
          description:
            "Card types that must each appear in the type line, for example Creature or Instant",
        },
        onlyDeckColors: {
          type: "boolean",
          description: "Defaults to true: keep only cards inside the deck's color identity",
        },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Defaults to 20" },
      },
      required: ["deckId"],
      additionalProperties: false,
    },
  },
  {
    name: "price_cards",
    description:
      "Look up TCGPlayer market prices in USD for up to 25 Magic cards using the same price pack as the Scryve app. Per card you can set finish (nonfoil default, foil, etched), condition (NM default, LP, MP, HP, DMG), and an exact printing by scryfallId or setCode plus collectorNumber. Without a printing it picks the cheapest printing for that finish. Use get_deck's card printingId as printing.scryfallId to price that exact printing.",
    annotations: { title: "Price cards", readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        cards: {
          type: "array",
          minItems: 1,
          maxItems: 25,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 200 },
              finish: { type: "string", enum: ["nonfoil", "foil", "etched"] },
              condition: { type: "string", enum: ["NM", "LP", "MP", "HP", "DMG"] },
              printing: {
                type: "object",
                properties: {
                  scryfallId: { type: "string", minLength: 1 },
                  setCode: { type: "string", minLength: 1, maxLength: 20 },
                  collectorNumber: { type: "string", minLength: 1, maxLength: 40 },
                },
                additionalProperties: false,
              },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
      },
      required: ["cards"],
      additionalProperties: false,
    },
  },
  {
    name: "create_deck",
    description:
      "Create a new synced deck for the player, optionally with initial cards. The deck and its cards appear in the player's Scryve app.",
    annotations: { title: "Create a deck", readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: MAX_DECK_NAME_LENGTH },
        format: {
          type: "string",
          minLength: 1,
          maxLength: MAX_DECK_FORMAT_LENGTH,
          description: 'Format ID for the game, for example "commander" or "modern"',
        },
        game: {
          type: "string",
          minLength: 1,
          maxLength: 40,
          description: "Game system ID, defaults to mtg",
        },
        note: { type: "string", maxLength: MAX_DECK_NOTE_LENGTH },
        cards: { type: "array", maxItems: MAX_CARD_EDITS, items: cardEditSchema },
      },
      required: ["name", "format"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_deck_cards",
    description:
      "Add and/or remove cards in one version of a synced deck. Cards match by name and board within the deck. Fails without writing if the deck changed since it was read, so read the deck again and retry. Changes appear in the player's Scryve app.",
    annotations: { title: "Edit deck cards", readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string", minLength: 1, description: "Deck ID from list_decks" },
        versionId: {
          type: "string",
          minLength: 1,
          description: "Optional version ID, defaults to the latest version",
        },
        add: { type: "array", maxItems: MAX_CARD_EDITS, items: cardEditSchema },
        remove: { type: "array", maxItems: MAX_CARD_EDITS, items: cardEditSchema },
      },
      required: ["deckId"],
      additionalProperties: false,
    },
  },
] as const satisfies readonly McpTool[]

export type DeckCardEdit = {
  name: string
  quantity?: number
  board?: DeckBoard
}

export type PriceCardRequest = {
  name: string
  condition: CardPriceCondition
  finish: CardPriceFinish
  printing?: PricePrintingSelector
}

export type DeckMcpCall =
  | { name: "list_decks" }
  | { name: "get_deck"; deckId: string; versionId?: string }
  | { name: "search_cards"; query: string; game?: string }
  | { name: "owned_cards"; names: string[] }
  | {
      name: "find_owned_upgrades"
      deckId: string
      versionId?: string
      minManaValue?: number
      maxManaValue?: number
      types?: string[]
      onlyDeckColors?: boolean
      limit: number
    }
  | { name: "price_cards"; cards: PriceCardRequest[] }
  | {
      name: "create_deck"
      deckName: string
      format: string
      game?: string
      note?: string
      cards: DeckCardEdit[]
    }
  | {
      name: "edit_deck_cards"
      deckId: string
      versionId?: string
      add: DeckCardEdit[]
      remove: DeckCardEdit[]
    }

/** why: kept in sync with `cardValidator` in convex/decks.ts so extra stored document fields never reach the sync mutation. */
export type DeckCardPayload = {
  game?: string
  identityNamespace?: string
  cardId?: string
  providerCardId?: string
  printingId?: string
  section?: string
  entryKind?: string
  originalReference?: string
  category?: string
  oracleId?: string
  scryfallId?: string
  name: string
  imageUrl?: string
  smallImageUrl?: string
  quantity: number
  board?: DeckBoard
  commanderColor?: "W" | "U" | "B" | "R" | "G"
}

export type ResolvedDeckCard = Pick<
  DeckCardPayload,
  | "name"
  | "oracleId"
  | "scryfallId"
  | "cardId"
  | "providerCardId"
  | "printingId"
  | "identityNamespace"
  | "category"
>

export function deckCardPayload(card: DeckCardPayload): DeckCardPayload {
  return {
    name: card.name,
    quantity: card.quantity,
    ...(card.game === undefined ? {} : { game: card.game }),
    ...(card.identityNamespace === undefined ? {} : { identityNamespace: card.identityNamespace }),
    ...(card.cardId === undefined ? {} : { cardId: card.cardId }),
    ...(card.providerCardId === undefined ? {} : { providerCardId: card.providerCardId }),
    ...(card.printingId === undefined ? {} : { printingId: card.printingId }),
    ...(card.section === undefined ? {} : { section: card.section }),
    ...(card.entryKind === undefined ? {} : { entryKind: card.entryKind }),
    ...(card.originalReference === undefined ? {} : { originalReference: card.originalReference }),
    ...(card.category === undefined ? {} : { category: card.category }),
    ...(card.oracleId === undefined ? {} : { oracleId: card.oracleId }),
    ...(card.scryfallId === undefined ? {} : { scryfallId: card.scryfallId }),
    ...(card.imageUrl === undefined ? {} : { imageUrl: card.imageUrl }),
    ...(card.smallImageUrl === undefined ? {} : { smallImageUrl: card.smallImageUrl }),
    ...(card.board === undefined ? {} : { board: card.board }),
    ...(card.commanderColor === undefined ? {} : { commanderColor: card.commanderColor }),
  }
}

export function cardBoard(card: Pick<DeckCardPayload, "board" | "section">): DeckBoard {
  const board = card.board ?? card.section
  return board === "sideboard" || board === "commander" ? board : "main"
}

export type ResolvedCardEdit = {
  template: ResolvedDeckCard
  quantity: number
  board: DeckBoard
}

export type RemoveCardEdit = {
  name: string
  quantity?: number
  board: DeckBoard
}

const nameKey = (name: string) => name.trim().toLowerCase()

/** why: returns an error instead of a partial edit so the model sees the whole request fail. */
export function applyDeckCardEdits(
  current: readonly DeckCardPayload[],
  edits: { add: readonly ResolvedCardEdit[]; remove: readonly RemoveCardEdit[] },
): { cards: DeckCardPayload[] } | { error: string } {
  const cards = current.map(deckCardPayload)
  for (const edit of edits.remove) {
    const key = nameKey(edit.name)
    const index = cards.findIndex(
      (card) => nameKey(card.name) === key && cardBoard(card) === edit.board,
    )
    if (index < 0) return { error: `Card not in deck: ${edit.name} (${edit.board})` }
    const card = cards[index]!
    const removeQuantity = edit.quantity ?? card.quantity
    if (removeQuantity > card.quantity)
      return {
        error: `Deck has only ${card.quantity} copies of ${card.name} in ${edit.board}`,
      }
    if (removeQuantity >= card.quantity) cards.splice(index, 1)
    else cards[index] = deckCardPayload({ ...card, quantity: card.quantity - removeQuantity })
  }
  for (const edit of edits.add) {
    const key = nameKey(edit.template.name)
    const index = cards.findIndex(
      (card) => nameKey(card.name) === key && cardBoard(card) === edit.board,
    )
    if (index >= 0) {
      const card = cards[index]!
      const quantity = card.quantity + edit.quantity
      if (quantity > 999)
        return { error: `A deck cannot hold more than 999 copies of ${card.name}` }
      cards[index] = deckCardPayload({ ...card, quantity })
    } else {
      cards.push(
        deckCardPayload({
          ...edit.template,
          quantity: edit.quantity,
          ...(edit.board === "main" ? {} : { board: edit.board }),
        }),
      )
    }
  }
  return { cards }
}

function requireString(args: Record<string, unknown>, field: string, maxLength: number) {
  const value = args[field]
  if (typeof value !== "string" || !value.trim() || value.length > maxLength)
    throw new McpInvalidParams(`${field} must be a non-empty string up to ${maxLength} characters`)
  return value.trim()
}

function optionalString(args: Record<string, unknown>, field: string, maxLength: number) {
  const value = args[field]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > maxLength)
    throw new McpInvalidParams(`${field} must be a string up to ${maxLength} characters`)
  return value
}

function optionalNumber(
  args: Record<string, unknown>,
  field: string,
  minimum: number,
  maximum: number,
) {
  const value = args[field]
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum)
    throw new McpInvalidParams(`${field} must be a number from ${minimum} to ${maximum}`)
  return value
}

function uniqueNames(value: unknown, field: string, maxCount: number) {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > maxCount ||
    value.some((item) => typeof item !== "string" || !item.trim() || item.length > 200)
  )
    throw new McpInvalidParams(
      `${field} must be 1-${maxCount} non-empty card names up to 200 characters`,
    )
  return [...new Set(value.map((item) => (item as string).trim()))]
}

function parseCardEdits(value: unknown, field: string): DeckCardEdit[] {
  if (!Array.isArray(value) || value.length > MAX_CARD_EDITS)
    throw new McpInvalidParams(`${field} must be an array of at most ${MAX_CARD_EDITS} cards`)
  return value.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      throw new McpInvalidParams(`${field} entries must be card objects`)
    const record = item as Record<string, unknown>
    const name = requireString(record, "name", 200)
    const quantity = record.quantity
    if (
      quantity !== undefined &&
      (typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 999)
    )
      throw new McpInvalidParams("quantity must be an integer from 1 to 999")
    const board = record.board
    if (board !== undefined && !BOARD_VALUES.includes(board as DeckBoard))
      throw new McpInvalidParams("board must be main, sideboard, or commander")
    return {
      name,
      ...(quantity === undefined ? {} : { quantity: quantity as number }),
      ...(board === undefined ? {} : { board: board as DeckBoard }),
    }
  })
}

const PRICE_CONDITIONS: readonly CardPriceCondition[] = ["NM", "LP", "MP", "HP", "DMG"]
const PRICE_FINISHES: readonly CardPriceFinish[] = ["nonfoil", "foil", "etched"]

function parsePriceCards(value: unknown): PriceCardRequest[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 25)
    throw new McpInvalidParams("cards must be an array of 1-25 cards")
  return value.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      throw new McpInvalidParams("cards entries must be card objects")
    const record = item as Record<string, unknown>
    const name = requireString(record, "name", 200)
    const finish = record.finish ?? "nonfoil"
    if (typeof finish !== "string" || !PRICE_FINISHES.includes(finish as CardPriceFinish))
      throw new McpInvalidParams("finish must be nonfoil, foil, or etched")
    const condition = record.condition ?? "NM"
    if (
      typeof condition !== "string" ||
      !PRICE_CONDITIONS.includes(condition as CardPriceCondition)
    )
      throw new McpInvalidParams("condition must be NM, LP, MP, HP, or DMG")
    let printing: PricePrintingSelector | undefined
    const rawPrinting = record.printing
    if (rawPrinting !== undefined) {
      if (typeof rawPrinting !== "object" || rawPrinting === null || Array.isArray(rawPrinting))
        throw new McpInvalidParams("printing must be an object")
      const selector = rawPrinting as Record<string, unknown>
      if (typeof selector.scryfallId === "string" && selector.scryfallId.trim()) {
        printing = { scryfallId: selector.scryfallId.trim() }
      } else if (
        typeof selector.setCode === "string" &&
        selector.setCode.trim() &&
        typeof selector.collectorNumber === "string" &&
        selector.collectorNumber.trim()
      ) {
        printing = {
          setCode: selector.setCode.trim(),
          collectorNumber: selector.collectorNumber.trim(),
        }
      } else {
        throw new McpInvalidParams("printing needs scryfallId or both setCode and collectorNumber")
      }
    }
    return {
      name,
      condition: condition as CardPriceCondition,
      finish: finish as CardPriceFinish,
      ...(printing === undefined ? {} : { printing }),
    }
  })
}

function parseCall(toolName: string, args: Record<string, unknown>): DeckMcpCall {
  switch (toolName) {
    case "list_decks":
      return { name: "list_decks" }
    case "get_deck": {
      const versionId =
        args.versionId === undefined ? undefined : requireString(args, "versionId", 64)
      return {
        name: "get_deck",
        deckId: requireString(args, "deckId", 64),
        ...(versionId ? { versionId } : {}),
      }
    }
    case "search_cards": {
      const game = args.game === undefined ? undefined : requireString(args, "game", 40)
      return {
        name: "search_cards",
        query: requireString(args, "query", 120),
        ...(game ? { game } : {}),
      }
    }
    case "owned_cards":
      return { name: "owned_cards", names: uniqueNames(args.names, "names", 100) }
    case "find_owned_upgrades": {
      const versionId =
        args.versionId === undefined ? undefined : requireString(args, "versionId", 64)
      const minManaValue = optionalNumber(args, "minManaValue", 0, 30)
      const maxManaValue = optionalNumber(args, "maxManaValue", 0, 30)
      if (minManaValue !== undefined && maxManaValue !== undefined && minManaValue > maxManaValue)
        throw new McpInvalidParams("minManaValue must not exceed maxManaValue")
      let types: string[] | undefined
      if (args.types !== undefined) {
        if (
          !Array.isArray(args.types) ||
          args.types.length === 0 ||
          args.types.length > 5 ||
          args.types.some((type) => typeof type !== "string" || !type.trim() || type.length > 40)
        )
          throw new McpInvalidParams("types must be 1-5 type words up to 40 characters")
        const seen = new Set<string>()
        types = []
        for (const type of args.types as string[]) {
          const trimmed = type.trim()
          const key = trimmed.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          types.push(trimmed)
        }
      }
      const onlyDeckColors = args.onlyDeckColors
      if (onlyDeckColors !== undefined && typeof onlyDeckColors !== "boolean")
        throw new McpInvalidParams("onlyDeckColors must be a boolean")
      const limit = args.limit ?? 20
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50)
        throw new McpInvalidParams("limit must be an integer from 1 to 50")
      return {
        name: "find_owned_upgrades",
        deckId: requireString(args, "deckId", 64),
        ...(versionId ? { versionId } : {}),
        ...(minManaValue === undefined ? {} : { minManaValue }),
        ...(maxManaValue === undefined ? {} : { maxManaValue }),
        ...(types === undefined ? {} : { types }),
        ...(onlyDeckColors === undefined ? {} : { onlyDeckColors }),
        limit,
      }
    }
    case "price_cards":
      return { name: "price_cards", cards: parsePriceCards(args.cards) }
    case "create_deck": {
      const note = optionalString(args, "note", MAX_DECK_NOTE_LENGTH)
      const game = args.game === undefined ? undefined : requireString(args, "game", 40)
      return {
        name: "create_deck",
        deckName: requireString(args, "name", MAX_DECK_NAME_LENGTH),
        format: requireString(args, "format", MAX_DECK_FORMAT_LENGTH).toLowerCase(),
        ...(game ? { game } : {}),
        ...(note === undefined ? {} : { note }),
        cards: args.cards === undefined ? [] : parseCardEdits(args.cards, "cards"),
      }
    }
    case "edit_deck_cards": {
      const versionId =
        args.versionId === undefined ? undefined : requireString(args, "versionId", 64)
      const add = args.add === undefined ? [] : parseCardEdits(args.add, "add")
      const remove = args.remove === undefined ? [] : parseCardEdits(args.remove, "remove")
      if (add.length === 0 && remove.length === 0)
        throw new McpInvalidParams("Provide at least one card in add or remove")
      return {
        name: "edit_deck_cards",
        deckId: requireString(args, "deckId", 64),
        ...(versionId ? { versionId } : {}),
        add,
        remove,
      }
    }
    default:
      throw new McpInvalidParams(`Unknown tool: ${toolName}`)
  }
}

function toolErrorMessage(error: unknown) {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: unknown } | null
    if (data && typeof data === "object" && typeof data.message === "string") return data.message
  }
  return "Tool failed."
}

export async function handleDeckMcp(
  request: Request,
  callTool: (call: DeckMcpCall) => Promise<unknown>,
): Promise<Response> {
  return await handleMcp(request, {
    serverInfo: { name: "scryve-decks", version: "0.2.0" },
    tools: DECK_MCP_TOOLS,
    callTool: async (name, args) => {
      const call = parseCall(name, args)
      try {
        return mcpJson(await callTool(call))
      } catch (error) {
        return mcpText(toolErrorMessage(error), true)
      }
    },
  })
}
