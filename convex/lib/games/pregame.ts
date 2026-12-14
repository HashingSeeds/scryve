import { ConvexError, v, type Infer } from "convex/values"

import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { openHostedMatch } from "../../matches"
import {
  appearanceIsTaken,
  isProMarkShape,
  PLAYER_COLOR_CHOICES,
  resolveAppearance,
  resolvePlayerAppearances,
  type PlayerMarkShape,
} from "../appearance"
import {
  isGameHost,
  requireGameActor,
  requireGameHost,
  requireGameSeatOwner,
  requireHost,
  requireSeatOwner,
  type GameHostActor,
} from "../auth"
import { pinnedDeck } from "../deckKeys"
import { deckHasPartners, deckStartingValue } from "../deckStartingValue"
import { limitGameRate, limitGameWriteForActor } from "../gameRateLimits"
import { commanderLethalDamage, controlsSeat } from "../gameRules"
import { gameWriteError } from "../gameWriteErrors"
import { canSetMatchBestOf } from "../matchResults"
import { isMulliganCount, mulliganHandSize } from "../mulligans"
import { nameFailsGate } from "../nameFilter"
import { assertDeckLabel, deckLabelValidator } from "../opponentDecks"
import {
  assertAllowedColor,
  assertAllowedShape,
  assertDisplayName,
  assertInviteToken,
  assertManualCodeCandidates,
  assertPlayerCount,
  clientSeesSeats,
  INVITE_LIFETIME_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
} from "../policy"
import { attachesDecks, systemDefinition } from "../systems"
import { ARCHENEMY_LIFE, modeGameFields, startModes } from "../tableModes"
import { isTeamVariant } from "../teamVariants"
import { TREACHERY_SEATS_MESSAGE } from "../treachery"
import { pairedTeams } from "../twoHeadedGiant"
import { mutationHandler } from "./handlers"
import {
  activeSetupValidator,
  hasGamePlayed,
  resolveActiveSetup,
  teamGroupsForSeats,
  type ActiveSetupPatch,
} from "./setup"
import {
  MAX_PLAYERS_PER_GAME_READ,
  NO_SEAT_DECK,
  allocateInvite,
  appearanceOf,
  assertDeckRequirementSupported,
  assertDeviceId,
  assertVariantSeats,
  connectedMarkShapes,
  currentUsableInvite,
  deckSelectionIsPlayable,
  gameByPublicId,
  gameDeckRules,
  holdsSeatOnDevice,
  lifeEditingFor,
  lobbyTeammate,
  playersForGame,
  proMarkFor,
  rolesFor,
  seatLabelFor,
  sharedSeatKey,
  takenAppearances,
  totalEventCount,
} from "./shared"

function appearanceTaken() {
  return new ConvexError({
    code: "appearance_taken",
    message: "Another player already claimed that color or shape",
  })
}

async function requireProMark(ctx: MutationCtx, user: Doc<"users">, proShape: string) {
  if (!isProMarkShape(proShape)) throw new Error("Choose an available player shape")
  const mark = await proMarkFor(ctx, user, proShape)
  if (!mark) throw new ConvexError({ code: "pro_required", message: "Pro marks need Scryve Pro" })
  return mark
}

const seatTeams = (game: Doc<"games">, seats: number[]) =>
  isTeamVariant(game.variant) ? pairedTeams([...seats].sort((a, b) => a - b)) : []

export const setMyAppearance = mutationHandler({
  args: {
    publicId: v.string(),
    seat: v.number(),
    color: v.string(),
    shape: v.string(),
    // why: installed clients omit it, which must leave the seat's Pro mark as it is.
    proShape: v.optional(v.union(v.string(), v.null())),
    keepColor: v.optional(v.boolean()),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertAllowedColor(args.color)
    const game = await gameByPublicId(ctx, args.publicId)
    assertAllowedShape(args.shape, connectedMarkShapes(game.playerCount))
    if (game.status !== "lobby")
      throw new ConvexError({
        code: "game_not_lobby",
        message: "Appearance can only change in a lobby",
      })
    const actor = await requireGameSeatOwner(ctx, game._id, args.seat, args.guestToken)
    const { player } = actor
    await limitGameWriteForActor(ctx, actor)
    const players = await playersForGame(ctx, game._id)
    const requested = {
      color: (args.keepColor ? player.color : args.color).toUpperCase(),
      shape: args.shape as PlayerMarkShape,
    }
    const teammate = lobbyTeammate(game, players, player.seat)
    if (appearanceIsTaken(takenAppearances(players, player._id, teammate), requested))
      throw appearanceTaken()
    const proMark =
      typeof args.proShape === "string"
        ? actor.kind === "user"
          ? { foil: undefined, ...(await requireProMark(ctx, actor.user, args.proShape)) }
          : (() => {
              throw new ConvexError({ code: "pro_required", message: "Pro marks need Scryve Pro" })
            })()
        : args.proShape === null
          ? { proShape: undefined, foil: undefined }
          : {}
    if (
      proMark.proShape &&
      players.some((other) => other._id !== player._id && other.proShape === proMark.proShape)
    )
      throw appearanceTaken()
    await ctx.db.patch(player._id, { color: requested.color, shape: requested.shape, ...proMark })
    if (teammate && teammate.color !== requested.color)
      await ctx.db.patch(teammate._id, { color: requested.color })
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
    return requested
  },
})

