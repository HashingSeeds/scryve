import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import type { WithoutSystemFields } from "convex/server"
import { ConvexError, v, type Infer } from "convex/values"

import { components, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { hasAccountDeletion } from "./lib/auth"
import { PREMIUM_FEATURES, hasFeature } from "./lib/entitlements"
import {
  APOLLO_KEY_PREFIX,
  FEEDBACK_LIMITS,
  cleanText,
  deletedFeedbackCard,
  feedbackCard,
  feedbackFix,
  feedbackKind,
  feedbackStatus,
  fixReach,
  fixedReply,
  isStorePlatform,
  isWrittenReply,
  messageAuto,
  playerTurn,
  rakazoItem,
  senderHash,
  trackedReply,
} from "./lib/feedback"
import { notifyFeedbackReply } from "./lib/notifications"
import { secretMatches } from "./lib/webhookSecret"

const limiter = new RateLimiter(components.rateLimiter, {
  feedbackSubmit: { kind: "token bucket", rate: 5, period: HOUR, capacity: 5 },
  feedbackMessage: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  feedbackSubmitAll: { kind: "fixed window", rate: 200, period: HOUR },
})

const MINE_SIZE = 50
const THREAD_SIZE = 200
const DELETE_BATCH = 20
const ACCOUNT_DELETE_BATCH = 10
const DELETE_MESSAGES_PER_MUTATION = 400
const APOLLO_BATCH = 100
const SENTRY_EVENT_ID = /^[0-9a-f]{32}$/
const ISSUE_NUMBER = /^#?(\d{1,9})$/
const FIXES_PER_ISSUE = 100
const RAKAZO_BATCH = 20

type Ctx = QueryCtx | MutationCtx
type Viewer = { hash: string | null; user: Doc<"users"> | null }

export async function signedInUser(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity || (await hasAccountDeletion(ctx, identity.subject))) return null
  return await ctx.db
    .query("users")
    .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
    .unique()
}

async function sender(ctx: Ctx, key: string) {
  return { hash: await senderHash(key), user: await signedInUser(ctx) }
}

async function viewer(ctx: Ctx, key: string | undefined): Promise<Viewer> {
  return key ? await sender(ctx, key) : { hash: null, user: await signedInUser(ctx) }
}

function owns(request: Doc<"feedbackRequests">, { hash, user }: Viewer) {
  return (!!hash && request.senderHash === hash) || (!!user && request.userId === user._id)
}

async function ownedRequest(ctx: Ctx, who: Viewer, requestId: Id<"feedbackRequests">) {
  const request = await ctx.db.get(requestId)
  if (!request || !owns(request, who))
    throw new ConvexError({ code: "not_found", message: "Feedback not found" })
  return request
}

async function limit(
  ctx: MutationCtx,
  name: "feedbackSubmit" | "feedbackSubmitAll" | "feedbackMessage",
  key?: string,
) {
  const result = await limiter.limit(ctx, name, key ? { key } : {})
  if (!result.ok)
    throw new ConvexError({
      code: "rate_limited",
      message: `Try again in ${Math.ceil(result.retryAfter / 1000)} seconds.`,
      retryAfterMs: result.retryAfter,
    })
}

async function postCard(ctx: MutationCtx, requestId: Id<"feedbackRequests">, reopen = false) {
  await ctx.scheduler.runAfter(0, internal.feedback.postApolloCard, {
    requestId,
    ...(reopen ? { reopen } : {}),
  })
}

async function newestIsWrittenReply(ctx: QueryCtx, requestId: Id<"feedbackRequests">) {
  const newest = await ctx.db
    .query("feedbackMessages")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .order("desc")
    .first()
  return !!newest && isWrittenReply(newest)
}

async function ownItem(ctx: QueryCtx, request: Doc<"feedbackRequests">) {
  const repliedLast = request.repliedLast ?? (await newestIsWrittenReply(ctx, request._id))
  return {
    _id: request._id,
    // why: installed apps label every request with its kind, so they see an unlabeled one as a feature.
    kind: request.kind ?? "feature",
    body: request.body,
    status: feedbackStatus(request, repliedLast),
    unread: request.unread,
    linked: request.userId !== undefined,
    createdAt: request._creationTime,
    updatedAt: request.updatedAt,
  }
}

