import { ConvexError } from "convex/values"

import { handleMcp, McpInvalidParams, mcpJson, mcpText, type McpTool } from "./mcp"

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
] as const satisfies readonly McpTool[]

export type DeckMcpCall =
  | { name: "list_decks" }
  | { name: "get_deck"; deckId: string; versionId?: string }
  | { name: "search_cards"; query: string; game?: string }
  | { name: "owned_cards"; names: string[] }

const MAX_OWNED_LOOKUP_NAMES = 100

function requireString(args: Record<string, unknown>, field: string, maxLength: number) {
  const value = args[field]
  if (typeof value !== "string" || !value.trim() || value.length > maxLength)
    throw new McpInvalidParams(`${field} must be a non-empty string up to ${maxLength} characters`)
  return value.trim()
}

function parseCall(name: string, args: Record<string, unknown>): DeckMcpCall {
  switch (name) {
    case "list_decks":
      return { name }
    case "get_deck": {
      const versionId =
        args.versionId === undefined ? undefined : requireString(args, "versionId", 64)
      return {
        name,
        deckId: requireString(args, "deckId", 64),
        ...(versionId ? { versionId } : {}),
      }
    }
    case "search_cards": {
      const game = args.game === undefined ? undefined : requireString(args, "game", 40)
      return {
        name,
        query: requireString(args, "query", 120),
        ...(game ? { game } : {}),
      }
    }
    case "owned_cards": {
      const names = args.names
      if (
        !Array.isArray(names) ||
        names.length < 1 ||
        names.length > MAX_OWNED_LOOKUP_NAMES ||
        names.some((item) => typeof item !== "string" || !item.trim() || item.length > 200)
      )
        throw new McpInvalidParams(
          `names must be 1-${MAX_OWNED_LOOKUP_NAMES} non-empty card names up to 200 characters`,
        )
      return { name, names: [...new Set(names.map((item) => (item as string).trim()))] }
    }
    default:
      throw new McpInvalidParams(`Unknown tool: ${name}`)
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
    serverInfo: { name: "scryve-decks", version: "0.1.0" },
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