export const updateLobbySettings = mutationHandler({
  args: {
    publicId: v.string(),
    playerCount: v.optional(v.number()),
    deckRequired: v.optional(v.boolean()),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const host = await requireGameHost(ctx, game, args.guestToken)
    await limitGameWriteForActor(ctx, host)
    if (game.status !== "lobby")
      throw new ConvexError({
        code: "lobby_settings_not_allowed",
        message: "Lobby settings can only change in a lobby",
      })
    const system = gameDeckRules(game)[0]
    const requestedDeckRequired = host.kind === "guest" ? false : args.deckRequired
    assertDeckRequirementSupported(system, requestedDeckRequired)
    const deckRequired = attachesDecks(system) ? requestedDeckRequired : undefined
    if (args.playerCount !== undefined) {
      try {
        assertPlayerCount(args.playerCount)
      } catch (error) {
        throw new ConvexError({
          code: "invalid_player_count",
          message: error instanceof Error ? error.message : "Choose a valid seat count",
        })
      }
      if (game.variant !== undefined) {
        try {
          assertVariantSeats(game.variant, args.playerCount)
        } catch (error) {
          throw new ConvexError({
            code: "invalid_player_count",
            message: error instanceof Error ? error.message : TREACHERY_SEATS_MESSAGE,
          })
        }
      }
      const players = await playersForGame(ctx, game._id)
      const playerCount = args.playerCount
      if (players.some((player) => !clientSeesSeats(playerCount, player.maxSeats)))
        throw new ConvexError({
          code: "seat_limit",
          message: "A player needs to update Scryve before this game can have more seats",
        })
      if (args.playerCount < Math.max(...players.map((player) => player.seat)))
        throw new ConvexError({
          code: "occupied_seat",
          message: "Player count cannot remove an occupied seat",
        })
    }
    await ctx.db.patch(game._id, {
      ...(args.playerCount === undefined ? {} : { playerCount: args.playerCount }),
      ...(deckRequired === undefined ? {} : { deckRequired }),
      updatedAt: Date.now(),
    })
    return {
      playerCount: args.playerCount ?? game.playerCount,
      deckRequired: attachesDecks(system) && (deckRequired ?? game.deckRequired ?? false),
    }
  },
})

export const setupInviteValidator = v.object({
  token: v.string(),
  manualCodeCandidates: v.array(v.string()),
})