export const mine = query({
  args: { key: v.optional(v.string()) },
  handler: async (ctx, { key }) => {
    const who = await viewer(ctx, key)
    const hash = who.hash
    const fromInstall = hash
      ? await ctx.db
          .query("feedbackRequests")
          .withIndex("by_sender_and_updated_at", (q) => q.eq("senderHash", hash))
          .order("desc")
          .take(MINE_SIZE)
      : []
    const user = who.user
    const fromAccount = user
      ? await ctx.db
          .query("feedbackRequests")
          .withIndex("by_user_and_updated_at", (q) => q.eq("userId", user._id))
          .order("desc")
          .take(MINE_SIZE)
      : []
    const byId = new Map([...fromInstall, ...fromAccount].map((request) => [request._id, request]))
    const newest = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MINE_SIZE)
    return await Promise.all(newest.map((request) => ownItem(ctx, request)))
  },
})

async function latestMessages(ctx: QueryCtx, requestId: Id<"feedbackRequests">) {
  const newest = await ctx.db
    .query("feedbackMessages")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .order("desc")
    .take(THREAD_SIZE)
  return newest.reverse()
}

async function threadFor(ctx: QueryCtx, who: Viewer, request: Doc<"feedbackRequests"> | null) {
  if (!request || !owns(request, who)) return null
  const messages = await latestMessages(ctx, request._id)
  return {
    request: {
      ...(await ownItem(ctx, request)),
      canLink: !!who.user,
      linkedElsewhere:
        !!who.user && request.userId !== undefined && request.userId !== who.user._id,
    },
    messages: messages.map((message) => ({
      _id: message._id,
      createdAt: message._creationTime,
      from: message.from,
      body: message.body,
      auto: messageAuto(message),
    })),
  }
}

export const thread = query({
  args: { key: v.string(), requestId: v.string() },
  handler: async (ctx, { key, requestId }) => {
    const id = ctx.db.normalizeId("feedbackRequests", requestId)
    return await threadFor(ctx, await viewer(ctx, key), id ? await ctx.db.get(id) : null)
  },
})

export const submit = mutation({
  args: {
    key: v.string(),
    kind: v.optional(feedbackKind),
    body: v.string(),
    includeAccount: v.boolean(),
    appVersion: v.optional(v.string()),
    platform: v.optional(v.string()),
    sentryEventId: v.optional(v.string()),
    runtimeVersion: v.optional(v.string()),
    updateId: v.optional(v.string()),
    commit: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const who = await sender(ctx, args.key)
    const userId = args.includeAccount ? who.user?._id : undefined
    if (args.includeAccount && !userId)
      throw new ConvexError({ code: "unauthenticated", message: "Sign in to include your account" })
    await limit(ctx, "feedbackSubmit", who.hash)
    await limit(ctx, "feedbackSubmitAll")
    const now = Date.now()
    const requestId = await ctx.db.insert("feedbackRequests", {
      kind: args.kind,
      body: cleanText(args.body, FEEDBACK_LIMITS.body, "Message"),
      senderHash: who.hash,
      userId,
      appVersion: args.appVersion?.slice(0, FEEDBACK_LIMITS.version),
      platform: args.platform?.slice(0, FEEDBACK_LIMITS.version),
      runtimeVersion: args.runtimeVersion?.slice(0, FEEDBACK_LIMITS.runtime),
      updateId: args.updateId?.slice(0, FEEDBACK_LIMITS.updateId),
      commit: args.commit?.slice(0, FEEDBACK_LIMITS.commit),
      sentryEventId:
        args.sentryEventId && SENTRY_EVENT_ID.test(args.sentryEventId)
          ? args.sentryEventId
          : undefined,
      unread: false,
      repliedLast: false,
      updatedAt: now,
      rakazoPending: true,
    })
    await postCard(ctx, requestId)
    return requestId
  },
})

export const reply = mutation({
  args: {
    key: v.string(),
    requestId: v.id("feedbackRequests"),
    body: v.string(),
  },
  handler: async (ctx, { key, requestId, body }) => {
    const who = await sender(ctx, key)
    await ownedRequest(ctx, who, requestId)
    await limit(ctx, "feedbackMessage", who.hash)
    await ctx.db.insert("feedbackMessages", {
      requestId,
      from: "player",
      body: cleanText(body, FEEDBACK_LIMITS.message, "Message"),
    })
    await ctx.db.patch(requestId, {
      updatedAt: Date.now(),
      rakazoPending: true,
      repliedLast: false,
    })
    await postCard(ctx, requestId, true)
    return null
  },
})

