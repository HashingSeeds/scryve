import { makeConvexTest } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import {
  extractHttpValidator,
  extractMagicRulesUrl,
  isAllowedRulesSourceUrl,
  REMOTE_RULES_TARGETS,
} from "./lib/rulesSources"

const MTG_PAGE_V1 = `
  <a href="https://media.wizards.com/2026/downloads/MagicCompRules 20260925.txt">Older</a>
  <a href="https://media.wizards.com/2026/downloads/MagicCompRules 20261106.txt">TXT</a>
`
const MTG_URL_V1 = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt"
const MTG_PAGE_V2 = `{"href":"https:\\u002F\\u002Fmedia.wizards.com\\u002F2026\\u002Fdownloads\\u002FMagicCompRules 20261218.txt"}`
const MTG_URL_V2 = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt"

describe("rulesSources helpers", () => {
  it("extracts the newest Magic CR URL and encodes spaces", () => {
    expect(extractMagicRulesUrl(MTG_PAGE_V1)).toEqual({
      url: MTG_URL_V1,
      version: "20261106",
    })
    expect(extractMagicRulesUrl(MTG_PAGE_V2)).toEqual({
      url: MTG_URL_V2,
      version: "20261218",
    })
    expect(extractMagicRulesUrl("<html>no links</html>")).toBeUndefined()
  })

  it("enforces host and path allowlists per game", () => {
    expect(isAllowedRulesSourceUrl("mtg", MTG_URL_V1)).toBe(true)
    expect(
      isAllowedRulesSourceUrl("mtg", "http://media.wizards.com/2026/MagicCompRules%2020261106.txt"),
    ).toBe(false)
    expect(
      isAllowedRulesSourceUrl(
        "mtg",
        "https://media.wizards.com/2026/MagicCompRules%2020261106.pdf",
      ),
    ).toBe(false)
    expect(
      isAllowedRulesSourceUrl("mtg", "https://evil.example/MagicCompRules%2020261106.txt"),
    ).toBe(false)
    expect(isAllowedRulesSourceUrl("fab", REMOTE_RULES_TARGETS.fab.url)).toBe(true)
    expect(isAllowedRulesSourceUrl("fab", "https://rules.fabtcg.com/other.txt")).toBe(false)
    expect(isAllowedRulesSourceUrl("onepiece", REMOTE_RULES_TARGETS.onepiece.url)).toBe(true)
    expect(isAllowedRulesSourceUrl("onepiece", "https://en.onepiece-cardgame.com/other.pdf")).toBe(
      false,
    )
  })

  it("reads ETag before Last-Modified", () => {
    expect(
      extractHttpValidator(new Headers({ "ETag": '"abc"', "Last-Modified": "Mon, 01 Jan 2026" })),
    ).toBe('"abc"')
    expect(extractHttpValidator(new Headers({ "Last-Modified": "Mon, 01 Jan 2026" }))).toBe(
      "Mon, 01 Jan 2026",
    )
    expect(extractHttpValidator(new Headers())).toBeUndefined()
  })
})

