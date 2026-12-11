import {
  createLocalGame,
  MAX_PLAYERS,
  meSeatOf,
  PLAYER_COLORS,
  teamSeats,
  validatePlayerNames,
} from "@/features/game/domain"
import { gameTypeId, type GameType } from "@/features/game/gameTypes"
import type { LocalGameAccountInput, LocalSettings } from "@/features/game/localPersistence"
import { localGamePhase } from "@/features/game/localSession"
import {
  defaultConnectedLayout,
  playerGridLayoutForCount,
  type PlayerGridLayoutVariant,
} from "@/features/game/playerLayouts"
import {
  defaultStartingLife,
  lifePresets,
  playSystemFormat,
  playSystemRules,
  type PlaySystemId,
} from "@/features/game/playSystems"
import type { LocalSetup, RecentSetup } from "@/features/game/recentSetups"
import { defaultRoundClockMinutes, type RoundClockSetup } from "@/features/game/roundClock"
import { teamColors } from "@/features/game/teams"
import type { LocalGame } from "@/features/game/types"
import { modeChoicesOf, modeSetupOf, type ModeChoices } from "@/features/modes/ModeSetupFields"
import type { SelectedDeck } from "@/features/stats/deckChoices"
import { translate } from "@/i18n/translate"

import {
  LOCAL_MARK_SHAPES,
  PLAYER_COLOR_CHOICES,
  PLAYER_MARK_SHAPES,
  PRO_MARK_SHAPES,
  resolveAppearance,
  shapeForSeat,
  withoutProMarks,
  type PlayerAppearance,
} from "../../../convex/lib/appearance"
import { isCommanderFormat } from "../../../convex/lib/gameRules"
import type { MatchBestOf } from "../../../convex/lib/matchResults"
import { identitySection, systemDefinition } from "../../../convex/lib/systems"
import { ARCHENEMY_MIN_SEATS } from "../../../convex/lib/tableModes"
import { isTeamPlayerCount, isTeamVariant, TWO_VS_TWO } from "../../../convex/lib/teamVariants"
import { isTreacheryPlayerCount, type GameVariant } from "../../../convex/lib/treachery"
import {
  defaultTeamLife,
  isValidTeams,
  pairedTeams,
  teamLifePresets,
} from "../../../convex/lib/twoHeadedGiant"

export const CLOCK_MODES = [
  { id: "off", labelTx: "play:newGame.clockOff" },
  { id: "countdown", labelTx: "play:newGame.clockCountdown" },
  { id: "stopwatch", labelTx: "play:newGame.clockStopwatch" },
] as const
type ClockMode = (typeof CLOCK_MODES)[number]["id"]

export const VARIANT_MIN_SEATS = 4

/**
 * why: what a change does to the board, decided here once.
 * `nextGame` needs a new board, so once play begins it waits for the current game to settle.
 * `board` changes the board as it stands, so a finished board, which no longer changes, has none.
 * `preference` is a saved choice that applies at once.
 * `beforePlay` is a saved choice only a board before play reads, so once a game is in play it has none.
 */
export const SETTING_KINDS = {
  gameType: "nextGame",
  players: "nextGame",
  startingLife: "nextGame",
  teams: "nextGame",
  modes: "nextGame",
  match: "board",
  clock: "nextGame",
  layout: "board",
  turns: "preference",
  firstPlayer: "beforePlay",
} as const satisfies Record<string, "nextGame" | "board" | "preference" | "beforePlay">

export type GameSetting = keyof typeof SETTING_KINDS

export interface GameDraft {
  system: PlaySystemId | undefined
  format: string | undefined
  startingLife: number
  playerCount: number
  chosenLayout: PlayerGridLayoutVariant | undefined
  names: readonly string[]
  appearances: readonly PlayerAppearance[]
  treacheryChosen: boolean
  archenemyChosen: boolean
  modeChoices: ModeChoices
  teamsChosen: boolean
  teamDraft: readonly (readonly number[])[]
  teamColorDraft: readonly (string | undefined)[]
  meSeat: number | undefined
  deck: SelectedDeck | undefined
  deckName: string
  matchOn: boolean
  chosenBestOf: MatchBestOf | undefined
  clockMode: ClockMode
  chosenClockMinutes: number | undefined
  hostOn: "cloud" | "nearby"
  formatPicked: boolean
}