export const markRead = mutation({
  args: { key: v.string(), requestId: v.id("feedbackRequests") },
  handler: async (ctx, { key, requestId }) => {
    const request = await ownedRequest(ctx, await viewer(ctx, key), requestId)
    if (request.unread) await ctx.db.patch(requestId, { unread: false })
    return null
  },
})

export const setAccount = mutation({
  args: { key: v.string(), requestId: v.id("feedbackRequests"), included: v.boolean() },
  handler: async (ctx, { key, requestId, included }) => {
    const who = await viewer(ctx, key)
    const request = await ownedRequest(ctx, who, requestId)
    if (!who.user)
      throw new ConvexError({ code: "unauthenticated", message: "Sign in to include your account" })
    if (request.userId !== undefined && request.userId !== who.user._id)
      throw new ConvexError({ code: "not_found", message: "Feedback not found" })
    const userId = included ? who.user._id : undefined
    if (request.userId === userId) return null
    await ctx.db.patch(requestId, { userId })
    await postCard(ctx, requestId)
    return null
  },
})

export const deleteMine = mutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const who = await sender(ctx, key)
    await deleteMineBatch(ctx, who.hash, who.user?._id)
    return null
  },
})

export const continueDeleteMine = internalMutation({
  args: { hash: v.string(), userId: v.optional(v.id("users")) },
  handler: async (ctx, { hash, userId }) => {
    await deleteMineBatch(ctx, hash, userId)
    return null
  },
})

async function deleteRequests(ctx: MutationCtx, requests: Doc<"feedbackRequests">[]) {
  let budget = DELETE_MESSAGES_PER_MUTATION
  let removed = 0
  for (const request of requests) {
    const limit = budget
    if (limit === 0) break
    const messages = await ctx.db
      .query("feedbackMessages")
      .withIndex("by_request", (q) => q.eq("requestId", request._id))
      .take(limit)
    for (const message of messages) await ctx.db.delete(message._id)
    budget -= messages.length
    if (messages.length === limit) break
    await ctx.db.delete(request._id)
    await ctx.scheduler.runAfter(0, internal.feedback.postApolloCard, {
      requestId: request._id,
      deleted: true,
    })
    removed += 1
  }
  return removed
}

async function deleteMineBatch(ctx: MutationCtx, hash: string, userId: Id<"users"> | undefined) {
  const fromInstall = await ctx.db
    .query("feedbackRequests")
    .withIndex("by_sender_and_updated_at", (q) => q.eq("senderHash", hash))
    .take(DELETE_BATCH)
  const fromAccount = userId
    ? await ctx.db
        .query("feedbackRequests")
        .withIndex("by_user_and_updated_at", (q) => q.eq("userId", userId))
        .take(DELETE_BATCH)
    : []
  const requests = [...new Map([...fromInstall, ...fromAccount].map((r) => [r._id, r])).values()]
  const removed = await deleteRequests(ctx, requests)
  if (
    fromInstall.length === DELETE_BATCH ||
    fromAccount.length === DELETE_BATCH ||
    removed < requests.length
  )
    await ctx.scheduler.runAfter(0, internal.feedback.continueDeleteMine, { hash, userId })
}

export async function deleteAccountFeedback(ctx: MutationCtx, userId: Id<"users">) {
  const linked = await ctx.db
    .query("feedbackRequests")
    .withIndex("by_user_and_updated_at", (q) => q.eq("userId", userId))
    .take(ACCOUNT_DELETE_BATCH)
  await deleteRequests(ctx, linked)
  return linked.length
}

async function cardInput(ctx: QueryCtx, request: Doc<"feedbackRequests">) {
  const messages = await latestMessages(ctx, request._id)
  const user = request.userId ? await ctx.db.get(request.userId) : null
  const account = user
    ? [
        user.moderationHold?.placeholderUsername ??
          (user.username ? `@${user.username}` : user.displayName),
        ...((await hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit)) ? ["Pro"] : []),
      ].join(" · ")
    : undefined
  return { request, messages, account }
}

export const apolloCardInput = internalQuery({
  args: { requestId: v.id("feedbackRequests") },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get(requestId)
    return request ? await cardInput(ctx, request) : null
  },
})

function apolloConfig() {
  const url = env.APOLLO_CLOUD_URL
  const token = env.APOLLO_FEEDBACK_TOKEN
  return url && token ? { url: url.replace(/\/$/, ""), token } : null
}

const APOLLO_RETRY_MS = [MINUTE, 10 * MINUTE] as const
// why: a stalled Apollo would otherwise hold the action until Convex kills it, skipping the retry.
const APOLLO_TIMEOUT_MS = 15_000

