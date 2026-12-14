import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, v } from "convex/values"

import { components, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { action, env, internalAction, internalMutation, mutation } from "./_generated/server"
import type { ActionCtx, MutationCtx } from "./_generated/server"
import { hasAccountDeletion, requireIdentity } from "./lib/auth"
import { placeUsernameOnHold, releaseUsernameHold } from "./lib/moderation"
import { nameFailsGate } from "./lib/nameFilter"
import {
  assertAvatarUrl,
  assertDisplayName,
  assertUsername,
  HISTORY_MIGRATION_VERSION,
  MAX_DISPLAY_NAME_LENGTH,
  MEMBERSHIP_MIGRATION_VERSION,
  normalizeUsername,
} from "./lib/policy"
import { applyStoredRevenueCatState } from "./lib/revenueCat"
import { suggestUsername } from "./lib/usernameSuggestions"

const USERNAME_FETCH_TIMEOUT_MS = 10_000
const USERNAME_LOCK_TTL_MS = 15_000
const USERNAME_LEASE_SAFETY_MARGIN_MS = 1_000
const AUTO_LOCK_WAIT_MS = 2_500
const MANUAL_LOCK_WAIT_MS = 5_000
const LOCK_POLL_MS = 200
const MAX_AUTO_USERNAME_ATTEMPTS = 5
const MAX_CANDIDATE_ROLLS = 20

/**
 * The username that reaches Convex comes from Clerk, so the filter has to run here rather than in
 * the signup form. A failing name is held rather than rejected: throwing would break the webhook
 * and leave the account unusable instead of merely renamed.
 */
async function enforceUsernameFilter(ctx: MutationCtx, userId: Id<"users">, username: string) {
  const user = await ctx.db.get(userId)
  if (!user) return
  if (nameFailsGate(username)) {
    const wasHeld = Boolean(user.moderationHold)
    await placeUsernameOnHold(ctx, user, "filter")
    if (!wasHeld) await ctx.scheduler.runAfter(0, internal.moderation.sendHoldAlert, { userId })
    return
  }
  // why: a report can place a filter hold on a name the gate passes, so only a different name lifts it.
  if (
    user.moderationHold?.reason === "filter" &&
    username.toLowerCase() !== user.moderationHold.heldUsername.toLowerCase()
  ) {
    await releaseUsernameHold(ctx, user)
    return
  }
  if (user.moderationHold) await placeUsernameOnHold(ctx, user, user.moderationHold.reason)
}

export const syncFromClerk = internalMutation({
  args: {
    clerkUserId: v.string(),
    displayName: v.string(),
    username: v.string(),
    avatarUrl: v.optional(v.string()),
    clerkUpdatedAt: v.optional(v.number()),
  },
  // why: Clerk retries any throw for days and then disables the webhook, so bad data is kept or clamped, never thrown.
  handler: async (ctx, args) => {
    if (await hasAccountDeletion(ctx, args.clerkUserId)) return null
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique()
    if (
      existing?.clerkUpdatedAt !== undefined &&
      args.clerkUpdatedAt !== undefined &&
      args.clerkUpdatedAt < existing.clerkUpdatedAt
    ) {
      return existing._id
    }
    const sync = await usernameForSync(ctx, args.username, args.clerkUserId)
    const untimestampedDisagreement =
      args.clerkUpdatedAt === undefined &&
      existing?.clerkUpdatedAt !== undefined &&
      sync.action === "store" &&
      Boolean(existing.username) &&
      sync.username.toLowerCase() !== existing.username?.toLowerCase()
    // why: a held name is stale on the holder and a removal or untimestamped disagreement may be a late older event, so Clerk's current profile decides.
    const refreshFor =
      sync.action === "keep"
        ? sync.heldBy
        : untimestampedDisagreement || (sync.action === "clear" && existing?.username)
          ? args.clerkUserId
          : undefined
    if (refreshFor)
      await ctx.scheduler.runAfter(0, internal.users.refreshUsernameFromClerk, {
        clerkUserId: refreshFor,
        ...(sync.action === "keep" && sync.heldBy ? { followUpClerkUserId: args.clerkUserId } : {}),
      })
    const username =
      sync.action === "store" && !untimestampedDisagreement ? sync.username : undefined
    const nextClerkUpdatedAt =
      args.clerkUpdatedAt !== undefined
        ? Math.max(existing?.clerkUpdatedAt ?? 0, args.clerkUpdatedAt)
        : existing?.clerkUpdatedAt
    const now = Date.now()
    const value = {
      displayName: clampDisplayName(args.displayName.trim()) || "Player",
      ...(username ? { username, usernameNormalized: normalizeUsername(username) } : {}),
      ...(validAvatarUrl(args.avatarUrl) ? { avatarUrl: args.avatarUrl } : {}),
      ...(nextClerkUpdatedAt !== undefined ? { clerkUpdatedAt: nextClerkUpdatedAt } : {}),
      updatedAt: now,
    }
    if (existing) {
      await ctx.db.patch(existing._id, value)
      // Re-checked on every sync, not just at signup: a rename in Clerk's own UI arrives here.
      if (username) await enforceUsernameFilter(ctx, existing._id, username)
      await applyStoredRevenueCatState(ctx, existing)
      return existing._id
    }
    const userId = await ctx.db.insert("users", {
      clerkUserId: args.clerkUserId,
      ...value,
      membershipMigrationVersion: MEMBERSHIP_MIGRATION_VERSION,
      historyMigrationVersion: HISTORY_MIGRATION_VERSION,
      createdAt: now,
    })
    if (username) await enforceUsernameFilter(ctx, userId, username)
    const user = await ctx.db.get(userId)
    if (user) await applyStoredRevenueCatState(ctx, user)
    return userId
  },
})

type UsernameSync =
  { action: "store"; username: string } | { action: "clear" } | { action: "keep"; heldBy?: string }

// why: slice can split an emoji into a lone surrogate, which Convex rejects on write.
function clampDisplayName(name: string) {
  let clamped = ""
  for (const char of name) {
    if (clamped.length + char.length > MAX_DISPLAY_NAME_LENGTH) break
    clamped += char
  }
  return clamped
}

function validAvatarUrl(avatarUrl: string | undefined): avatarUrl is string {
  try {
    return assertAvatarUrl(avatarUrl) !== undefined
  } catch {
    return false
  }
}

async function usernameForSync(
  ctx: MutationCtx,
  username: string,
  clerkUserId: string,
): Promise<UsernameSync> {
  if (username === "") return { action: "clear" }
  let value: string
  try {
    value = assertUsername(username)
  } catch {
    return { action: "keep" }
  }
  const conflicting = await ctx.db
    .query("users")
    .withIndex("by_username_normalized", (q) =>
      q.eq("usernameNormalized", normalizeUsername(value)),
    )
    .unique()
  if (conflicting && conflicting.clerkUserId !== clerkUserId)
    return { action: "keep", heldBy: conflicting.clerkUserId }
  return { action: "store", username: value }
}

const usernameRefreshLimiter = new RateLimiter(components.rateLimiter, {
  usernameRefresh: { kind: "token bucket", rate: 2, period: MINUTE, capacity: 2 },
  usernameEnsure: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 5 },
  usernameSet: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 5 },
})

