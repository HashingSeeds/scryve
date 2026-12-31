import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import type { SyncRecord } from "./lib/sync"

const RESOURCE = "https://scryve.test/mcp"
const ISSUER = "https://clerk.scryve.test"

const saved = {
  resource: process.env.CLERK_MCP_RESOURCE_URL,
  issuer: process.env.CLERK_FRONTEND_API_URL,
}

beforeEach(() => {
  process.env.CLERK_MCP_RESOURCE_URL = RESOURCE
  process.env.CLERK_FRONTEND_API_URL = ISSUER
})

afterAll(() => {
  if (saved.resource === undefined) delete process.env.CLERK_MCP_RESOURCE_URL
  else process.env.CLERK_MCP_RESOURCE_URL = saved.resource
  if (saved.issuer === undefined) delete process.env.CLERK_FRONTEND_API_URL
  else process.env.CLERK_FRONTEND_API_URL = saved.issuer
})

type Actor = Awaited<ReturnType<ConvexTestHarness["withIdentity"]>>

async function rpc(actor: Actor, body: unknown, headers: Record<string, string> = {}) {
  return await actor.fetch("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

async function callTool(actor: Actor, name: string, args: Record<string, unknown> = {}) {
  const response = await rpc(actor, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  })
  expect(response.status).toBe(200)
  const payload = await response.json()
  return payload.result as { content: Array<{ type: string; text: string }>; isError?: boolean }
}

async function proUser(t: ConvexTestHarness, subject: string) {
  const actor = await signedIn(t, subject)
  await t.run(async (ctx) => {
    await ctx.db.insert("userEntitlements", {
      userId: actor.userId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
      updatedAt: Date.now(),
    })
  })
  return actor
}

type EntryRecord = Extract<SyncRecord, { type: "collectionEntry" }>

function collectionEntry(
  id: string,
  name: string,
  quantity: number,
  overrides: Partial<EntryRecord> = {},
): EntryRecord {
  return {
    type: "collectionEntry" as const,
    id,
    game: "mtg",
    cardId: `card-${id}`,
    printingId: `printing-${id}`,
    name,
    setCode: "lea",
    collectorNumber: "1",
    finish: "nonfoil",
    condition: "near_mint",
    language: "en",
    quantity,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe("deck MCP endpoint", () => {
  it("serves protected resource metadata that points at Clerk", async () => {
    const t = makeConvexTest()
    const response = await t.fetch("/.well-known/oauth-protected-resource/mcp")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ["header"],
      resource_name: "Scryve",
    })
    expect((await t.fetch("/.well-known/oauth-protected-resource")).status).toBe(200)
  })

  it("returns 503 and no metadata when the MCP env is missing", async () => {
    delete process.env.CLERK_MCP_RESOURCE_URL
    const t = makeConvexTest()
    expect((await t.fetch("/.well-known/oauth-protected-resource/mcp")).status).toBe(404)
    expect(
      (
        await t.fetch("/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(503)
  })

  it("challenges unauthenticated callers with the metadata URL", async () => {
    const t = makeConvexTest()
    const response = await t.fetch("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    })
    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${new URL(RESOURCE).origin}/.well-known/oauth-protected-resource/mcp"`,
    )
  })

  it("speaks MCP JSON-RPC and lists the deck tools", async () => {
    const t = makeConvexTest()
    const actor = await t.withIdentity({ subject: "user_mcp" })
    const init = await rpc(actor, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    })
    expect(init.status).toBe(200)
    expect((await init.json()).result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "scryve-decks" },
    })
    const list = await rpc(actor, { jsonrpc: "2.0", id: 2, method: "tools/list" })
    const tools = (await list.json()).result.tools.map((tool: { name: string }) => tool.name)
    expect(tools).toEqual(["list_decks", "get_deck", "search_cards", "owned_cards"])
    const badVersion = await rpc(
      actor,
      { jsonrpc: "2.0", id: 3, method: "ping" },
      { "mcp-protocol-version": "1999-01-01" },
    )
    expect(badVersion.status).toBe(400)
    const browser = await rpc(
      actor,
      { jsonrpc: "2.0", id: 4, method: "ping" },
      { origin: "https://evil.test" },
    )
    expect(browser.status).toBe(403)
    const badArgs = await rpc(actor, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "get_deck", arguments: {} },
    })
    expect((await badArgs.json()).error.code).toBe(-32602)
  })

  it("only exposes the caller's own synced decks", async () => {
    const t = makeConvexTest()
    const alice = await signedIn(t, "user_alice")
    const bob = await signedIn(t, "user_bob")
    const aliceDeck = await alice.mutation(api.decks.create, {
      name: "Alice's Deck",
      format: "commander",
    })
    const bobDeck = await bob.mutation(api.decks.create, {
      name: "Bob's Deck",
      format: "commander",
    })

    const listed = JSON.parse((await callTool(alice, "list_decks")).content[0].text)
    expect(listed.decks).toMatchObject([{ deckId: aliceDeck, name: "Alice's Deck" }])

    const own = await callTool(alice, "get_deck", { deckId: aliceDeck })
    expect(own.isError).toBeFalsy()
    expect(JSON.parse(own.content[0].text)).toMatchObject({
      deckId: aliceDeck,
      name: "Alice's Deck",
      cards: [],
    })

    const other = await callTool(alice, "get_deck", { deckId: bobDeck })
    expect(other.isError).toBe(true)
    expect(other.content[0].text).toBe("Deck not found")
  })

  it("reads owned quantities only for Pro users with synced collections", async () => {
    const t = makeConvexTest()
    const free = await signedIn(t, "user_free")
    await free.mutation(api.decks.create, { name: "Free Deck", format: "commander" })
    const freeOwned = await callTool(free, "owned_cards", { names: ["Lightning Bolt"] })
    expect(freeOwned.isError).toBe(true)
    expect(freeOwned.content[0].text).toBe("Pro is required to sync")

    const pro = await proUser(t, "user_pro")
    await pro.mutation(api.sync.push, {
      expectedOwnerId: "user_pro",
      records: [
        collectionEntry("a", "Lightning Bolt", 2),
        collectionEntry("b", "Lightning Bolt", 1),
        collectionEntry("c", "Counterspell", 4),
        collectionEntry("d", "Lightning Bolt", 9, { deletedAt: 5 }),
      ],
    })
    const result = await callTool(pro, "owned_cards", {
      names: ["lightning bolt", "Counterspell", "Unowned Card"],
    })
    expect(result.isError).toBeFalsy()
    expect(JSON.parse(result.content[0].text)).toEqual({
      owned: [
        { name: "Lightning Bolt", quantity: 3 },
        { name: "Counterspell", quantity: 4 },
      ],
      truncated: false,
    })
  })

  it("checks deck ownership on a Pro deck too", async () => {
    const t = makeConvexTest()
    const pro = await proUser(t, "user_pro")
    const victim = await signedIn(t, "user_victim")
    const victimDeck = await victim.mutation(api.decks.create, {
      name: "Private",
      format: "commander",
    })
    const response = await callTool(pro, "get_deck", { deckId: victimDeck })
    expect(response.isError).toBe(true)
    expect(response.content[0].text).toBe("Deck not found")
  })
})
