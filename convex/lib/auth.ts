import { ConvexError } from "convex/values"

import { gameWriteError } from "./gameWriteErrors"
import { hashSeatPassToken } from "./seatPass"
import type { Doc, Id } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"

type Ctx = QueryCtx | MutationCtx

const GUEST_TOKEN_LENGTH_MIN = 16
const GUEST_TOKEN_LENGTH_MAX = 128

export type GameActor =
  | { kind: "user"; user: Doc<"users">; player: Doc<"gamePlayers">; rateLimitKey: string }
  | { kind: "guest"; player: Doc<"gamePlayers">; rateLimitKey: string }

export type GameHostActor =
  | { kind: "user"; user: Doc<"users">; rateLimitKey: string }
  | { kind: "guest"; player: Doc<"gamePlayers">; rateLimitKey: string }

export async function hashGuestToken(token: string) {
  if (token.length < GUEST_TOKEN_LENGTH_MIN || token.length > GUEST_TOKEN_LENGTH_MAX) return null
  return await hashSeatPassToken(token)
}

export function generateGuestToken() {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

export async function resolveOptionalUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) return null
  const [deletionRequest, user] = await Promise.all([
    ctx.db
      .query("accountDeletionRequests")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique(),
    ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique(),
  ])
  if (deletionRequest)
    throw new ConvexError({
      code: "account_deletion_in_progress",
      message: "Account deletion is in progress",
    })
  if (!user)
    throw new ConvexError({
      code: "user_not_synced",
      message: "User projection is missing; sync the signed-in user first",
    })
  return user
}

export async function findGuestPlayer(ctx: Ctx, gameId: Id<"games">, guestToken?: string) {
  if (!guestToken) return null
  const hash = await hashGuestToken(guestToken)
  if (!hash) return null
  const player = await ctx.db
    .query("gamePlayers")
    .withIndex("by_game_guest_token_hash", (q) => q.eq("gameId", gameId).eq("guestTokenHash", hash))
    .unique()
  if (!player || player.userId !== undefined) return null
  return player
}

export async function deletedIdentityHash(clerkUserId: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clerkUserId))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export async function hasAccountDeletion(ctx: Ctx, clerkUserId: string) {
  const pending = await ctx.db
    .query("accountDeletionRequests")
    .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", clerkUserId))
    .unique()
  if (pending) return true
  const hash = await deletedIdentityHash(clerkUserId)
  return Boolean(
    await ctx.db
      .query("accountDeletionReceipts")
      .withIndex("by_deleted_identity_hash", (q) => q.eq("deletedIdentityHash", hash))
      .first(),
  )
}

export async function requireIdentity(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity)
    throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
  return identity
}

// why: production redacts plain Error messages to "Server Error"; installed clients still match these exact messages.
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx)
  const [deletionRequest, user] = await Promise.all([
    ctx.db
      .query("accountDeletionRequests")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique(),
    ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique(),
  ])
  if (deletionRequest)
    throw new ConvexError({
      code: "account_deletion_in_progress",
      message: "Account deletion is in progress",
    })
  if (!user)
    throw new ConvexError({
      code: "user_not_synced",
      message: "User projection is missing; sync the signed-in user first",
    })
  return user
}

export async function requireMembership(ctx: Ctx, gameId: Id<"games">) {
  const user = await requireUser(ctx)
  const player = await ctx.db
    .query("gamePlayers")
    .withIndex("by_game_user", (q) => q.eq("gameId", gameId).eq("userId", user._id))
    .first()
  if (!player) throw gameWriteError("game_membership_required", "Game membership required")
  return { user, player }
}

export async function requireHost(ctx: Ctx, game: Doc<"games">) {
  const user = await requireUser(ctx)
  if (game.hostUserId !== user._id)
    throw new ConvexError({ code: "host_required", message: "Host permission required" })
  return user
}

export async function requireSeatOwner(ctx: Ctx, gameId: Id<"games">, seat: number) {
  const { user, player } = await requireMembership(ctx, gameId)
  if (player.seat !== seat || player.userId !== user._id)
    throw gameWriteError("seat_owner_required", "Seat-owner permission required")
  return { user, player }
}

export async function requireGameActor(
  ctx: Ctx,
  gameId: Id<"games">,
  guestToken?: string,
): Promise<GameActor> {
  const user = await resolveOptionalUser(ctx)
  if (user) {
    const player = await ctx.db
      .query("gamePlayers")
      .withIndex("by_game_user", (q) => q.eq("gameId", gameId).eq("userId", user._id))
      .first()
    if (player) return { kind: "user", user, player, rateLimitKey: user._id }
  }
  const guest = await findGuestPlayer(ctx, gameId, guestToken)
  if (guest) return { kind: "guest", player: guest, rateLimitKey: `guest:${guest._id}` }
  if (!user && !guestToken)
    throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
  throw gameWriteError("game_membership_required", "Game membership required")
}

export async function requireGameHost(
  ctx: Ctx,
  game: Doc<"games">,
  guestToken?: string,
): Promise<GameHostActor> {
  const user = await resolveOptionalUser(ctx)
  if (user && game.hostUserId === user._id) return { kind: "user", user, rateLimitKey: user._id }
  if (game.hostGuestPlayerId && guestToken) {
    const guest = await findGuestPlayer(ctx, game._id, guestToken)
    if (guest && guest._id === game.hostGuestPlayerId)
      return { kind: "guest", player: guest, rateLimitKey: `guest:${guest._id}` }
  }
  if (!user && !guestToken)
    throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
  throw new ConvexError({ code: "host_required", message: "Host permission required" })
}

export async function requireGameSeatOwner(
  ctx: Ctx,
  gameId: Id<"games">,
  seat: number,
  guestToken?: string,
): Promise<GameActor> {
  const actor = await requireGameActor(ctx, gameId, guestToken)
  if (actor.player.seat !== seat)
    throw gameWriteError("seat_owner_required", "Seat-owner permission required")
  if (actor.kind === "user" && actor.player.userId !== actor.user._id)
    throw gameWriteError("seat_owner_required", "Seat-owner permission required")
  return actor
}

export function isGameHost(game: Doc<"games">, actor: GameActor | GameHostActor) {
  return actor.kind === "user"
    ? game.hostUserId === actor.user._id
    : game.hostGuestPlayerId === actor.player._id
}