export const syncCurrent = mutation({
  args: {
    displayName: v.string(),
    avatarUrl: v.optional(v.string()),
    /** why: never stored, since clients can send any name. A mismatch only triggers a Clerk refresh. */
    username: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx)
    if (await hasAccountDeletion(ctx, identity.subject))
      throw new Error("Account deletion is in progress")
    const displayName = assertDisplayName(args.displayName)
    const avatarUrl = assertAvatarUrl(args.avatarUrl)
    const now = Date.now()
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique()
    if (args.username !== undefined && args.username !== (existing?.username ?? "")) {
      const refresh = await usernameRefreshLimiter.limit(ctx, "usernameRefresh", {
        key: identity.tokenIdentifier,
      })
      if (refresh.ok)
        await ctx.scheduler.runAfter(0, internal.users.refreshUsernameFromClerk, {
          clerkUserId: identity.subject,
        })
    }
    if (existing) {
      if (existing.displayName !== displayName || existing.avatarUrl !== avatarUrl)
        await ctx.db.patch(existing._id, { displayName, avatarUrl, updatedAt: now })
      await applyStoredRevenueCatState(ctx, existing)
      return existing._id
    }
    const userId = await ctx.db.insert("users", {
      clerkUserId: identity.subject,
      displayName,
      avatarUrl,
      membershipMigrationVersion: MEMBERSHIP_MIGRATION_VERSION,
      createdAt: now,
      updatedAt: now,
    })
    const user = await ctx.db.get(userId)
    if (user) await applyStoredRevenueCatState(ctx, user)
    return userId
  },
})