export async function applyActiveGameSetup(
  ctx: MutationCtx,
  game: Doc<"games">,
  host: GameHostActor,
  setupPatch: ActiveSetupPatch,
  invite?: Infer<typeof setupInviteValidator>,
) {
  await limitGameWriteForActor(ctx, host)
  if (game.status !== "active")
    throw new ConvexError({
      code: "game_not_active",
      message: "Only an active game can update setup",
    })
  const players = (await playersForGame(ctx, game._id)).sort((a, b) => a.seat - b.seat)
  const { setup, playerCount, teams, hasPreplayChanges } = await resolveActiveSetup(
    ctx,
    game,
    players,
    setupPatch,
  )
  const match = game.matchId ? await ctx.db.get(game.matchId) : null
  const activeMatch = match?.source === "connected" && match.status === "active" ? match : null
  if (hasPreplayChanges && (hasGamePlayed(game, players) || (game.matchGameNumber ?? 1) > 1))
    throw new ConvexError({
      code: "game_already_started",
      message: "Setup changes apply next game once play begins",
    })

  if (setupPatch.matchBestOf !== undefined) {
    const currentMatch = activeMatch
      ? {
          bestOf: activeMatch.bestOf,
          gameNumber: game.matchGameNumber ?? 1,
          wins: activeMatch.seats.map((seat) => seat.gamesWon ?? 0),
        }
      : undefined
    const targetMatch = setupPatch.matchBestOf ?? undefined
    if (!canSetMatchBestOf(targetMatch, currentMatch))
      throw new ConvexError({
        code: "invalid_match_change",
        message: "Cannot lower the match length past games already played",
      })
  }

  const now = Date.now()
  let currentPlayers = players

  if (hasPreplayChanges) {
    const shapes = connectedMarkShapes(playerCount)
    let deletedEvents = 0
    if (playerCount < currentPlayers.length) {
      for (const player of currentPlayers) {
        if (player.seat > playerCount) {
          deletedEvents += player.eventCount ?? 0
          await ctx.db.delete(player._id)
        }
      }
      currentPlayers = currentPlayers.filter((player) => player.seat <= playerCount)
    } else if (playerCount > currentPlayers.length) {
      const taken = currentPlayers.map(appearanceOf)
      const added: Doc<"gamePlayers">[] = []
      for (let seat = currentPlayers.length + 1; seat <= playerCount; seat += 1) {
        const preferred = {
          color: PLAYER_COLOR_CHOICES[(seat - 1) % PLAYER_COLOR_CHOICES.length],
        }
        const appearance = resolveAppearance({ preferred, taken, seat, shapes })
        taken.push(appearance)
        const seatId = await ctx.db.insert("gamePlayers", {
          gameId: game._id,
          seat,
          displayName: seatLabelFor({ seat }),
          color: appearance.color,
          shape: appearance.shape,
          currentLife: setup.startingLife,
          eventCount: 0,
          resumable: true,
          joinedAt: now,
        })
        added.push((await ctx.db.get(seatId))!)
      }
      currentPlayers = [...currentPlayers, ...added]
      if (!(await currentUsableInvite(ctx, game, now)) && invite) {
        assertInviteToken(invite.token)
        assertManualCodeCandidates(invite.manualCodeCandidates)
        const manualCode = await allocateInvite(ctx, invite.token, invite.manualCodeCandidates)
        const invitationId = await ctx.db.insert("invitations", {
          gameId: game._id,
          token: invite.token,
          manualCode,
          expiresAt: now + INVITE_LIFETIME_MS,
          createdAt: now,
        })
        await ctx.db.patch(game._id, { currentInvitationId: invitationId })
      }
    }

    const seatIds = currentPlayers.map((player) => player._id)
    const teamGroups = isTeamVariant(setup.variant) ? teamGroupsForSeats(seatIds, teams) : undefined
    const started = setup.modeSetup ? startModes(setup.modeSetup, seatIds) : undefined
    const modeFields = started
      ? modeGameFields(started, now, `setup_modes_${now}`)
      : { modes: undefined, turnGroups: undefined }
    const nextTurnGroups = teamGroups ?? modeFields.turnGroups
    const nextGameSnapshot = { ...game, ...setup, playerCount }
    const roles = rolesFor(nextGameSnapshot, currentPlayers.length)
    const decks = attachesDecks(gameDeckRules(nextGameSnapshot)[0])
    const teamColorByPlayer = new Map<Id<"gamePlayers">, string>()
    if (teamGroups) {
      for (const group of teamGroups) {
        const lead = currentPlayers.find((player) => player._id === group[0])
        if (lead) {
          for (const memberId of group) teamColorByPlayer.set(memberId, lead.color)
        }
      }
    }
    const systemOrFormatChanged =
      setup.system !== (game.system ?? game.game) ||
      setup.format !== game.format ||
      setup.ruleset !== game.ruleset

    for (const [index, player] of currentPlayers.entries()) {
      const deckPlayable =
        decks &&
        player.deckVersionId !== undefined &&
        (await deckSelectionIsPlayable(ctx, player.deckVersionId, nextGameSnapshot))
      const keepSharedDeck = decks && !systemOrFormatChanged && sharedSeatKey(player) !== undefined
      const keepDeckLabel = decks && !systemOrFormatChanged && player.deckLabel !== undefined
      const deckLife = isTeamVariant(setup.variant)
        ? undefined
        : keepSharedDeck
          ? player.startingLife
          : deckPlayable && player.deckVersionId
            ? await deckStartingValue(ctx, player.deckVersionId, ...gameDeckRules(nextGameSnapshot))
            : undefined
      const deckPartners =
        !decks || (!deckPlayable && !keepSharedDeck)
          ? undefined
          : keepSharedDeck
            ? player.deckPartners
            : player.deckVersionId
              ? (await deckHasPartners(
                  ctx,
                  player.deckVersionId,
                  ...gameDeckRules(nextGameSnapshot),
                )) || undefined
              : undefined
      const isArchenemy = started?.archenemyId === player._id
      const nextLife = isArchenemy ? ARCHENEMY_LIFE : (deckLife ?? setup.startingLife)
      const nextSeatStarting = isArchenemy ? ARCHENEMY_LIFE : deckLife
      const teamColor = teamColorByPlayer.get(player._id)
      await ctx.db.patch(player._id, {
        ...(teamColor && teamColor !== player.color ? { color: teamColor } : {}),
        ...(!decks || (!deckPlayable && !keepSharedDeck)
          ? keepDeckLabel
            ? { ...NO_SEAT_DECK, deckLabel: player.deckLabel }
            : NO_SEAT_DECK
          : { deckPartners }),
        ...(systemOrFormatChanged || isTeamVariant(setup.variant) ? { partners: undefined } : {}),
        startingLife: nextSeatStarting,
        currentLife: nextLife,
        role: roles?.[index]?.role,
        roleRevealed: roles?.[index]?.roleRevealed,
      })
    }

    const clearedFirst =
      setupPatch.firstPlayerMode === null ||
      (setup.firstPlayerMode === undefined && setupPatch.firstPlayerMode !== undefined)
    const survivingIds = new Set(seatIds)
    const firstPlayerGone =
      game.firstPlayerId !== undefined && !survivingIds.has(game.firstPlayerId)
    const chooserGone =
      game.firstChooser !== undefined && !survivingIds.has(game.firstChooser.playerId)
    const archenemyRemoved = game.modeSetup?.archenemy !== undefined && !started?.archenemyId
    const archenemyChangedFirst = Boolean(started?.archenemyId) || archenemyRemoved
    const rollsInvalid =
      clearedFirst ||
      archenemyChangedFirst ||
      (game.firstRolls !== undefined &&
        Object.keys(game.firstRolls).some((id) => !survivingIds.has(id as Id<"gamePlayers">)))
    const waitingTurnInvalid =
      game.turn?.waiting === true &&
      (clearedFirst ||
        !survivingIds.has(game.turn.playerId as Id<"gamePlayers">) ||
        (started?.archenemyId !== undefined && game.turn.playerId !== started.archenemyId) ||
        archenemyRemoved)
    const nextTurnPatch = started?.archenemyId
      ? { turn: modeFields.turn }
      : waitingTurnInvalid
        ? { turn: undefined }
        : {}
    const nextTurn = "turn" in nextTurnPatch ? nextTurnPatch.turn : game.turn
    const nextEventSequence = (game.eventSequence ?? 0) + deletedEvents
    const nextTotalEvents = totalEventCount(
      { ...game, eventSequence: nextEventSequence },
      currentPlayers,
    )
    const nextTurnSetupWrites = nextTurn?.number === 1 && nextTurn.waiting === true ? 1 : 0
    const nextPreplayEventCount = Math.max(0, nextTotalEvents - nextTurnSetupWrites)
    const nextFirstPlayerPatch = started?.archenemyId
      ? { firstPlayerId: started.archenemyId as Id<"gamePlayers"> }
      : clearedFirst || firstPlayerGone || archenemyRemoved
        ? { firstPlayerId: undefined }
        : {}
    await ctx.db.patch(game._id, {
      ...setup,
      playerCount,
      modes: modeFields.modes,
      turnGroups: nextTurnGroups,
      ...nextTurnPatch,
      ...nextFirstPlayerPatch,
      ...(deletedEvents > 0 ? { eventSequence: nextEventSequence } : {}),
      ...(nextPreplayEventCount > 0
        ? { preplayEventCount: nextPreplayEventCount }
        : game.preplayEventCount !== undefined
          ? { preplayEventCount: undefined }
          : {}),
      ...(clearedFirst || chooserGone || archenemyChangedFirst ? { firstChooser: undefined } : {}),
      ...(rollsInvalid ? { firstRolls: undefined } : {}),
      ...(setupPatch.firstPlayerMode !== undefined || archenemyChangedFirst
        ? { firstPlayerSkipped: undefined }
        : {}),
      updatedAt: now,
    })
  }

  const refreshed = (await ctx.db.get(game._id))!
  if (setupPatch.matchBestOf !== undefined) {
    const targetMatch = setupPatch.matchBestOf ?? undefined
    if (targetMatch === undefined) {
      if (activeMatch) await ctx.db.patch(activeMatch._id, { status: "abandoned", updatedAt: now })
      await ctx.db.patch(game._id, {
        matchBestOf: undefined,
        matchId: undefined,
        matchGameNumber: undefined,
        updatedAt: now,
      })
    } else if (activeMatch) {
      await ctx.db.patch(activeMatch._id, { bestOf: targetMatch, updatedAt: now })
      await ctx.db.patch(game._id, { matchBestOf: targetMatch, updatedAt: now })
    } else {
      await openHostedMatch(ctx, refreshed, currentPlayers, targetMatch)
    }
  }

  if (hasPreplayChanges && activeMatch && setupPatch.matchBestOf !== null) {
    const latestPlayers = (await playersForGame(ctx, game._id)).sort((a, b) => a.seat - b.seat)
    await ctx.db.patch(activeMatch._id, {
      system: refreshed.system,
      format: refreshed.format,
      seats: latestPlayers.map((player) => ({
        seat: player.seat,
        displayName: player.displayName,
        ...(player.userId ? { userId: player.userId } : {}),
      })),
      updatedAt: now,
    })
  }
}