describe("convex/rulesSources", () => {
  const originalFetch = globalThis.fetch
  const originalSyncEnv = process.env.CARD_CATALOG_SYNC

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (originalSyncEnv === undefined) delete process.env.CARD_CATALOG_SYNC
    else process.env.CARD_CATALOG_SYNC = originalSyncEnv
  })

  it("discovers MTG, FaB, One Piece, and Gundam rules, short-circuits unchanged checks, and updates on change", async () => {
    const t = makeConvexTest()
    let mtgPageEtag = '"page-v1"'
    let mtgPageHtml = MTG_PAGE_V1
    let fabEtag = '"fab-v1"'
    let onepieceModified = "Fri, 28 Aug 2026 02:30:16 GMT"
    const gundamEtag = '"gundam-v1"'

    const calls: Array<{ method: string; url: string }> = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      calls.push({ method, url })
      if (url === REMOTE_RULES_TARGETS.mtg.pageUrl) {
        return new Response(method === "HEAD" ? null : mtgPageHtml, {
          status: 200,
          headers: { ETag: mtgPageEtag },
        })
      }
      if (url === MTG_URL_V1 || url === MTG_URL_V2) {
        return new Response(null, { status: 200 })
      }
      if (url === REMOTE_RULES_TARGETS.fab.url) {
        return new Response(null, { status: 200, headers: { ETag: fabEtag } })
      }
      if (url === REMOTE_RULES_TARGETS.onepiece.url) {
        return new Response(null, { status: 200, headers: { "Last-Modified": onepieceModified } })
      }
      if (url === REMOTE_RULES_TARGETS.gundam.url) {
        return new Response(null, { status: 200, headers: { ETag: gundamEtag } })
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    const first = await t.action(internal.rulesSources.checkAll, {})
    expect(first).toEqual([
      { game: "mtg", status: "updated", version: "20261106" },
      { game: "fab", status: "updated", version: '"fab-v1"' },
      { game: "onepiece", status: "updated", version: "Fri, 28 Aug 2026 02:30:16 GMT" },
      { game: "gundam", status: "updated", version: '"gundam-v1"' },
    ])

    const latestAfterFirst = await t.query(api.rulesSources.latest, {})
    expect(latestAfterFirst).toEqual(
      expect.arrayContaining([
        { game: "mtg", url: MTG_URL_V1, version: "20261106" },
        { game: "fab", url: REMOTE_RULES_TARGETS.fab.url, version: '"fab-v1"' },
        {
          game: "onepiece",
          url: REMOTE_RULES_TARGETS.onepiece.url,
          version: "Fri, 28 Aug 2026 02:30:16 GMT",
        },
        {
          game: "gundam",
          url: REMOTE_RULES_TARGETS.gundam.url,
          version: '"gundam-v1"',
        },
      ]),
    )

    const updatedAtBefore = await t.run(async (ctx) =>
      (await ctx.db.query("rulesSources").collect()).map((row) => [row.game, row.updatedAt]),
    )

    calls.length = 0
    const second = await t.action(internal.rulesSources.checkAll, {})
    expect(second).toEqual([
      { game: "mtg", status: "unchanged" },
      { game: "fab", status: "unchanged" },
      { game: "onepiece", status: "unchanged" },
      { game: "gundam", status: "unchanged" },
    ])
    expect(calls.filter((call) => call.method !== "HEAD")).toEqual([])
    const updatedAtAfter = await t.run(async (ctx) =>
      (await ctx.db.query("rulesSources").collect()).map((row) => [row.game, row.updatedAt]),
    )
    expect(updatedAtAfter).toEqual(updatedAtBefore)

    mtgPageEtag = '"page-v2"'
    mtgPageHtml = MTG_PAGE_V2
    fabEtag = '"fab-v2"'
    onepieceModified = "Fri, 28 Aug 2026 02:30:16 GMT"
    calls.length = 0
    const third = await t.action(internal.rulesSources.checkAll, {})
    expect(third).toEqual([
      { game: "mtg", status: "updated", version: "20261218" },
      { game: "fab", status: "updated", version: '"fab-v2"' },
      { game: "onepiece", status: "unchanged" },
      { game: "gundam", status: "unchanged" },
    ])
    await expect(t.query(api.rulesSources.latest, {})).resolves.toEqual(
      expect.arrayContaining([
        { game: "mtg", url: MTG_URL_V2, version: "20261218" },
        { game: "fab", url: REMOTE_RULES_TARGETS.fab.url, version: '"fab-v2"' },
      ]),
    )
  })

  it("rejects disallowed URLs and isolates per-publisher failures", async () => {
    const t = makeConvexTest()
    await expect(
      t.mutation(internal.rulesSources.recordSource, {
        game: "mtg",
        url: "https://evil.example/MagicCompRules%2020261106.txt",
        version: "20261106",
      }),
    ).rejects.toThrow("Disallowed rules source URL")

    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === REMOTE_RULES_TARGETS.mtg.pageUrl) {
        return new Response(init?.method === "HEAD" ? null : MTG_PAGE_V1, {
          status: 200,
          headers: { ETag: '"p1"' },
        })
      }
      if (url === MTG_URL_V1) {
        return new Response(null, { status: 404 })
      }
      if (url === REMOTE_RULES_TARGETS.fab.url) {
        throw new Error("timeout")
      }
      if (url === REMOTE_RULES_TARGETS.onepiece.url) {
        return new Response(null, {
          status: 200,
          headers: { "Last-Modified": "Mon, 02 Nov 2026 00:00:00 GMT" },
        })
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    const results = await t.action(internal.rulesSources.checkAll, {})
    expect(results).toEqual([
      { game: "mtg", status: "error", code: 404 },
      { game: "fab", status: "error", message: "timeout" },
      { game: "onepiece", status: "updated", version: "Mon, 02 Nov 2026 00:00:00 GMT" },
      { game: "gundam", status: "error", code: 404 },
    ])
    await expect(t.query(api.rulesSources.latest, {})).resolves.toEqual([
      {
        game: "onepiece",
        url: REMOTE_RULES_TARGETS.onepiece.url,
        version: "Mon, 02 Nov 2026 00:00:00 GMT",
      },
    ])
  })

  it("skips scheduled checks on previews with CARD_CATALOG_SYNC=off", async () => {
    const t = makeConvexTest()
    process.env.CARD_CATALOG_SYNC = "off"
    const fetchMock = jest.fn()
    globalThis.fetch = fetchMock as typeof fetch
    await expect(t.action(internal.rulesSources.checkScheduled, {})).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects redirects that leave the allowed publisher host", async () => {
    const t = makeConvexTest()
    const seen: string[] = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      seen.push(url)
      if (url === REMOTE_RULES_TARGETS.mtg.pageUrl) {
        return new Response(init?.method === "HEAD" ? null : MTG_PAGE_V1, {
          status: 200,
          headers: { ETag: '"p-redir"' },
        })
      }
      if (url === MTG_URL_V1) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/MagicCompRules%2020261106.txt" },
        })
      }
      if (
        url === REMOTE_RULES_TARGETS.fab.url ||
        url === REMOTE_RULES_TARGETS.onepiece.url ||
        url === REMOTE_RULES_TARGETS.gundam.url
      ) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/rules.txt" },
        })
      }
      return new Response(null, { status: 200 })
    }) as typeof fetch

    const results = await t.action(internal.rulesSources.checkAll, {})
    expect(results).toEqual([
      { game: "mtg", status: "error", code: 403 },
      { game: "fab", status: "error", code: 403 },
      { game: "onepiece", status: "error", code: 403 },
      { game: "gundam", status: "error", code: 403 },
    ])
    expect(seen.some((url) => url.includes("evil.example"))).toBe(false)
    await expect(t.query(api.rulesSources.latest, {})).resolves.toEqual([])
  })
})