export const refreshUsernameFromClerk = internalAction({
  args: { clerkUserId: v.string(), followUpClerkUserId: v.optional(v.string()) },
  handler: async (ctx, { clerkUserId, followUpClerkUserId }) => {
    if (!env.CLERK_SECRET_KEY) return null
    const fetchStartedAt = Date.now()
    const response = await fetch(
      `https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`,
      {
        headers: { Authorization: `Bearer ${env.CLERK_SECRET_KEY}` },
        signal: AbortSignal.timeout(USERNAME_FETCH_TIMEOUT_MS),
      },
    )
    if (!response.ok) {
      console.error(`Clerk username refresh failed with status ${response.status}`)
      return null
    }
    const clerkUser: unknown = await response.json()
    const username = extractClerkUsername(clerkUser) ?? ""
    const clerkUpdatedAt = extractClerkUpdatedAt(clerkUser)
    await ctx.runMutation(internal.users.applyClerkUsername, {
      clerkUserId,
      username,
      fetchStartedAt,
      ...(clerkUpdatedAt !== undefined ? { clerkUpdatedAt } : {}),
    })
    if (followUpClerkUserId && followUpClerkUserId !== clerkUserId) {
      await ctx.scheduler.runAfter(0, internal.users.refreshUsernameFromClerk, {
        clerkUserId: followUpClerkUserId,
      })
    }
    return null
  },
})

export const applyClerkUsername = internalMutation({
  // why: optional so refreshes already scheduled by the previous deploy still apply.
  args: {
    clerkUserId: v.string(),
    username: v.string(),
    fetchStartedAt: v.optional(v.number()),
    clerkUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (await hasAccountDeletion(ctx, args.clerkUserId)) return null
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique()
    if (!user) return null
    // why: a webhook or sync that landed during the fetch is newer than this response, so it wins.
    if (args.fetchStartedAt !== undefined && user.updatedAt > args.fetchStartedAt) return null
    if (
      args.clerkUpdatedAt !== undefined &&
      user.clerkUpdatedAt !== undefined &&
      args.clerkUpdatedAt < user.clerkUpdatedAt
    ) {
      return null
    }
    const clerkUpdatedAtPatch =
      args.clerkUpdatedAt !== undefined
        ? { clerkUpdatedAt: Math.max(user.clerkUpdatedAt ?? 0, args.clerkUpdatedAt) }
        : {}
    const sync = await usernameForSync(ctx, args.username, args.clerkUserId)
    if (sync.action === "keep") return null
    if (sync.action === "clear") {
      await ctx.db.patch(user._id, {
        username: undefined,
        usernameNormalized: undefined,
        ...clerkUpdatedAtPatch,
        updatedAt: Date.now(),
      })
      return null
    }
    await ctx.db.patch(user._id, {
      username: sync.username,
      usernameNormalized: normalizeUsername(sync.username),
      ...clerkUpdatedAtPatch,
      updatedAt: Date.now(),
    })
    await enforceUsernameFilter(ctx, user._id, sync.username)
    return null
  },
})

type BeginUsernameWriteResult =
  | { status: "acquired"; expiresAt: number }
  | { status: "already_set"; username: string }
  | { status: "busy" }
  | { status: "deletion_in_progress" }

export const consumeUsernameWriteLimit = internalMutation({
  args: {
    tokenIdentifier: v.string(),
    kind: v.union(v.literal("usernameEnsure"), v.literal("usernameSet")),
  },
  handler: async (ctx, args) => {
    const result = await usernameRefreshLimiter.limit(ctx, args.kind, {
      key: args.tokenIdentifier,
    })
    return result.ok
  },
})