export const updateGameSetup = mutationHandler({
  args: {
    publicId: v.string(),
    setup: activeSetupValidator,
    invite: v.optional(setupInviteValidator),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const host = await requireGameHost(ctx, game, args.guestToken)
    await applyActiveGameSetup(ctx, game, host, args.setup, args.invite)
    return { publicId: game.publicId }
  },
})

export const swapLobbySeats = mutationHandler({
  args: {
    publicId: v.string(),
    first: v.number(),
    second: v.number(),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const host = await requireGameHost(ctx, game, args.guestToken)
    await limitGameWriteForActor(ctx, host)
    if (game.status !== "lobby")
      throw new ConvexError({
        code: "lobby_settings_not_allowed",
        message: "Seats can only change in a lobby",
      })
    const seats = [args.first, args.second]
    if (
      args.first === args.second ||
      seats.some((seat) => !Number.isInteger(seat) || seat < 1 || seat > game.playerCount)
    )
      throw new ConvexError({ code: "invalid_seat", message: "Choose two different seats" })
    const players = await playersForGame(ctx, game._id)
    for (const player of players) {
      if (player.seat === args.first) await ctx.db.patch(player._id, { seat: args.second })
      else if (player.seat === args.second) await ctx.db.patch(player._id, { seat: args.first })
    }
    if (isTeamVariant(game.variant)) await keepTeamColors(ctx, game, players, args)
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
    return null
  },
})