type SettableField =
  | "startingLife"
  | "chosenLayout"
  | "modeChoices"
  | "appearances"
  | "teamColorDraft"
  | "deck"
  | "deckName"
  | "chosenBestOf"
  | "clockMode"
  | "chosenClockMinutes"
  | "hostOn"

export type GameDraftPatch = Partial<Pick<GameDraft, SettableField>>

export type GameDraftAction =
  | { type: "set"; patch: GameDraftPatch }
  | { type: "chooseGameType"; gameType: GameType; confirmedFree: boolean }
  | { type: "choosePlayerCount"; count: number; confirmedFree: boolean }
  | { type: "rename"; seat: number; name: string }
  | { type: "swapSeats"; first: number; second: number; teamColors: readonly string[] }
  | { type: "chooseMeSeat"; seat: number | undefined }
  | { type: "changeAccount"; meSeat: number | undefined }
  | { type: "toggleMatch"; on: boolean }

function ownColors(seats: PlayerAppearance[]) {
  const used = new Set<string>()
  return seats.map((appearance) => {
    const color = used.has(appearance.color.toUpperCase())
      ? (PLAYER_COLOR_CHOICES.find(
          (choice) =>
            !used.has(choice) && !seats.some(({ color }) => color.toUpperCase() === choice),
        ) ?? appearance.color)
      : appearance.color
    used.add(color.toUpperCase())
    return { ...appearance, color }
  })
}

export function initialGameDraft({
  defaults,
  replaying,
  initialGame,
  defaultMeSeat,
}: {
  defaults: LocalSettings
  replaying?: RecentSetup
  initialGame?: LocalGame
  defaultMeSeat?: number
}): GameDraft {
  const lobby = replaying?.mode === "connected" ? replaying.lobby : undefined
  const seedGame = replaying?.mode === "local" ? createLocalGame(replaying.game) : initialGame
  const seed = lobby ?? seedGame
  const system = seed ? seed.system : defaults.defaultSystem
  const seedModes = lobby ? lobby.modeSetup : seedGame?.modeSetup
  const claimedGame = replaying ? undefined : initialGame
  const claimedAccount = claimedGame?.account
  const claimedSeat = claimedGame && meSeatOf(claimedGame)
  const clock = seedGame?.clock?.setup
  return {
    system,
    format: seed?.format ?? (system ? playSystemFormat(system, defaults.defaultFormat) : undefined),
    startingLife: seed?.startingLife ?? defaults.defaultStartingLife,
    playerCount: lobby?.playerCount ?? seedGame?.players.length ?? defaults.defaultPlayerCount,
    chosenLayout: lobby?.layout ?? seedGame?.layout,
    names: Array.from({ length: MAX_PLAYERS }, (_, index) => seedGame?.players[index]?.name ?? ""),
    appearances: ownColors(
      Array.from({ length: MAX_PLAYERS }, (_, index) => ({
        color: seedGame?.players[index]?.color ?? PLAYER_COLORS[index],
        shape:
          seedGame?.players[index]?.shape ??
          shapeForSeat(index + 1, seedGame?.players[index] ? undefined : PLAYER_MARK_SHAPES),
      })),
    ),
    treacheryChosen: lobby?.variant === "treachery",
    archenemyChosen: lobby ? lobby.variant === "archenemy" : seedModes?.archenemy !== undefined,
    modeChoices: modeChoicesOf(seedModes),
    teamsChosen: isTeamVariant(lobby?.variant) || isTeamVariant(seedGame?.variant),
    teamDraft: seedGame ? teamSeats(seedGame) : [],
    teamColorDraft:
      seedGame && isTeamVariant(seedGame.variant)
        ? teamSeats(seedGame).map(([lead]) => seedGame.players[lead]?.color)
        : [],
    meSeat:
      claimedGame && (claimedAccount || localGamePhase(claimedGame) === "playing")
        ? claimedSeat
        : defaultMeSeat,
    deckName: "",
    deck:
      claimedGame && claimedAccount && (claimedAccount.deckVersionId || claimedAccount.deckKey)
        ? {
            versionId: claimedAccount.deckVersionId,
            deckKey: claimedAccount.deckKey,
            deckFingerprint: claimedAccount.deckFingerprint,
            system: claimedGame.system,
            name: claimedAccount.deckName ?? translate("play:newGame.deckFallbackName"),
            startingValue:
              claimedSeat === undefined
                ? undefined
                : claimedGame.players[claimedSeat]?.startingLife,
          }
        : undefined,
    matchOn: Boolean(seedGame?.match),
    chosenBestOf: seedGame?.match?.bestOf,
    clockMode: clock?.mode ?? "off",
    chosenClockMinutes: clock?.mode === "countdown" ? clock.minutes : undefined,
    hostOn: "cloud",
    formatPicked: false,
  }
}