export const beginUsernameWrite = internalMutation({
  args: {
    clerkUserId: v.string(),
    kind: v.union(v.literal("auto"), v.literal("manual")),
    token: v.string(),
    ttlMs: v.number(),
  },
  handler: async (ctx, args): Promise<BeginUsernameWriteResult> => {
    if (await hasAccountDeletion(ctx, args.clerkUserId)) return { status: "deletion_in_progress" }
    const now = Date.now()
    const expiresAt = now + args.ttlMs
    const lock = { token: args.token, expiresAt }
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique()
    if (!existing) {
      await ctx.db.insert("users", {
        clerkUserId: args.clerkUserId,
        displayName: "Player",
        membershipMigrationVersion: MEMBERSHIP_MIGRATION_VERSION,
        historyMigrationVersion: HISTORY_MIGRATION_VERSION,
        usernameWriteLock: lock,
        createdAt: now,
        updatedAt: now,
      })
      return { status: "acquired", expiresAt }
    }
    if (args.kind === "auto" && existing.username) {
      return { status: "already_set", username: existing.username }
    }
    if (existing.usernameWriteLock && existing.usernameWriteLock.expiresAt > now) {
      return { status: "busy" }
    }
    await ctx.db.patch(existing._id, { usernameWriteLock: lock })
    return { status: "acquired", expiresAt }
  },
})

export const finishUsernameWrite = internalMutation({
  args: {
    clerkUserId: v.string(),
    token: v.string(),
    username: v.optional(v.string()),
    clerkUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<boolean> => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique()
    if (!user) return false
    const now = Date.now()
    const ownsToken = user.usernameWriteLock?.token === args.token
    if (!ownsToken) return false
    const lockStillValid = user.usernameWriteLock!.expiresAt > now
    if (!args.username || !lockStillValid) {
      await ctx.db.patch(user._id, { usernameWriteLock: undefined })
      return false
    }
    const staleClerkResponse =
      user.clerkUpdatedAt !== undefined &&
      args.clerkUpdatedAt !== undefined &&
      args.clerkUpdatedAt < user.clerkUpdatedAt
    if (staleClerkResponse) {
      await ctx.db.patch(user._id, { usernameWriteLock: undefined })
      return Boolean(
        user.username && user.username.toLowerCase() === args.username.trim().toLowerCase(),
      )
    }
    const sync = await usernameForSync(ctx, args.username, args.clerkUserId)
    if (sync.action === "store") {
      const nextDisplayName =
        user.displayName === "Player" || user.displayName === user.username
          ? clampDisplayName(sync.username) || user.displayName
          : user.displayName
      const nextClerkUpdatedAt = Math.max(user.clerkUpdatedAt ?? 0, args.clerkUpdatedAt ?? now)
      await ctx.db.patch(user._id, {
        usernameWriteLock: undefined,
        username: sync.username,
        usernameNormalized: normalizeUsername(sync.username),
        displayName: nextDisplayName,
        clerkUpdatedAt: nextClerkUpdatedAt,
        updatedAt: now,
      })
      await enforceUsernameFilter(ctx, user._id, sync.username)
      return true
    }
    await ctx.db.patch(user._id, { usernameWriteLock: undefined })
    if (sync.action === "keep" && sync.heldBy) {
      await ctx.scheduler.runAfter(0, internal.users.refreshUsernameFromClerk, {
        clerkUserId: sync.heldBy,
        followUpClerkUserId: args.clerkUserId,
      })
      return true
    }
    return false
  },
})