async function keepTeamColors(
  ctx: MutationCtx,
  game: Doc<"games">,
  players: Doc<"gamePlayers">[],
  { first, second }: { first: number; second: number },
) {
  const [atFirst, atSecond] = [first, second].map((seat) =>
    players.find((player) => player.seat === seat),
  )
  if (atFirst && atSecond) {
    await ctx.db.patch(atFirst._id, { color: atSecond.color })
    await ctx.db.patch(atSecond._id, { color: atFirst.color })
    return
  }
  const mover = atFirst ?? atSecond
  if (!mover) return
  const seat = mover === atFirst ? second : first
  const seated = players.map((player) => (player._id === mover._id ? { ...player, seat } : player))
  const teammate = lobbyTeammate(game, seated, seat)
  const { color } = resolveAppearance({
    preferred: { color: teammate?.color ?? mover.color, shape: appearanceOf(mover).shape },
    taken: takenAppearances(seated, mover._id, teammate),
    seat,
    shapes: connectedMarkShapes(game.playerCount),
  })
  if (color !== mover.color) await ctx.db.patch(mover._id, { color })
}

export const startGame = mutationHandler({
  args: { publicId: v.string(), guestToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    await requireGameHost(ctx, game, args.guestToken)
    if (game.status !== "lobby")
      throw new ConvexError({ code: "game_not_lobby", message: "Only a lobby can be started" })
    const players = await playersForGame(ctx, game._id)
    if (
      players.length < MIN_PLAYERS ||
      players.length > MAX_PLAYERS ||
      players.length !== game.playerCount
    )
      throw new ConvexError({
        code: "seats_unclaimed",
        message: "All configured seats must be claimed before starting",
      })
    const decks = attachesDecks(gameDeckRules(game)[0])
    if (decks && game.deckRequired === true) {
      for (const player of players) {
        if (
          !sharedSeatKey(player) &&
          (player.deckVersionId === undefined ||
            !(await deckSelectionIsPlayable(ctx, player.deckVersionId, game)))
        )
          throw new ConvexError({
            code: "deck_required",
            message: "Every occupied seat must choose a deck before starting",
          })
      }
    }
    const roles = rolesFor(game, players.length)
    const now = Date.now()
    const started = startModes(
      game.modeSetup,
      [...players].sort((a, b) => a.seat - b.seat).map((player) => player._id),
    )
    await ctx.db.patch(game._id, {
      status: "active",
      startedAt: now,
      updatedAt: now,
      ...lifeEditingFor(players),
      ...modeGameFields(started, now, `archenemy_${game.publicId}`),
      ...(isTeamVariant(game.variant)
        ? {
            turnGroups: pairedTeams(
              [...players].sort((a, b) => a.seat - b.seat).map(({ _id }) => _id),
            ),
          }
        : {}),
    })
    for (const [index, player] of resolvePlayerAppearances(
      players.map((seat) => (decks ? seat : { ...seat, ...NO_SEAT_DECK })),
      connectedMarkShapes(players.length),
      seatTeams(
        game,
        players.map(({ seat }) => seat),
      ),
    ).entries()) {
      const invalidSinceSelection =
        player.deckVersionId !== undefined &&
        !(await deckSelectionIsPlayable(ctx, player.deckVersionId, game))
      const deckLife = isTeamVariant(game.variant)
        ? undefined
        : sharedSeatKey(player)
          ? player.startingLife
          : player.deckVersionId && !invalidSinceSelection
            ? await deckStartingValue(ctx, player.deckVersionId, ...gameDeckRules(game))
            : undefined
      const deckPartners =
        !decks || invalidSinceSelection
          ? false
          : sharedSeatKey(player)
            ? Boolean(player.deckPartners)
            : player.deckVersionId
              ? await deckHasPartners(ctx, player.deckVersionId, ...gameDeckRules(game))
              : false
      await ctx.db.patch(player._id, {
        resumable: true,
        color: player.color,
        shape: player.shape,
        ...(decks ? {} : NO_SEAT_DECK),
        ...(invalidSinceSelection
          ? {
              deckVersionId: undefined,
              deckKey: undefined,
              deckFingerprint: undefined,
              deckPartners: undefined,
            }
          : player.deckVersionId
            ? await pinnedDeck(ctx, player.deckVersionId)
            : {}),
        deckPartners: deckPartners || undefined,
        ...(deckLife === undefined ? {} : { currentLife: deckLife, startingLife: deckLife }),
        ...(started.archenemyId === player._id
          ? { currentLife: ARCHENEMY_LIFE, startingLife: ARCHENEMY_LIFE }
          : {}),
        ...roles?.[index],
      })
    }
    if (game.matchBestOf) await openHostedMatch(ctx, game, players, game.matchBestOf)
    return { publicId: game.publicId }
  },
})

