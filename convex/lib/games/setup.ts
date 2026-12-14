import type { WithoutSystemFields } from "convex/server"
import { ConvexError, v, type Infer } from "convex/values"

import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { bestOfValidator } from "../../matches"
import { assertDeckGameFormat } from "../deckGames"
import { assertGameSystem, requireReleasedCapability } from "../integrations"
import { firstPlayerModeValidator, freeMulligansValidator, mulliganHandSize } from "../mulligans"
import { assertPlayerCount, assertRuleset, assertStartingLife, clientSeesSeats } from "../policy"
import { attachesDecks, startingValueRange, systemDefinition } from "../systems"
import { isValidModeSetup, modeSetupValidator, systemPlaysModeSetup } from "../tableModes"
import { isTeamVariant } from "../teamVariants"
import { gameVariantValidator } from "../treachery"
import { isValidTeams, pairedTeams } from "../twoHeadedGiant"
import { NO_GAME_SYSTEM, assertVariantSeats, totalEventCount } from "./shared"

type GameSetupField =
  | "startingLife"
  | "lifeStep"
  | "ruleset"
  | "deckRequired"
  | "game"
  | "system"
  | "format"
  | "variant"
  | "modeSetup"
  | "layout"
  | "lifeEditing"
  | "matchBestOf"
  | "firstPlayerMode"
  | "freeMulligans"

/** why: every key is required, so a new setup field fails to compile until each way of starting a game picks its value. */
export type GameSetup = { [Field in GameSetupField]: Doc<"games">[Field] }

export const activeSetupValidator = v.object({
  system: v.optional(v.string()),
  format: v.optional(v.union(v.string(), v.null())),
  ruleset: v.optional(v.string()),
  variant: v.optional(v.union(gameVariantValidator, v.null())),
  playerCount: v.optional(v.number()),
  startingLife: v.optional(v.number()),
  modeSetup: v.optional(v.union(modeSetupValidator, v.null())),
  teams: v.optional(v.array(v.array(v.number()))),
  matchBestOf: v.optional(v.union(bestOfValidator, v.null())),
  firstPlayerMode: v.optional(v.union(firstPlayerModeValidator, v.null())),
  freeMulligans: v.optional(v.union(freeMulligansValidator, v.null())),
})

export type ActiveSetupPatch = Infer<typeof activeSetupValidator>

const PREPLAY_KEYS: readonly (keyof ActiveSetupPatch)[] = [
  "system",
  "format",
  "ruleset",
  "variant",
  "playerCount",
  "startingLife",
  "modeSetup",
  "teams",
  "firstPlayerMode",
  "freeMulligans",
]

export function hasPreplayPatch(patch: ActiveSetupPatch): boolean {
  return PREPLAY_KEYS.some((key) => patch[key] !== undefined)
}

/** why: starting turn 1 on the first player is one write before anyone plays, matching boardView's `played`. */
export function hasGamePlayed(game: Doc<"games">, players: Doc<"gamePlayers">[]): boolean {
  const turnSetupWrites = game.turn?.number === 1 && game.turn.waiting === true ? 1 : 0
  return totalEventCount(game, players) > (game.preplayEventCount ?? 0) + turnSetupWrites
}

export function teamGroupsForSeats(
  seatIds: readonly Id<"gamePlayers">[],
  teams?: readonly (readonly number[])[],
): Id<"gamePlayers">[][] {
  if (teams) {
    const groups = teams.map((team) => team.flatMap((index) => seatIds[index] ?? []))
    if (isValidTeams(groups, new Set(seatIds))) return groups
    throw new ConvexError({ code: "invalid_teams", message: "Choose valid team pairings" })
  }
  return pairedTeams(seatIds)
}

