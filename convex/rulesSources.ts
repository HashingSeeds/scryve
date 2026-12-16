import { ConvexError, v } from "convex/values"

import { internal } from "./_generated/api"
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type ActionCtx,
} from "./_generated/server"
import {
  extractHttpValidator,
  extractMagicRulesUrl,
  isAllowedRulesSourceUrl,
  isRemoteRulesGame,
  REMOTE_RULES_GAMES,
  REMOTE_RULES_TARGETS,
  type RemoteRulesGame,
  type RulesSourcePointer,
} from "./lib/rulesSources"

const FETCH_TIMEOUT_MS = 15_000
const USER_AGENT = "ScryveRulesCheck/1.0 (https://scryve.sow.care)"

const gameValidator = v.union(
  v.literal("mtg"),
  v.literal("fab"),
  v.literal("onepiece"),
  v.literal("gundam"),
)

export const latest = query({
  args: {},
  handler: async (ctx): Promise<RulesSourcePointer[]> => {
    const rows = await ctx.db.query("rulesSources").take(REMOTE_RULES_GAMES.length + 5)
    return rows.flatMap((row): RulesSourcePointer[] =>
      isRemoteRulesGame(row.game) && isAllowedRulesSourceUrl(row.game, row.url)
        ? [{ game: row.game, url: row.url, version: row.version }]
        : [],
    )
  },
})

type GameCheckState = { url?: string; version?: string; pageEtag?: string }
type CheckState = Partial<Record<RemoteRulesGame, GameCheckState>>
type CheckResult =
  | { game: RemoteRulesGame; status: "updated"; version: string }
  | { game: RemoteRulesGame; status: "unchanged"; version?: string }
  | { game: RemoteRulesGame; status: "unparsed" | "missing_validator" }
  | { game: RemoteRulesGame; status: "error"; code?: number; message?: string }

export const getCheckState = internalQuery({
  args: {},
  handler: async (ctx): Promise<CheckState> => {
    const [sources, checks] = await Promise.all([
      ctx.db.query("rulesSources").take(REMOTE_RULES_GAMES.length + 5),
      ctx.db.query("rulesSourceChecks").take(REMOTE_RULES_GAMES.length + 5),
    ])
    const byGame: CheckState = {}
    for (const source of sources) {
      if (!isRemoteRulesGame(source.game)) continue
      byGame[source.game] = { ...byGame[source.game], url: source.url, version: source.version }
    }
    for (const check of checks) {
      if (!isRemoteRulesGame(check.game)) continue
      byGame[check.game] = { ...byGame[check.game], pageEtag: check.pageEtag }
    }
    return byGame
  },
})

export const recordSource = internalMutation({
  args: {
    game: gameValidator,
    url: v.string(),
    version: v.string(),
  },
  handler: async (ctx, args) => {
    if (!isAllowedRulesSourceUrl(args.game, args.url)) {
      throw new ConvexError({ code: "invalid_rules_url", message: "Disallowed rules source URL" })
    }
    const existing = await ctx.db
      .query("rulesSources")
      .withIndex("by_game", (q) => q.eq("game", args.game))
      .unique()
    if (existing && existing.url === args.url && existing.version === args.version) {
      return { changed: false }
    }
    const value = {
      game: args.game,
      url: args.url,
      version: args.version,
      updatedAt: Date.now(),
    }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("rulesSources", value)
    return { changed: true }
  },
})

export const recordPageCheck = internalMutation({
  args: {
    game: gameValidator,
    pageEtag: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("rulesSourceChecks")
      .withIndex("by_game", (q) => q.eq("game", args.game))
      .unique()
    const value = {
      game: args.game,
      ...(args.pageEtag ? { pageEtag: args.pageEtag } : {}),
      checkedAt: Date.now(),
    }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("rulesSourceChecks", value)
    return null
  },
})

type Fetcher = typeof fetch

const MAX_REDIRECTS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function requestInit(method: "HEAD" | "GET"): RequestInit {
  return {
    method,
    redirect: "manual",
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }
}

function isAllowedDiscoveryPageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const allowed = new URL(REMOTE_RULES_TARGETS.mtg.pageUrl)
    return (
      parsed.protocol === "https:" &&
      parsed.port === "" &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname.toLowerCase() === allowed.hostname.toLowerCase()
    )
  } catch {
    return false
  }
}