export const revealMyRole = mutationHandler({
  args: { publicId: v.string(), deviceId: v.string(), guestToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    assertDeviceId(args.deviceId)
    const game = await gameByPublicId(ctx, args.publicId)
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    const player =
      actor.kind === "user"
        ? (
            await ctx.db
              .query("gamePlayers")
              .withIndex("by_game_user", (q) =>
                q.eq("gameId", game._id).eq("userId", actor.user._id),
              )
              .take(MAX_PLAYERS_PER_GAME_READ)
          ).find((seat) => holdsSeatOnDevice(seat, actor.user._id, args.deviceId))
        : actor.player.deviceId === undefined || actor.player.deviceId === args.deviceId
          ? actor.player
          : undefined
    if (!player) throw gameWriteError("game_membership_required", "Game membership required")
    if (player.role === undefined)
      throw new ConvexError({ code: "no_hidden_roles", message: "This game has no hidden roles" })
    if (player.roleRevealed !== true) {
      await limitGameWriteForActor(ctx, actor)
      if (game.status !== "active") throw gameWriteError("game_not_active", "Game is not active")
      await ctx.db.patch(player._id, { roleRevealed: true })
    }
    return { role: player.role }
  },
})

export const noteAnySeatSupport = mutationHandler({
  args: {
    publicId: v.string(),
    deviceId: v.optional(v.string()),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.deviceId) assertDeviceId(args.deviceId)
    const game = await gameByPublicId(ctx, args.publicId)
    if (game.status !== "lobby") return
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    const seats =
      actor.kind === "user"
        ? await ctx.db
            .query("gamePlayers")
            .withIndex("by_game_user", (q) => q.eq("gameId", game._id).eq("userId", actor.user._id))
            .take(MAX_PLAYERS_PER_GAME_READ)
        : [actor.player]
    const behind = seats.filter(
      (seat) =>
        !seat.editsAnySeat && (seat.deviceId === undefined || seat.deviceId === args.deviceId),
    )
    if (behind.length === 0) return
    await limitGameWriteForActor(ctx, actor)
    for (const seat of behind) await ctx.db.patch(seat._id, { editsAnySeat: true })
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
  },
})