function extractClerkUsername(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null || !("username" in payload)) return undefined
  const value = (payload as { username?: unknown }).username
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function extractClerkUpdatedAt(payload: unknown): number | undefined {
  if (typeof payload !== "object" || payload === null || !("updated_at" in payload))
    return undefined
  const value = (payload as { updated_at?: unknown }).updated_at
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function parseClerkError(payload: unknown): { code?: string; message?: string } {
  if (typeof payload !== "object" || payload === null || !("errors" in payload)) return {}
  const errors = (payload as { errors?: unknown }).errors
  if (!Array.isArray(errors) || errors.length === 0) return {}
  const first = errors[0]
  if (typeof first !== "object" || first === null) return {}
  const record = first as { code?: unknown; long_message?: unknown; message?: unknown }
  const code = typeof record.code === "string" ? record.code : undefined
  const message =
    typeof record.long_message === "string"
      ? record.long_message
      : typeof record.message === "string"
        ? record.message
        : undefined
  return { code, message }
}

function isClerkUsernameDisabled(error: { code?: string; message?: string }) {
  return error.code === "form_param_unknown" || /not a valid parameter/i.test(error.message ?? "")
}

function randomBase36Suffix() {
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  return (bytes[0]! % 36 ** 4).toString(36).padStart(4, "0").slice(-4)
}

function pickCleanSuggestedUsername(attempt: number): string | undefined {
  for (let roll = 0; roll < MAX_CANDIDATE_ROLLS; roll++) {
    const base = suggestUsername()
    const candidate = attempt >= 3 ? `${base}-${randomBase36Suffix()}` : base
    if (!nameFailsGate(candidate)) return candidate
  }
  return undefined
}

function remainingLeaseBudgetMs(leaseDeadline: number): number | undefined {
  const remaining = leaseDeadline - Date.now()
  if (remaining <= 0) return undefined
  return Math.min(USERNAME_FETCH_TIMEOUT_MS, remaining)
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function requireActionIdentity(ctx: ActionCtx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity)
    throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
  return identity
}

export type EnsureUsernameResult =
  | { status: "assigned"; username: string }
  | { status: "disabled" }
  | { status: "unavailable" }
  | { status: "wrong_account" }
  | { status: "failed"; message?: string }

export const ensureUsername = action({
  args: { expectedClerkUserId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<EnsureUsernameResult> => {
    const identity = await requireActionIdentity(ctx)
    if (args.expectedClerkUserId !== undefined && args.expectedClerkUserId !== identity.subject) {
      return { status: "wrong_account" }
    }
    if (!env.CLERK_SECRET_KEY) return { status: "unavailable" }
    const allowed: boolean = await ctx.runMutation(internal.users.consumeUsernameWriteLimit, {
      tokenIdentifier: identity.tokenIdentifier,
      kind: "usernameEnsure",
    })
    if (!allowed) return { status: "failed" }

    const clerkUserId = identity.subject
    const token = crypto.randomUUID()
    const deadline = Date.now() + AUTO_LOCK_WAIT_MS
    let lockExpiresAt: number | undefined
    while (true) {
      const attempt: BeginUsernameWriteResult = await ctx.runMutation(
        internal.users.beginUsernameWrite,
        { clerkUserId, kind: "auto", token, ttlMs: USERNAME_LOCK_TTL_MS },
      )
      if (attempt.status === "already_set") {
        return { status: "assigned", username: attempt.username }
      }
      if (attempt.status === "deletion_in_progress") return { status: "failed" }
      if (attempt.status === "acquired") {
        lockExpiresAt = attempt.expiresAt
        break
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await sleep(Math.min(LOCK_POLL_MS, remaining))
    }
    if (lockExpiresAt === undefined) return { status: "failed" }

    const leaseDeadline = lockExpiresAt - USERNAME_LEASE_SAFETY_MARGIN_MS
    let committedUsername: string | undefined
    let committedClerkUpdatedAt: number | undefined
    let finalResult: EnsureUsernameResult = { status: "failed" }
    try {
      const userUrl = `https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`
      const authHeaders = { Authorization: `Bearer ${env.CLERK_SECRET_KEY}` }
      for (let attempt = 0; attempt < MAX_AUTO_USERNAME_ATTEMPTS; attempt++) {
        const candidate = pickCleanSuggestedUsername(attempt)
        if (!candidate) break
        const getBudget = remainingLeaseBudgetMs(leaseDeadline)
        if (getBudget === undefined) break
        const getResponse = await fetch(userUrl, {
          headers: authHeaders,
          signal: AbortSignal.timeout(getBudget),
        })
        if (!getResponse.ok) break
        const getPayload: unknown = await getResponse.json()
        const existingClerkUsername = extractClerkUsername(getPayload)
        if (existingClerkUsername) {
          committedUsername = existingClerkUsername
          committedClerkUpdatedAt = extractClerkUpdatedAt(getPayload)
          finalResult = { status: "assigned", username: existingClerkUsername }
          break
        }
        const patchBudget = remainingLeaseBudgetMs(leaseDeadline)
        if (patchBudget === undefined) break
        const patchResponse = await fetch(userUrl, {
          method: "PATCH",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ username: candidate }),
          signal: AbortSignal.timeout(patchBudget),
        })
        const payload: unknown = await patchResponse.json().catch(() => null)
        if (patchResponse.ok) {
          const saved = extractClerkUsername(payload)
          if (!saved || saved.toLowerCase() !== candidate.toLowerCase()) break
          committedUsername = saved
          committedClerkUpdatedAt = extractClerkUpdatedAt(payload)
          finalResult = { status: "assigned", username: saved }
          break
        }
        const clerkError = parseClerkError(payload)
        if (isClerkUsernameDisabled(clerkError)) {
          finalResult = { status: "disabled" }
          break
        }
        if (clerkError.code === "form_identifier_exists") continue
        finalResult = { status: "failed", message: clerkError.message }
        break
      }
    } catch {
      finalResult = { status: "failed" }
    } finally {
      const committed: boolean = await ctx.runMutation(internal.users.finishUsernameWrite, {
        clerkUserId,
        token,
        ...(committedUsername ? { username: committedUsername } : {}),
        ...(committedClerkUpdatedAt !== undefined
          ? { clerkUpdatedAt: committedClerkUpdatedAt }
          : {}),
      })
      if (finalResult.status === "assigned" && !committed) {
        finalResult = { status: "failed" }
      }
    }
    return finalResult
  },
})

export type SetUsernameResult =
  | { status: "saved"; username: string }
  | { status: "invalid" }
  | { status: "not_allowed" }
  | { status: "taken" }
  | { status: "disabled" }
  | { status: "busy" }
  | { status: "unavailable" }
  | { status: "wrong_account" }
  | { status: "failed"; message?: string }

export const setUsername = action({
  args: { username: v.string(), expectedClerkUserId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<SetUsernameResult> => {
    const identity = await requireActionIdentity(ctx)
    if (args.expectedClerkUserId !== undefined && args.expectedClerkUserId !== identity.subject) {
      return { status: "wrong_account" }
    }
    let trimmed: string
    try {
      trimmed = assertUsername(args.username)
    } catch {
      return { status: "invalid" }
    }
    if (nameFailsGate(trimmed)) return { status: "not_allowed" }
    if (!env.CLERK_SECRET_KEY) return { status: "unavailable" }

    const allowed: boolean = await ctx.runMutation(internal.users.consumeUsernameWriteLimit, {
      tokenIdentifier: identity.tokenIdentifier,
      kind: "usernameSet",
    })
    if (!allowed) return { status: "failed" }

    const clerkUserId = identity.subject
    const token = crypto.randomUUID()
    const deadline = Date.now() + MANUAL_LOCK_WAIT_MS
    let lockExpiresAt: number | undefined
    while (true) {
      const attempt: BeginUsernameWriteResult = await ctx.runMutation(
        internal.users.beginUsernameWrite,
        { clerkUserId, kind: "manual", token, ttlMs: USERNAME_LOCK_TTL_MS },
      )
      if (attempt.status === "deletion_in_progress") return { status: "failed" }
      if (attempt.status === "acquired") {
        lockExpiresAt = attempt.expiresAt
        break
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await sleep(Math.min(LOCK_POLL_MS, remaining))
    }
    if (lockExpiresAt === undefined) return { status: "busy" }

    const leaseDeadline = lockExpiresAt - USERNAME_LEASE_SAFETY_MARGIN_MS
    let committedUsername: string | undefined
    let committedClerkUpdatedAt: number | undefined
    let finalResult: SetUsernameResult = { status: "failed" }
    try {
      const patchBudget = remainingLeaseBudgetMs(leaseDeadline)
      if (patchBudget !== undefined) {
        const patchResponse = await fetch(
          `https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`,
          {
            method: "PATCH",
            headers: {
              "Authorization": `Bearer ${env.CLERK_SECRET_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ username: trimmed }),
            signal: AbortSignal.timeout(patchBudget),
          },
        )
        const payload: unknown = await patchResponse.json().catch(() => null)
        if (patchResponse.ok) {
          const saved = extractClerkUsername(payload)
          if (saved && saved.toLowerCase() === trimmed.toLowerCase()) {
            committedUsername = saved
            committedClerkUpdatedAt = extractClerkUpdatedAt(payload)
            finalResult = { status: "saved", username: saved }
          }
        } else {
          const clerkError = parseClerkError(payload)
          if (isClerkUsernameDisabled(clerkError)) finalResult = { status: "disabled" }
          else if (clerkError.code === "form_identifier_exists") finalResult = { status: "taken" }
          else finalResult = { status: "failed", message: clerkError.message }
        }
      }
    } catch {
      finalResult = { status: "failed" }
    } finally {
      const committed: boolean = await ctx.runMutation(internal.users.finishUsernameWrite, {
        clerkUserId,
        token,
        ...(committedUsername ? { username: committedUsername } : {}),
        ...(committedClerkUpdatedAt !== undefined
          ? { clerkUpdatedAt: committedClerkUpdatedAt }
          : {}),
      })
      if (finalResult.status === "saved" && !committed) {
        finalResult = { status: "failed" }
      }
    }
    return finalResult
  },
})