async function fetchAllowed(
  url: string,
  method: "HEAD" | "GET",
  isAllowed: (candidate: string) => boolean,
  fetcher: Fetcher,
): Promise<Response> {
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowed(current)) return new Response(null, { status: 403 })
    const response = await fetcher(current, requestInit(method))
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = response.headers.get("location")
    if (!location) return response
    try {
      current = new URL(location, current).href
    } catch {
      return new Response(null, { status: 403 })
    }
  }
  return new Response(null, { status: 508 })
}

async function checkMagicRules(
  ctx: ActionCtx,
  previous: { url?: string; version?: string; pageEtag?: string } | undefined,
  fetcher: Fetcher,
) {
  const { pageUrl } = REMOTE_RULES_TARGETS.mtg
  const head = await fetchAllowed(pageUrl, "HEAD", isAllowedDiscoveryPageUrl, fetcher)
  const headEtag = head.ok ? extractHttpValidator(head.headers) : undefined
  if (headEtag && previous?.url && previous.pageEtag === headEtag) {
    return { game: "mtg" as const, status: "unchanged" as const }
  }
  const page = await fetchAllowed(pageUrl, "GET", isAllowedDiscoveryPageUrl, fetcher)
  if (!page.ok) {
    return { game: "mtg" as const, status: "error" as const, code: page.status }
  }
  const pageEtag = extractHttpValidator(page.headers) ?? headEtag
  const discovered = extractMagicRulesUrl(await page.text())
  if (!discovered) {
    return { game: "mtg" as const, status: "unparsed" as const }
  }
  if (discovered.url !== previous?.url || discovered.version !== previous?.version) {
    const verify = await fetchAllowed(
      discovered.url,
      "HEAD",
      (candidate) => isAllowedRulesSourceUrl("mtg", candidate),
      fetcher,
    )
    if (!verify.ok) {
      return { game: "mtg" as const, status: "error" as const, code: verify.status }
    }
    await ctx.runMutation(internal.rulesSources.recordSource, {
      game: "mtg",
      url: discovered.url,
      version: discovered.version,
    })
  }
  if (pageEtag !== previous?.pageEtag) {
    await ctx.runMutation(internal.rulesSources.recordPageCheck, {
      game: "mtg",
      pageEtag,
    })
  }
  return {
    game: "mtg" as const,
    status:
      discovered.url !== previous?.url || discovered.version !== previous?.version
        ? ("updated" as const)
        : ("unchanged" as const),
    version: discovered.version,
  }
}

async function checkHeadRules(
  ctx: ActionCtx,
  game: RemoteRulesGame,
  previous: { url?: string; version?: string } | undefined,
  fetcher: Fetcher,
) {
  const target = REMOTE_RULES_TARGETS[game]
  if (target.kind !== "head") return { game, status: "unparsed" as const }
  const { url } = target
  const head = await fetchAllowed(
    url,
    "HEAD",
    (candidate) => isAllowedRulesSourceUrl(game, candidate),
    fetcher,
  )
  if (!head.ok) {
    return { game, status: "error" as const, code: head.status }
  }
  const version = extractHttpValidator(head.headers)
  if (!version) {
    return { game, status: "missing_validator" as const }
  }
  if (previous?.url === url && previous?.version === version) {
    return { game, status: "unchanged" as const }
  }
  await ctx.runMutation(internal.rulesSources.recordSource, { game, url, version })
  return { game, status: "updated" as const, version }
}

async function runRulesChecks(ctx: ActionCtx, fetcher: Fetcher = fetch): Promise<CheckResult[]> {
  const state: CheckState = await ctx.runQuery(internal.rulesSources.getCheckState, {})
  return await Promise.all(
    REMOTE_RULES_GAMES.map(async (game): Promise<CheckResult> => {
      try {
        const target = REMOTE_RULES_TARGETS[game]
        if (target.kind === "discover-page") return await checkMagicRules(ctx, state[game], fetcher)
        return await checkHeadRules(ctx, game, state[game], fetcher)
      } catch (error) {
        return {
          game,
          status: "error",
          message: error instanceof Error ? error.message : "Unknown error",
        }
      }
    }),
  )
}

export const checkAll = internalAction({
  args: {},
  handler: async (ctx): Promise<CheckResult[]> => await runRulesChecks(ctx),
})

// why: preview deployments set CARD_CATALOG_SYNC=off so ephemeral PRs don't multiply upstream checks; run `checkAll` to test on demand.
export const checkScheduled = internalAction({
  args: {},
  handler: async (ctx): Promise<CheckResult[] | null> =>
    env.CARD_CATALOG_SYNC === "off" ? null : await runRulesChecks(ctx),
})