export async function resolveActiveSetup(
  ctx: MutationCtx,
  game: Doc<"games">,
  players: readonly Doc<"gamePlayers">[],
  patch: ActiveSetupPatch,
): Promise<{
  setup: GameSetup
  playerCount: number
  teams?: number[][]
  hasPreplayChanges: boolean
}> {
  const base = gameSetupOf(game)
  const hasPreplayChanges = hasPreplayPatch(patch)
  const currentSystem = base.system ?? base.game ?? NO_GAME_SYSTEM
  const rawSystem = patch.system ?? currentSystem
  const noSystem = rawSystem === NO_GAME_SYSTEM
  const nextSystem = noSystem ? NO_GAME_SYSTEM : assertGameSystem(rawSystem)
  if (!noSystem && patch.system !== undefined && nextSystem !== currentSystem)
    await requireReleasedCapability(ctx, nextSystem, "playTracking")

  const nextFormat = noSystem
    ? undefined
    : patch.format === null
      ? undefined
      : patch.format !== undefined
        ? assertDeckGameFormat(nextSystem, patch.format)
        : nextSystem === currentSystem
          ? base.format
          : undefined

  const nextRuleset =
    patch.ruleset !== undefined
      ? assertRuleset(patch.ruleset)
      : patch.format !== undefined || patch.system !== undefined
        ? assertRuleset(nextFormat ?? "custom")
        : base.ruleset

  const isClaimed = (player: Pick<Doc<"gamePlayers">, "userId" | "guestTokenHash">) =>
    player.userId !== undefined || player.guestTokenHash !== undefined

  const nextPlayerCount = patch.playerCount ?? game.playerCount
  if (patch.playerCount !== undefined) {
    try {
      assertPlayerCount(nextPlayerCount)
    } catch (error) {
      throw new ConvexError({
        code: "invalid_player_count",
        message: error instanceof Error ? error.message : "Choose a valid seat count",
      })
    }
    const maxOccupiedSeat = players.reduce(
      (highest, player) => (isClaimed(player) ? Math.max(highest, player.seat) : highest),
      0,
    )
    if (nextPlayerCount < maxOccupiedSeat)
      throw new ConvexError({
        code: "occupied_seat",
        message: "Player count cannot remove a joined player",
      })
    if (
      players.some(
        (player) => isClaimed(player) && !clientSeesSeats(nextPlayerCount, player.maxSeats),
      )
    )
      throw new ConvexError({
        code: "seat_limit",
        message: "A player needs to update Scryve before this game can have more seats",
      })
  }

  const nextVariant =
    patch.variant === null
      ? undefined
      : patch.variant !== undefined
        ? patch.variant
        : nextSystem === currentSystem
          ? base.variant
          : undefined

  if (nextVariant !== undefined) {
    if (!systemDefinition(nextSystem)?.variants.includes(nextVariant))
      throw new ConvexError({
        code: "invalid_variant",
        message: "This game doesn't offer that variant",
      })
    try {
      assertVariantSeats(nextVariant, nextPlayerCount)
    } catch (error) {
      throw new ConvexError({
        code: "invalid_player_count",
        message: error instanceof Error ? error.message : "Choose a valid seat count",
      })
    }
    if (
      nextVariant === "treachery" &&
      (nextPlayerCount !== players.length ||
        players.some((player) => !isClaimed(player) || !player.deviceId))
    )
      throw new ConvexError({
        code: "treachery_requires_devices",
        message: "Treachery needs every seat to be claimed on its own device",
      })
  }

  const nextModeSetup =
    patch.modeSetup === null
      ? undefined
      : patch.modeSetup !== undefined
        ? patch.modeSetup
        : nextSystem === currentSystem
          ? base.modeSetup
          : undefined

  if (nextModeSetup) {
    if (!systemPlaysModeSetup(nextSystem, nextModeSetup))
      throw new ConvexError({
        code: "invalid_modes",
        message: "Planechase and Archenemy are for Magic",
      })
    if (
      (nextModeSetup.archenemy !== undefined) !== (nextVariant === "archenemy") ||
      !isValidModeSetup(nextModeSetup, nextPlayerCount)
    )
      throw new ConvexError({
        code: "invalid_modes",
        message: "Invalid Planechase or Archenemy setup",
      })
  } else if (nextVariant === "archenemy") {
    throw new ConvexError({ code: "invalid_modes", message: "Archenemy needs a setup" })
  }

  const nextStartingLife = patch.startingLife ?? base.startingLife
  assertStartingLife(nextStartingLife, startingValueRange(nextSystem))

  const nextMatchBestOf =
    patch.matchBestOf === null
      ? undefined
      : patch.matchBestOf !== undefined
        ? patch.matchBestOf
        : base.matchBestOf

  const nextFirstPlayerMode =
    patch.firstPlayerMode === null
      ? undefined
      : patch.firstPlayerMode !== undefined
        ? patch.firstPlayerMode
        : base.firstPlayerMode

  const nextFreeMulligans =
    mulliganHandSize(nextSystem) === undefined
      ? undefined
      : patch.freeMulligans === null
        ? undefined
        : patch.freeMulligans !== undefined
          ? patch.freeMulligans
          : base.freeMulligans

  if (patch.teams !== undefined && !isTeamVariant(nextVariant))
    throw new ConvexError({ code: "invalid_teams", message: "Teams require a team game" })

  const nextLifeStep =
    nextSystem !== currentSystem
      ? (systemDefinition(nextSystem)?.counter.tapStep ?? 1)
      : base.lifeStep

  return {
    setup: {
      ...base,
      startingLife: nextStartingLife,
      lifeStep: nextLifeStep,
      ruleset: nextRuleset,
      deckRequired: attachesDecks(nextSystem) ? base.deckRequired : undefined,
      game: nextSystem,
      system: nextSystem,
      format: nextFormat,
      variant: nextVariant,
      modeSetup: nextModeSetup,
      matchBestOf: nextMatchBestOf,
      firstPlayerMode: nextFirstPlayerMode,
      freeMulligans: nextFreeMulligans,
    },
    playerCount: nextPlayerCount,
    ...(patch.teams ? { teams: patch.teams } : {}),
    hasPreplayChanges,
  }
}

export const gameSetupOf = ({
  startingLife,
  lifeStep,
  ruleset,
  deckRequired,
  game,
  system,
  format,
  variant,
  modeSetup,
  layout,
  lifeEditing,
  matchBestOf,
  firstPlayerMode,
  freeMulligans,
}: Doc<"games">): GameSetup => ({
  startingLife,
  lifeStep,
  ruleset,
  deckRequired,
  game,
  system,
  format,
  variant,
  modeSetup,
  layout,
  lifeEditing,
  matchBestOf,
  firstPlayerMode,
  freeMulligans,
})

export async function insertGame(
  ctx: MutationCtx,
  setup: GameSetup,
  row: Omit<WithoutSystemFields<Doc<"games">>, GameSetupField>,
) {
  return await ctx.db.insert("games", { ...row, ...setup })
}