function teamPlayOf({ system, teamsChosen }: Pick<GameDraft, "system" | "teamsChosen">) {
  return teamsChosen ? systemDefinition(system)?.variants.find(isTeamVariant) : undefined
}

function teamsOf(draft: GameDraft, teamPlay = teamPlayOf(draft)) {
  if (!teamPlay) return undefined
  const seats = Array.from({ length: draft.playerCount }, (_, index) => index)
  return isValidTeams(
    draft.teamDraft.map((team) => team.map(String)),
    new Set(seats.map(String)),
  )
    ? draft.teamDraft
    : pairedTeams(seats)
}

function resizeSeats(draft: GameDraft, count: number, confirmedFree: boolean): GameDraft {
  let appearances = draft.appearances
  if (count > draft.playerCount) {
    const next = confirmedFree ? withoutProMarks(appearances) : [...appearances]
    for (let index = draft.playerCount; index < count; index += 1)
      next[index] = resolveAppearance({
        preferred: appearances[index],
        taken: next.slice(0, index),
        seat: index + 1,
        shapes: confirmedFree ? undefined : [...LOCAL_MARK_SHAPES, ...PRO_MARK_SHAPES],
      })
    appearances = next
  }
  return {
    ...draft,
    appearances,
    modeChoices:
      Number(draft.modeChoices.archenemy) > count
        ? { ...draft.modeChoices, archenemy: "roll" }
        : draft.modeChoices,
    playerCount: count,
  }
}

function chooseGameType(draft: GameDraft, type: GameType, confirmedFree: boolean): GameDraft {
  const { system, format, playerCount, startingLife } = draft
  const teamPlay = teamPlayOf(draft)
  const nextTreachery = type.variant === "treachery"
  const nextTeams = isTeamVariant(type.variant)
  const nextCount =
    (nextTreachery && !isTreacheryPlayerCount(playerCount)) ||
    (isTeamVariant(type.variant) && !isTeamPlayerCount(type.variant, playerCount))
      ? VARIANT_MIN_SEATS
      : type.variant === "archenemy" && playerCount < ARCHENEMY_MIN_SEATS
        ? ARCHENEMY_MIN_SEATS
        : playerCount
  const systemChanged = type.system !== system
  const resetsLife =
    systemChanged ||
    Boolean(teamPlay) !== nextTeams ||
    startingLife === defaultStartingLife(system, format, playerCount) ||
    (teamPlay === "twoHeadedGiant" && startingLife === defaultTeamLife(format))
  const next: GameDraft = {
    ...draft,
    system: type.system,
    startingLife: !resetsLife
      ? startingLife
      : type.variant === "twoHeadedGiant"
        ? defaultTeamLife(type.format)
        : defaultStartingLife(type.system, type.format, nextCount),
    ...(systemChanged || type.format !== format
      ? { format: type.format, deck: undefined, deckName: "" }
      : {}),
    treacheryChosen: nextTreachery,
    archenemyChosen: type.variant === "archenemy",
    teamsChosen: nextTeams,
    formatPicked: true,
  }
  return nextCount === playerCount ? next : resizeSeats(next, nextCount, confirmedFree)
}