export const updateMySeat = mutationHandler({
  args: {
    publicId: v.string(),
    seat: v.number(),
    displayName: v.string(),
    color: v.string(),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    if (game.status !== "lobby")
      throw new ConvexError({
        code: "game_not_lobby",
        message: "Seat metadata can only change in the lobby",
      })
    const actor = await requireGameSeatOwner(ctx, game._id, args.seat, args.guestToken)
    const { player } = actor
    await limitGameWriteForActor(ctx, actor)
    const displayName = assertDisplayName(args.displayName)
    if (actor.kind === "guest" && nameFailsGate(displayName))
      throw new ConvexError({
        code: "display_name_not_allowed",
        message: "Choose a different display name",
      })
    assertAllowedColor(args.color)
    const color = args.color.toUpperCase()
    if (color !== player.color.toUpperCase()) {
      const players = await playersForGame(ctx, game._id)
      if (players.some((other) => other._id !== player._id && other.color.toUpperCase() === color))
        throw appearanceTaken()
    }
    await ctx.db.patch(player._id, { displayName, color })
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
  },
})

/** why: every device may tap at once, so the first call decides and later ones return what it decided. */
export const rollFirstPlayer = mutationHandler({
  args: { publicId: v.string(), guestToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    await limitGameWriteForActor(ctx, actor)
    if (game.status !== "active" || game.firstPlayerMode !== "roll")
      throw gameWriteError("game_not_active", "This game doesn't roll for first player")
    if (game.firstPlayerId || game.firstChooser || game.firstPlayerSkipped) return
    const seats = (await playersForGame(ctx, game._id)).map((player) => player._id)
    const rules = systemDefinition(game.system ?? game.game)?.firstPlayer
    if (rules?.twoPlayerCoinFlip && seats.length === 2) {
      const winner = seats[Math.floor(Math.random() * 2)]
      await ctx.db.patch(game._id, {
        firstChooser: { playerId: winner, reason: "flip" },
        updatedAt: Date.now(),
      })
      return
    }
    const sides = Number((rules?.die ?? "d20").slice(1))
    const rolls = rollOff(seats, sides)
    const winner = seats.reduce((best, seat) => (rolls[seat] > rolls[best] ? seat : best))
    await ctx.db.patch(game._id, {
      firstRolls: rolls,
      ...(rules?.winnerChooses
        ? { firstChooser: { playerId: winner, reason: "roll" as const } }
        : { firstPlayerId: winner }),
      updatedAt: Date.now(),
    })
  },
})

function rollOff(seats: readonly Id<"gamePlayers">[], sides: number) {
  for (;;) {
    const rolls = Object.fromEntries(
      seats.map((seat) => [seat, Math.floor(Math.random() * sides) + 1]),
    )
    const high = Math.max(...Object.values(rolls))
    if (Object.values(rolls).filter((roll) => roll === high).length === 1) return rolls
  }
}

export const chooseFirstPlayer = mutationHandler({
  args: {
    publicId: v.string(),
    playerId: v.id("gamePlayers"),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    await limitGameWriteForActor(ctx, actor)
    if (game.status !== "active") throw gameWriteError("game_not_active", "The game isn't active")
    if (game.firstPlayerId || game.firstPlayerSkipped) return
    const players = await playersForGame(ctx, game._id)
    if (!players.some((seat) => seat._id === args.playerId))
      throw new Error("That player isn't in this game")
    const chooser =
      game.firstChooser && players.find((seat) => seat._id === game.firstChooser!.playerId)
    if (chooser) {
      const decides =
        chooser.userId !== undefined
          ? actor.kind === "user" && chooser.userId === actor.user._id
          : chooser.guestTokenHash !== undefined
            ? actor.kind === "guest" && chooser._id === actor.player._id
            : isGameHost(game, actor)
      if (!decides)
        throw gameWriteError("seat_owner_required", "That player chooses who goes first")
    } else if (game.firstPlayerMode !== "pick")
      throw gameWriteError("game_not_active", "This game doesn't pick a first player")
    await ctx.db.patch(game._id, {
      firstPlayerId: args.playerId,
      firstChooser: undefined,
      updatedAt: Date.now(),
    })
  },
})