export const postApolloCard = internalAction({
  args: {
    requestId: v.id("feedbackRequests"),
    deleted: v.optional(v.boolean()),
    reopen: v.optional(v.boolean()),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const apollo = apolloConfig()
    if (!apollo) return null
    const { requestId, deleted, reopen } = args
    const input = deleted
      ? null
      : await ctx.runQuery(internal.feedback.apolloCardInput, { requestId })
    if (!deleted && !input) return null
    const card = input ? feedbackCard(input) : deletedFeedbackCard(requestId)
    const status = await fetch(`${apollo.url}/v1/cards`, {
      method: "POST",
      signal: AbortSignal.timeout(APOLLO_TIMEOUT_MS),
      headers: { "Authorization": `Bearer ${apollo.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(reopen ? { ...card, reopen } : card),
    }).then(
      (response) => response.status,
      () => 0,
    )
    if (status >= 200 && status < 300) return null
    const attempt = args.attempt ?? 0
    const delay = APOLLO_RETRY_MS[attempt]
    if (status >= 400 && status < 500)
      console.warn(`Apollo refused the card for ${requestId}: ${status}`)
    else if (delay !== undefined)
      await ctx.scheduler.runAfter(delay, internal.feedback.postApolloCard, {
        ...args,
        attempt: attempt + 1,
      })
    else console.warn(`Apollo card for ${requestId} failed after retries: ${status}`)
    return null
  },
})

export const apolloCursor = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("feedbackApolloCursor").first())?.after ?? 0,
})

const apolloEvent = v.object({
  seq: v.number(),
  key: v.string(),
  actionId: v.optional(v.string()),
  text: v.optional(v.string()),
})

export const applyApolloEvent = internalMutation({
  args: { event: apolloEvent },
  handler: async (ctx, { event }) => {
    const cursor = await ctx.db.query("feedbackApolloCursor").first()
    if (event.seq <= (cursor?.after ?? 0)) return null
    if (cursor) await ctx.db.patch(cursor._id, { after: event.seq })
    else await ctx.db.insert("feedbackApolloCursor", { after: event.seq })

    const requestId = event.key.startsWith(APOLLO_KEY_PREFIX)
      ? ctx.db.normalizeId("feedbackRequests", event.key.slice(APOLLO_KEY_PREFIX.length))
      : null
    const request = requestId ? await ctx.db.get(requestId) : null
    if (request && (event.actionId === "reply" || event.actionId === "link_issue"))
      await answer(ctx, request, event.actionId, event.text ?? "")
    return null
  },
})

const teamAction = v.union(v.literal("reply"), v.literal("link_issue"))

async function answer(
  ctx: MutationCtx,
  request: Doc<"feedbackRequests">,
  action: Infer<typeof teamAction>,
  given: string,
) {
  const text = given.trim()
  if (!text) return false
  if (action === "link_issue") {
    const issue = Number(ISSUE_NUMBER.exec(text)?.[1] ?? 0)
    if (issue === 0) return false
    if (issue === request.issue) return true
    const linked = { issue, fixedIn: undefined, awaitingStore: undefined }
    if (request.issue === undefined)
      await tellPlayer(ctx, request, trackedReply(request), { auto: "tracked", patch: linked })
    else {
      await ctx.db.patch(request._id, linked)
      await postCard(ctx, request._id)
    }
    return true
  }
  await tellPlayer(ctx, request, text.slice(0, FEEDBACK_LIMITS.message))
  return true
}

async function tellPlayer(
  ctx: MutationCtx,
  request: Doc<"feedbackRequests">,
  body: string,
  {
    auto,
    patch,
  }: {
    auto?: Doc<"feedbackMessages">["auto"]
    patch?: Partial<WithoutSystemFields<Doc<"feedbackRequests">>>
  } = {},
) {
  await ctx.db.insert("feedbackMessages", { requestId: request._id, from: "team", body, auto })
  await ctx.db.patch(request._id, {
    ...patch,
    repliedLast: !auto,
    unread: true,
    updatedAt: Date.now(),
  })
  await postCard(ctx, request._id)
  await notifyFeedbackReply(ctx, request, body)
}

async function bridgeOnly(secret: string) {
  if (!env.RAKAZO_BRIDGE_SECRET || !(await secretMatches(secret, env.RAKAZO_BRIDGE_SECRET)))
    throw new ConvexError({ code: "unauthorized", message: "Unauthorized" })
}

export const rakazoPending = query({
  args: { secret: v.string() },
  handler: async (ctx, { secret }) => {
    await bridgeOnly(secret)
    const requests = await ctx.db
      .query("feedbackRequests")
      .withIndex("by_rakazo_pending", (q) => q.eq("rakazoPending", true))
      .take(RAKAZO_BATCH)
    return await Promise.all(
      requests.map(async (request) => rakazoItem(await cardInput(ctx, request))),
    )
  },
})

export const rakazoDelivered = mutation({
  args: { secret: v.string(), requestId: v.id("feedbackRequests"), turn: v.string() },
  handler: async (ctx, { secret, requestId, turn }) => {
    await bridgeOnly(secret)
    const request = await ctx.db.get(requestId)
    if (request?.rakazoPending && playerTurn(await latestMessages(ctx, requestId)) === turn)
      await ctx.db.patch(requestId, { rakazoPending: undefined })
    return null
  },
})

export const answerFromRakazo = internalMutation({
  args: { requestId: v.string(), action: teamAction, text: v.string() },
  handler: async (ctx, { requestId, action, text }) => {
    const id = ctx.db.normalizeId("feedbackRequests", requestId)
    const request = id ? await ctx.db.get(id) : null
    if (!request) return "not_found" as const
    return (await answer(ctx, request, action, text)) ? ("ok" as const) : ("ignored" as const)
  },
})

export const shipFixes = internalMutation({
  args: { ...feedbackFix.omit("at").fields, issues: v.array(v.number()) },
  handler: async (ctx, { issues, ...fix }) => {
    const at = Date.now()
    for (const issue of new Set(issues)) {
      const requests = await ctx.db
        .query("feedbackRequests")
        .withIndex("by_issue_and_fixed_in", (q) => q.eq("issue", issue).eq("fixedIn", undefined))
        .take(FIXES_PER_ISSUE)
      for (const request of requests) await tellFix(ctx, { ...request, fixedIn: { ...fix, at } })
    }
    return null
  },
})

export const tellStoreFixes = internalMutation({
  args: {
    platform: v.union(v.literal("ios"), v.literal("android")),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { platform, cursor }) => {
    const page = await ctx.db
      .query("feedbackRequests")
      .withIndex("by_awaiting_store", (q) => q.eq("awaitingStore", platform))
      .paginate({ cursor, numItems: APOLLO_BATCH })
    for (const request of page.page) await tellFix(ctx, request)
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.feedback.tellStoreFixes, {
        platform,
        cursor: page.continueCursor,
      })
    return null
  },
})

async function tellFix(ctx: MutationCtx, request: Doc<"feedbackRequests">) {
  const fix = request.fixedIn
  if (!fix) return
  const platform = isStorePlatform(request.platform) ? request.platform : undefined
  const store = platform
    ? await ctx.db
        .query("storeReleases")
        .withIndex("by_platform", (q) => q.eq("platform", platform))
        .unique()
    : null
  const reach = fixReach(request, fix, store)
  if (reach === "waiting") {
    if (request.awaitingStore === platform) return
    await ctx.db.patch(request._id, { fixedIn: fix, awaitingStore: platform })
    await postCard(ctx, request._id)
    return
  }
  await tellPlayer(ctx, request, fixedReply(request, reach), {
    auto: "fixed",
    patch: { fixedIn: fix, awaitingStore: undefined },
  })
}

export const pullApollo = internalAction({
  args: {},
  handler: async (ctx) => {
    const apollo = apolloConfig()
    if (!apollo) return null
    const after = await ctx.runQuery(internal.feedback.apolloCursor, {})
    const response = await fetch(`${apollo.url}/v1/events?after=${after}&source=feedback`, {
      headers: { Authorization: `Bearer ${apollo.token}` },
      signal: AbortSignal.timeout(APOLLO_TIMEOUT_MS),
    })
    if (!response.ok) {
      console.warn(`Apollo events failed: ${response.status}`)
      return null
    }
    const events: unknown = await response.json()
    if (!Array.isArray(events)) return null
    for (const event of events.slice(0, APOLLO_BATCH)) {
      if (typeof event !== "object" || event === null) continue
      const { seq, key, type, actionId, text } = event as Record<string, unknown>
      if (typeof seq !== "number" || typeof key !== "string") continue
      await ctx.runMutation(internal.feedback.applyApolloEvent, {
        event: {
          seq,
          key,
          ...(type === "action" && typeof actionId === "string" ? { actionId } : {}),
          ...(typeof text === "string" ? { text } : {}),
        },
      })
    }
    return null
  },
})