export function gameDraftReducer(draft: GameDraft, action: GameDraftAction): GameDraft {
  switch (action.type) {
    case "set":
      return { ...draft, ...action.patch }
    case "chooseGameType":
      return chooseGameType(draft, action.gameType, action.confirmedFree)
    case "choosePlayerCount": {
      const { system, format, playerCount, startingLife } = draft
      const followsDefault =
        teamPlayOf(draft) !== "twoHeadedGiant" &&
        startingLife === defaultStartingLife(system, format, playerCount)
      return resizeSeats(
        {
          ...draft,
          treacheryChosen: draft.treacheryChosen && isTreacheryPlayerCount(action.count),
          startingLife: followsDefault
            ? defaultStartingLife(system, format, action.count)
            : startingLife,
        },
        action.count,
        action.confirmedFree,
      )
    }
    case "rename":
      return {
        ...draft,
        names: draft.names.map((name, seat) => (seat === action.seat ? action.name : name)),
      }
    case "swapSeats": {
      const swap = (seat: number) =>
        seat === action.first ? action.second : seat === action.second ? action.first : seat
      return {
        ...draft,
        teamColorDraft: action.teamColors,
        teamDraft: (teamsOf(draft) ?? []).map((team) => team.map(swap)),
      }
    }
    case "chooseMeSeat":
      return {
        ...draft,
        meSeat: action.seat,
        deck: action.seat === undefined ? undefined : draft.deck,
        deckName: action.seat === undefined ? "" : draft.deckName,
      }
    case "changeAccount":
      return { ...draft, meSeat: action.meSeat, deck: undefined, deckName: "" }
    case "toggleMatch":
      return { ...draft, matchOn: action.on, chosenBestOf: undefined }
  }
}

export function deriveGameSetup(draft: GameDraft, { connected }: { connected: boolean }) {
  const { system, format, playerCount } = draft
  const lifeStep = playSystemRules(system).counter.tapStep
  const definition = systemDefinition(system)
  const teamPlay = teamPlayOf(draft)
  const teams = teamsOf(draft, teamPlay)
  // why: a local team board lays out one panel per team.
  const layoutCount = teams && !connected ? teams.length : playerCount
  const layout = playerGridLayoutForCount(
    layoutCount,
    draft.chosenLayout,
    connected ? defaultConnectedLayout(playerCount) : "auto",
  )
  const treachery =
    connected && Boolean(definition?.variants.includes("treachery")) && draft.treacheryChosen
  const archenemy = Boolean(definition?.variants.includes("archenemy")) && draft.archenemyChosen
  const planechaseAvailable = definition?.planechase === true
  const variant: GameVariant | undefined = treachery
    ? "treachery"
    : archenemy
      ? "archenemy"
      : teamPlay
  const modeSetup = planechaseAvailable
    ? modeSetupOf(draft.modeChoices, { archenemy, playerCount })
    : undefined
  const matchBestOf = draft.matchOn
    ? (draft.chosenBestOf ?? (isCommanderFormat(system, format) || playerCount > 2 ? 1 : 3))
    : undefined
  const clockMinutes = draft.chosenClockMinutes ?? defaultRoundClockMinutes(system, matchBestOf)
  const clock: RoundClockSetup | undefined =
    draft.clockMode === "off"
      ? undefined
      : draft.clockMode === "countdown"
        ? { mode: "countdown", minutes: clockMinutes }
        : { mode: "stopwatch" }
  const twoHeadedGiant = teamPlay === "twoHeadedGiant"
  return {
    teamPlay,
    twoHeadedGiant,
    teams,
    layout,
    layoutCount,
    treachery,
    archenemy,
    planechaseAvailable,
    typeId: gameTypeId(system, format, variant),
    matchBestOf,
    clockMinutes,
    clock,
    lifeOptions: twoHeadedGiant ? teamLifePresets(format) : lifePresets(system, format),
    effectiveMeSeat:
      draft.meSeat !== undefined && draft.meSeat < playerCount ? draft.meSeat : undefined,
    gameSetup: {
      layout,
      lifeStep,
      ...(system && format ? { system, format } : {}),
      ...(variant ? { variant } : {}),
      ...(modeSetup ? { modeSetup } : {}),
      ...(teams && !connected
        ? { teams, ...(teamPlay === TWO_VS_TWO ? { teamVariant: teamPlay } : {}) }
        : {}),
    },
  }
}