/** why: every device may tap Skip or Roll at once; persisting Skip on the game stops late rolls or picks from stranding a seat waiting on a chooser. */
export const skipFirstPlayer = mutationHandler({
  args: { publicId: v.string(), guestToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    await limitGameWriteForActor(ctx, actor)
    if (game.status !== "active") throw gameWriteError("game_not_active", "The game isn't active")
    if (game.firstPlayerId || game.firstPlayerSkipped) return
    if (game.firstChooser) {
      const players = await playersForGame(ctx, game._id)
      const chooser = players.find((seat) => seat._id === game.firstChooser!.playerId)
      if (chooser) {
        const decides =
          chooser.userId !== undefined
            ? actor.kind === "user" && chooser.userId === actor.user._id
            : chooser.guestTokenHash !== undefined
              ? actor.kind === "guest" && chooser._id === actor.player._id
              : isGameHost(game, actor)
        if (!decides)
          throw gameWriteError("seat_owner_required", "That player chooses who goes first")
      }
    } else if (!game.firstPlayerMode) {
      return
    }
    await ctx.db.patch(game._id, {
      firstPlayerSkipped: true,
      firstChooser: undefined,
      firstRolls: undefined,
      updatedAt: Date.now(),
    })
  },
})

export const keepHand = mutationHandler({
  args: { publicId: v.string(), seat: v.number(), mulligans: v.number() },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const { user, player } = await requireSeatOwner(ctx, game._id, args.seat)
    await limitGameRate(ctx, "gameWrite", user._id)
    const handSize = mulliganHandSize(game.system ?? game.game)
    if (
      game.status !== "active" ||
      !game.freeMulligans ||
      handSize === undefined ||
      !(player.deckVersionId || player.deckKey) ||
      !isMulliganCount(args.mulligans, game.freeMulligans, handSize)
    )
      throw gameWriteError("game_not_active", "This seat doesn't track mulligans")
    if (player.mulligans !== undefined) return
    await ctx.db.patch(player._id, { mulligans: args.mulligans })
  },
})

export const labelGuestSeatDeck = mutationHandler({
  args: {
    publicId: v.string(),
    seat: v.number(),
    deckLabel: v.union(deckLabelValidator, v.null()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const user = await requireHost(ctx, game)
    if (game.status !== "lobby" && game.status !== "active")
      throw new ConvexError({
        code: "game_ended",
        message: "Only a lobby or an active game can label a seat",
      })
    await limitGameRate(ctx, "gameWrite", user._id)
    const player = (await playersForGame(ctx, game._id)).find(({ seat }) => seat === args.seat)
    if (!player || player.userId)
      throw new ConvexError({
        code: "guest_seat_required",
        message: "Only a guest seat can be labeled",
      })
    const [system] = gameDeckRules(game)
    await ctx.db.patch(player._id, {
      deckLabel: attachesDecks(system)
        ? await assertDeckLabel(ctx, system, args.deckLabel ?? undefined)
        : undefined,
    })
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
    return null
  },
})

export const setSeatPartners = mutationHandler({
  args: {
    publicId: v.string(),
    seat: v.number(),
    partners: v.boolean(),
    deviceId: v.string(),
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertDeviceId(args.deviceId)
    const game = await gameByPublicId(ctx, args.publicId)
    const actor = await requireGameActor(ctx, game._id, args.guestToken)
    await limitGameWriteForActor(ctx, actor)
    if (game.status !== "active") throw gameWriteError("game_not_active", "Game is not active")
    if (commanderLethalDamage(...gameDeckRules(game)) === undefined || isTeamVariant(game.variant))
      throw new ConvexError({
        code: "partners_not_supported",
        message: "Partners are only available in non-team commander games",
      })
    const player = (await playersForGame(ctx, game._id)).find((seat) => seat.seat === args.seat)
    if (!player) throw gameWriteError("seat_owner_required", "Seat-owner permission required")
    const controls = controlsSeat(
      { ...player, id: player._id },
      {
        userId: actor.kind === "user" ? actor.user._id : undefined,
        playerId: actor.kind === "guest" ? actor.player._id : undefined,
        deviceId: args.deviceId,
        isHost: isGameHost(game, actor),
      },
    )
    if (!controls && game.lifeEditing !== "anyone")
      throw gameWriteError("seat_owner_required", "Seat-owner permission required")
    if (player.deckPartners) return null
    const next = args.partners || undefined
    if (player.partners === next) return null
    await ctx.db.patch(player._id, { partners: next })
    await ctx.db.patch(game._id, { updatedAt: Date.now() })
    return null
  },
})