export type GameSetupView = ReturnType<typeof deriveGameSetup>

/** why: a team shares one color, so its members show the color its lead or the player chose. */
export function withTeamColors(
  seats: readonly PlayerAppearance[],
  teams: readonly (readonly number[])[] | undefined,
  chosen: readonly (string | undefined)[],
) {
  if (!teams) return seats
  const colors = teamColors(
    teams.map(([lead]) => seats[lead].color),
    chosen,
  )
  return seats.map((appearance, seat) => {
    const team = teams.findIndex((members) => members.includes(seat))
    return team < 0 ? appearance : { ...appearance, color: colors[team] }
  })
}

const defaultSeatName = (number: number) => translate("board:playerNames.default", { number })

/** why: setup's Start and the board's Game sheet seat a draft's players the same way. */
export function draftPlayers(
  { names, playerCount }: Pick<GameDraft, "names" | "playerCount">,
  seats: readonly PlayerAppearance[],
) {
  const typed = names.slice(0, playerCount).map((name) => name.trim())
  const taken = new Set(typed.filter(Boolean).map((name) => name.toLocaleLowerCase()))
  // why: a seat left blank takes the first default name no other seat has, so a seat renamed "Player 3" never blocks a third seat.
  const validation = validatePlayerNames(
    typed.map((name, index) => {
      if (name) return name
      let number = index + 1
      while (taken.has(defaultSeatName(number).toLocaleLowerCase())) number += 1
      taken.add(defaultSeatName(number).toLocaleLowerCase())
      return defaultSeatName(number)
    }),
  )
  return {
    ...validation,
    players: validation.names.map((name, index) => ({
      name,
      color: seats[index]?.color ?? PLAYER_COLORS[index],
      shape: seats[index]?.shape ?? shapeForSeat(index + 1, PLAYER_MARK_SHAPES),
    })),
  }
}

/**
 * why: the board's Game sheet starts the next board from a draft of the one it shows. The
 * board's own deck is already pinned, so it carries over unless the draft dropped it.
 */
export function boardSetupFrom(
  draft: GameDraft,
  board: LocalGame,
): (LocalSetup & { account?: LocalGameAccountInput }) | undefined {
  const setup = deriveGameSetup(draft, { connected: false })
  const { players, valid } = draftPlayers(
    draft,
    withTeamColors(draft.appearances, setup.teams, draft.teamColorDraft),
  )
  if (!valid) return undefined
  const meSeat = setup.effectiveMeSeat
  const deck = meSeat === undefined ? undefined : draft.deck
  const deckName = meSeat === undefined ? undefined : draft.deckName
  // why: a seat keeps its own starting value only where it differs from the table's, so a hero at the table's health reads it from the board.
  const deckLife =
    deck && meSeat !== undefined && identitySection(draft.system, draft.format)?.startingValueFacet
      ? (deck.startingValue ?? board.players[meSeat]?.startingLife ?? board.startingLife)
      : undefined
  const account = board.account && {
    ownerId: board.account.ownerId,
    meSeat,
    ...(deck
      ? {
          deckVersionId: deck.versionId,
          deckKey: deck.deckKey,
          deckFingerprint: deck.deckFingerprint,
          deckName: deckName?.trim() ? deckName.trim() : deck.name,
          ...(board.account.freeMulligans ? { freeMulligans: board.account.freeMulligans } : {}),
        }
      : {}),
  }
  return {
    players:
      deckLife === undefined
        ? players
        : players.map((player, seat) =>
            seat === meSeat ? { ...player, startingLife: deckLife } : player,
          ),
    startingLife: draft.startingLife,
    ...setup.gameSetup,
    ...(board.seatOrder && board.players.length === draft.playerCount && !setup.teams
      ? { seatOrder: board.seatOrder }
      : {}),
    ...(setup.matchBestOf ? { match: { bestOf: setup.matchBestOf } } : {}),
    ...(setup.clock ? { clock: setup.clock } : {}),
    ...(account ? { account } : {}),
  }
}
