import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"

import type { AccountEntry } from "@/components/AppUtilityMenu"
import { Button } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { DIALOG_FADE_REPORTED } from "@/components/DialogCard"
import { PlayerGrid } from "@/components/PlayerGrid"
import { Screen } from "@/components/Screen"
import { SeatArrangement } from "@/components/SeatArrangement"
import type { SeatPanelContent } from "@/components/SeatPanel"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { openHost, openJoin } from "@/features/connected/openConnectedPlay"
import { useGuestDecks } from "@/features/decks/guestDeck"
import { swapCount, useMatchSideboard } from "@/features/decks/matchSideboard"
import { useSeatCommanders } from "@/features/decks/seatCommander"
import { SideboardSwapSheet } from "@/features/decks/SideboardSwapSheet"
import { RatingAskSheet } from "@/features/feedback/RatingAsk"
import { attachedDeck } from "@/features/game/attachedDeck"
import type { CommanderChange } from "@/features/game/commanderWho"
import { CLAIM_CHIP, type DiceSeatChip } from "@/features/game/dice"
import {
  canContinueMatch,
  incomingCommanderDamage,
  localLogPositions,
  localOutState,
  localTeams,
  matchContextLabel,
  matchScoreAfter,
} from "@/features/game/domain"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { useFirstPlayerMode } from "@/features/game/FirstPlayerChoice"
import { GameBoard, useBoardChrome } from "@/features/game/GameBoard"
import type { BoardSize } from "@/features/game/GameBoardStage"
import { GameLogDialog } from "@/features/game/GameLogDialog"
import { GameToast } from "@/features/game/GameToast"
import { LifeLogContext, type LifeLogSource } from "@/features/game/LifeLog"
import { isDeviceGameOwner } from "@/features/game/localGameClaims"
import { LocalGameEndDialog } from "@/features/game/LocalGameEndDialog"
import { LocalMatchEndDialog } from "@/features/game/LocalMatchEndDialog"
import { localGameRepository, type LocalGameRepository } from "@/features/game/localPersistence"
import {
  hasPlayBegun,
  isMatchInProgress,
  isUnplayed,
  keepsDiscardOffer,
  localGamePhase,
  settlesFirst,
  type Landing,
  type PreviousGame,
} from "@/features/game/localSession"
import { MatchScoreDialog } from "@/features/game/MatchScoreDialog"
import { playCommanderLethal } from "@/features/game/playSystems"
import { RoundClockDialog } from "@/features/game/RoundClockDialog"
import { teamIncoming, teamName } from "@/features/game/teams"
import {
  reportTurnsGame,
  TurnDialog,
  useChessMinutes,
  useTurnsEnabled,
} from "@/features/game/TurnDialog"
import type { TurnSeat } from "@/features/game/turnTab"
import type {
  CommanderSlot,
  GamePlayer,
  LocalGame,
  LocalGameResult,
  MatchSeatOutcome,
  PlayerId,
} from "@/features/game/types"
import { useBoardTurn } from "@/features/game/useBoardTurn"
import { useLocalGame } from "@/features/game/useLocalGame"
import { usePhoneHint } from "@/features/game/usePhoneHint"
import { usePregame } from "@/features/game/usePregame"
import { useSeatDecks } from "@/features/game/useSeatDecks"
import { modeChipBeside } from "@/features/modes/modeChipBeside"
import { modeLogRow } from "@/features/modes/modeLogRow"
import { ModesDialog } from "@/features/modes/ModesDialog"
import { bagWithPlane, modeSeamFor, teamSeat, type SeamSeat } from "@/features/modes/modeSeamFor"
import { useBoardModes } from "@/features/modes/useBoardModes"
import type { OpenSettings } from "@/features/settings/settingsItems"
import { namedDeck } from "@/features/stats/deckChoices"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import type { GameEndSource } from "@/utils/analytics"

import { FinishedGameSheet, type FinishedGameAction } from "./FinishedGameSheet"
import { GameSettings } from "./GameSettingsSheet"
import { localSummaryModel, type GameSummaryModel } from "./gameSummary"
import { outReason, standingWinners } from "../../convex/lib/outReason"
import { attachesDecks, type SystemId } from "../../convex/lib/systems"

type FinishedSummary = { game: LocalGame; model: GameSummaryModel; expanded: boolean }

export interface CurrentGameScreenProps {
  initialGame: LocalGame
  fresh?: boolean
  initialEndOpen?: boolean
  onDecks?: () => void
  onHistory?: () => void
  onRules?: (system: SystemId, ruleId?: string, midGame?: boolean) => void
  onSetup?: () => void
  onAddDeck?: () => void
  onDeckDetails?: (gameId: string) => void
  onOpenDeck?: (routeId: string) => void
  onPhoneSeat?: (game: LocalGame, playerId: PlayerId) => void
  onSettings?: OpenSettings
  onSupport?: () => void
  onAccount?: () => void
  accountEntry?: AccountEntry
  onGameDiscarded?: () => void
  repository?: LocalGameRepository
  ownerId?: string
  /** why: a read from the app coming back to the foreground isn't the player moving on, so the board counts returns to its route. */
  boardReturns?: number
}

export function CurrentGameScreen({
  initialGame,
  fresh = false,
  initialEndOpen = false,
  onDecks,
  onHistory,
  onRules,
  onSetup,
  onAddDeck,
  onDeckDetails,
  onOpenDeck,
  onPhoneSeat,
  onSettings,
  onSupport,
  onAccount,
  accountEntry = "account",
  onGameDiscarded,
  repository,
  ownerId,
  boardReturns,
}: CurrentGameScreenProps) {
  const { themed } = useAppTheme()
  const [summaryHidden, setSummaryHidden] = useState(false)
  const runtime = useLocalGame(initialGame, repository, ownerId, {
    summaryOpen: !summaryHidden,
    returns: boardReturns,
  })
  const { isFoil } = useRevenueCat()
  const system = runtime.game.system
  const [boardSize, setBoardSize] = useState<BoardSize>()
  const [resumedGameId] = useState(fresh ? undefined : initialGame.id)
  const turnsStore = repository ?? localGameRepository
  const summaryOf = (game: LocalGame, expanded: boolean): FinishedSummary => {
    const detail = turnsStore.loadHistoryDetail(game.id)
    return { game, model: localSummaryModel(detail?.game ?? game, detail?.recap), expanded }
  }
  const [summary, setSummary] = useState(() => {
    const pending = runtime.pendingMatchEnd()
    return pending && summaryOf(pending, false)
  })
  // why: the Game sheet's question settles in storage, and the board then shows what its own Finish or Discard would have, summary included.
  const leaving = useRef(false)
  const heldLanding = useRef<Landing | undefined>(undefined)
  const previousGame = useRef<PreviousGame | undefined>(undefined)
  const closeGameSheet = useRef<() => void>(() => {})
  const [drafting, setDrafting] = useState(false)
  const question = useFinishCurrentGame({
    ownerId,
    repository: turnsStore,
    embedded: true,
    onSettled: (landing) => {
      if (!landing) {
        if (!leaving.current) return
        const pending = heldLanding.current
        heldLanding.current = undefined
        leaving.current = false
        setDrafting(false)
        if (!pending) return
        closeGameSheet.current()
        if (pending.summary) showSummary(pending.game, pending.summary.expanded)
        return
      }
      runtime.land(landing)
      if (leaving.current) {
        heldLanding.current = landing
        return
      }
      if (landing.summary) showSummary(landing.game, landing.summary.expanded)
    },
  })
  const [summaryAside, setSummaryAside] = useState<
    "endMatch" | "sideboard" | "setup" | "rating" | "deckDetails"
  >()
  const [endFading, setEndFading] = useState(false)
  const [matchEnding, setMatchEnding] = useState<{ game: LocalGame; open: boolean }>()
  const [matchOpen, setMatchOpen] = useState(false)
  const [sideboardOpen, setSideboardOpen] = useState(false)
  const sideboardSheet = useSheetPresence(sideboardOpen ? true : undefined)
  const [ratingOpen, setRatingOpen] = useState(false)
  const ratingSheet = useSheetPresence(ratingOpen ? true : undefined)
  const afterRating = useRef<() => void>(undefined)
  const [clockOpen, setClockOpen] = useState(false)
  const openClock = useCallback(() => setClockOpen(true), [])
  const closeClock = useCallback(() => setClockOpen(false), [])
  const [turnsEnabled] = useTurnsEnabled(turnsStore)
  const [chessMinutes] = useChessMinutes(turnsStore)
  const chessAppliedTo = useRef<string>(undefined)
  const [turnOpen, setTurnOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [goingBack, setGoingBack] = useState<{ place: number; changes: number }>()
  const openLog = useCallback(() => setLogOpen(true), [])
  const clock = runtime.game.clock
  const phase = localGamePhase(runtime.game)
  // why: a finished game stays on the board under its summary, and nothing on it may act as if it were still in play.
  const finished = phase === "ended" || phase === "awaitingMatchResult"
  const isFresh = runtime.game.id !== resumedGameId && isUnplayed(runtime.game)
  const phoneHint = usePhoneHint(runtime.game.id, isFresh && !!onPhoneSeat)
  // why: a game's deck rides on the account's own seat, so a fresh board setup never touched offers it on the seat setup will make yours.
  const freshSetup = isFresh && phase === "setup"
  // why: a device-owned board keeps its device owner even after sign-in, so its deck never moves to another account.
  const deviceBoardOwner =
    runtime.game.account && isDeviceGameOwner(runtime.game.account.ownerId)
      ? runtime.game.account.ownerId
      : undefined
  // why: a signed-out board with no account yet still offers device decks under this device, without touching another account's board.
  const deckOwnerId =
    deviceBoardOwner ??
    ownerId ??
    (runtime.game.account === undefined ? turnsStore.getDeviceId() : undefined)
  const rememberedSeat =
    runtime.game.account || !freshSetup || !deckOwnerId || !system || !attachesDecks(system)
      ? "none"
      : turnsStore.loadMeSeat()
  const deckSeatId =
    runtime.game.account?.mePlayerId ??
    (rememberedSeat === "none" ? undefined : runtime.game.players[rememberedSeat ?? 0]?.id)
  const deckSeat = runtime.game.players.findIndex(({ id }) => id === deckSeatId)
  const seatDecks = useSeatDecks({
    game: runtime.game,
    seat:
      freshSetup &&
      system &&
      attachesDecks(system) &&
      // why: a board saved under another account stays theirs, so it never moves to this one from here.
      (!runtime.game.account || runtime.game.account.ownerId === deckOwnerId) &&
      deckSeat >= 0
        ? deckSeat
        : undefined,
    ownerId: deckOwnerId,
    repository: turnsStore,
    attachDeck: runtime.attachDeck,
    onAddDeck,
  })
  const gameAccount = runtime.game.account
  const guestDecks = useGuestDecks(Boolean(gameAccount?.deckKey))
  // why: a deck edited from its screen keeps the account as it was, so a return to the board rereads it.
  const shownDeck = useMemo(
    () => attachedDeck(gameAccount, guestDecks),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameAccount, guestDecks, boardReturns],
  )
  const seatDeckRow =
    seatDecks.deck ??
    (onSetup && !isMatchInProgress(runtime.game)
      ? ({ kind: "setup", name: gameAccount?.deckName, onPress: onSetup } as const)
      : undefined)
  const seatPanelFor = (player: GamePlayer): SeatPanelContent => ({
    edit: {
      name: player.name,
      takenColors: new Set(
        runtime.game.players.flatMap(({ id, color }) =>
          id === player.id ? [] : [color.toUpperCase()],
        ),
      ),
      onSave: (change) => runtime.updatePlayer(player.id, change),
    },
    // why: a deck that names both partners already splits the seat, so the switch would only disagree with it.
    ...(commanderDamageEnabled && !teams && !(deckPartners && player.id === accountSeat)
      ? {
          partners: {
            value: !!player.partners,
            onChange: (partners: boolean) => runtime.updatePlayer(player.id, { partners }),
          },
        }
      : {}),
    ...(deckSeatId === player.id && seatDeckRow
      ? {
          deck: {
            ...seatDeckRow,
            ...(shownDeck && onOpenDeck
              ? { open: { ...shownDeck, onPress: () => onOpenDeck(shownDeck.routeId) } }
              : {}),
          },
        }
      : {}),
    // why: the server takes a local game mid-play, so any seat can move to a phone, not only on a fresh board.
    ...(onPhoneSeat
      ? { phone: { kind: "connect", onConnect: () => onPhoneSeat(runtime.game, player.id) } }
      : {}),
  })
  const match = runtime.game.match
  // why: a finished game's own result is not yet in its match's stored score, and a decided match is no longer in progress.
  const shownMatch =
    match && !match.result
      ? { ...match, ...(finished ? matchScoreAfter(runtime.game) : {}) }
      : undefined
  const [endSource, setEndSource] = useState<GameEndSource | undefined>(
    initialEndOpen ? "stale_game_prompt" : undefined,
  )
  const markFirstPlayerUsed = runtime.markFirstPlayerUsed
  const commanderLethal = playCommanderLethal(system, runtime.game.format)
  const commanderDamageEnabled = commanderLethal !== undefined
  const outState = useMemo(() => localOutState(runtime.game), [runtime.game])
  const standing = runtime.game.status === "active" ? standingWinners(outState) : undefined
  // why: a solo game, or one where nobody is out yet, has nobody to have beaten.
  const lastStanding =
    standing && standing.length < runtime.game.players.length
      ? {
          key: `${runtime.game.id}:${standing.join()}`,
          message: translate(
            standing.length > 1 ? "board:standingToast.teamWins" : "board:standingToast.wins",
            {
              name: teamName(runtime.game.players, runtime.game.turnGroups, standing[0]),
            },
          ),
        }
      : undefined
  const [dismissedStanding, setDismissedStanding] = useState<string>()
  // why: once the standing set moves, a later last seat is a new moment worth offering again.
  if (dismissedStanding && dismissedStanding !== lastStanding?.key) setDismissedStanding(undefined)
  // why: between match games the board still shows the finished game, and the sideboard applies to the game saved to follow it.
  const sideboardBoard = runtime.next ?? runtime.game
  const sideboard = useMatchSideboard(sideboardBoard, { game: system, format: runtime.game.format })
  const sideboardFirst = sideboard?.canSwap ? sideboard : undefined
  const seatDeck = (playerId: PlayerId) => {
    const account = runtime.game.account
    if (!account || playerId !== account.mePlayerId) return undefined
    if (account.deckVersionId) return { ownerId: account.ownerId, versionId: account.deckVersionId }
    return account.deckKey && account.deckFingerprint
      ? { deckKey: account.deckKey, fingerprint: account.deckFingerprint }
      : undefined
  }
  const teams = localTeams(runtime.game)
  const accountSeat = runtime.game.account?.mePlayerId
  const deckPartners =
    useSeatCommanders(
      commanderDamageEnabled && !teams && accountSeat ? seatDeck(accountSeat) : undefined,
    ).length === 2
  const commanderPort = {
    incoming: teamIncoming(teams, (to: PlayerId, commander?: CommanderSlot) =>
      incomingCommanderDamage(runtime.game, to, commander),
    ),
    commit: (from: PlayerId, changes: readonly CommanderChange[]) =>
      changes.forEach(({ toPlayerId, commander, delta }) =>
        runtime.assignCommanderDamage(from, toPlayerId, delta, commander),
      ),
  }
  const layoutVariant = runtime.game.layout ?? "auto"
  const midGame = !finished && !isUnplayed(runtime.game)
  const chrome = useBoardChrome({
    gameId: runtime.game.id,
    system,
    players: runtime.game.players,
    teams,
    rollSync: runtime.tableRuntime,
    layout: {
      locked: finished,
      value: layoutVariant,
      onChange: runtime.changeLayout,
      ...(teams
        ? {}
        : {
            seats: (
              <SeatArrangement
                players={runtime.game.players}
                layoutVariant={layoutVariant}
                board={boardSize}
                seatOrder={runtime.game.seatOrder}
                onChange={runtime.changeSeatOrder}
              />
            ),
          }),
    },
    game: { onJoin: openJoin, onHost: openHost },
    end: !finished
      ? {
          kind: "end-game",
          label: translate("board:menu.finish"),
          onPress: () => setEndSource("game_menu"),
        }
      : {
          kind: "end-game",
          label: translate("play:gameSummary"),
          onPress: () => setSummaryHidden(false),
        },
    onDiceTool: markFirstPlayerUsed,
    onLog: openLog,
    statusLine: shownMatch
      ? {
          text: translate("board:match.statusLine", {
            context: matchContextLabel({ match: shownMatch }),
            bestOf: shownMatch.bestOf,
          }),
          tone: "caughtUp",
          onPress: () => setMatchOpen(true),
        }
      : undefined,
    accountEntry,
    ownerId,
    onRules,
    onDecks,
    onHistory,
    onSettings,
    onSupport,
    onAccount,
    midGame,
  })
  closeGameSheet.current = chrome.gameSheet.onClose
  const { menuOpen, dice } = chrome
  const { firstPlayerId } = dice
  const { setFirstPlayer } = runtime
  const settledFirstPlayer = useRef(firstPlayerId)
  useEffect(() => {
    if (firstPlayerId || settledFirstPlayer.current) setFirstPlayer(firstPlayerId)
    settledFirstPlayer.current = firstPlayerId
  }, [firstPlayerId, setFirstPlayer])
  const playBegun = hasPlayBegun(runtime.game)
  const diceGameStarted = dice.gameStarted
  useEffect(() => {
    if (playBegun) diceGameStarted()
  }, [playBegun, diceGameStarted])
  const firstPlayerUsed = runtime.game.firstPlayerOffered === true
  const [firstPlayerMode] = useFirstPlayerMode(turnsStore, system)
  const loserSeat = runtime.game.firstChooserSeat
  const loser = loserSeat === undefined ? undefined : runtime.game.players[loserSeat]
  const { ask: diceAsk, flip: diceFlip, rollOff: diceRollOff } = dice
  const playerCount = runtime.game.players.length
  const { events } = runtime.game
  const lifeLog = useMemo(
    (): LifeLogSource => ({ kind: "local", events, ...(teams ? { teams: teams } : {}) }),
    [events, teams],
  )
  const firstPlayerOpen = firstPlayerMode !== "off" && !playBegun && !firstPlayerUsed
  // why: after a loss the loser picks, whichever way setup settles the first game. Asking again on every open keeps the choice across a reopen.
  const loserAsk =
    firstPlayerOpen && loser && dice.grid.seatFor(loser) === undefined ? loser.id : undefined
  useEffect(() => {
    if (loserAsk) diceAsk(loserAsk, "loss")
  }, [diceAsk, loserAsk])
  const firstPlayerOff = firstPlayerMode === "off" && !firstPlayerUsed
  useEffect(() => {
    if (firstPlayerOff) diceGameStarted()
  }, [diceGameStarted, firstPlayerOff])
  const turn = runtime.game.turn
  const active = runtime.game.status === "active"
  const turnsOn = turnsEnabled && active
  const casual = clock?.setup.mode !== "countdown"
  const turnSeats: TurnSeat[] = runtime.game.players.map((player, index) => ({
    playerId: player.id,
    seatNumber: index + 1,
    name: player.name,
    color: player.color,
    shape: player.shape,
  }))
  const { setTurn, setBank } = runtime
  useEffect(() => {
    if (!chessMinutes || !turn || turn.number !== 1 || turn.bank) return
    if (chessAppliedTo.current === turn.operationId) return
    chessAppliedTo.current = turn.operationId
    setBank(turn.playerId, chessMinutes * 60_000)
  }, [chessMinutes, turn, setBank])
  const { turnGroups } = runtime.game
  const boardTurn = useBoardTurn({
    gameId: runtime.game.id,
    enabled: turnsOn,
    turn,
    groups: turnGroups,
    seats: turnSeats,
    players: runtime.game.players,
    orderOf: (slots) =>
      slots.flatMap((slot) => {
        if (teams) return teams[slot] ?? []
        const player = runtime.game.players[runtime.game.seatOrder?.[slot] ?? slot]
        return player ? [player.id] : []
      }),
    isOut: (id) => outReason(outState, id) !== undefined,
    actions: runtime.tableRuntime,
    passLabel: turnsStore,
    onOpen: () => setTurnOpen(true),
  })
  const { undoSeat } = boardTurn
  const boardModes = useBoardModes({
    modes: runtime.game.table?.modes,
    turn,
    groups: turnGroups,
    players: runtime.game.players,
    controls: () => !finished,
    act: runtime.tableRuntime.modeAction,
    turnsOn,
  })
  const dieOnChip = !!boardTurn.boardTurns && !!boardModes.planar
  const slotOf = (playerId: string): SeamSeat | undefined => {
    if (teams) return teamSeat(teams, playerId)
    const index = runtime.game.players.findIndex(({ id }) => id === playerId)
    if (index < 0) return undefined
    const slot = runtime.game.seatOrder?.indexOf(index)
    return { slot: slot === undefined || slot < 0 ? index : slot }
  }

  const { account } = runtime.game
  const pregame = usePregame({
    gameId: runtime.game.id,
    system,
    playerCount,
    offerMode: firstPlayerOpen && !loser ? firstPlayerMode : undefined,
    rollFirst: (tool) => {
      markFirstPlayerUsed()
      if (tool === "coin") diceFlip()
      else diceRollOff()
    },
    pickFirst: (player) => {
      markFirstPlayerUsed()
      boardTurn.claim(player.id)
      dice.grid.onPressChip(player, CLAIM_CHIP)
    },
    skipFirst: () => {
      markFirstPlayerUsed()
      diceGameStarted()
    },
    hand:
      account?.mePlayerId && account.freeMulligans
        ? {
            playerId: account.mePlayerId,
            deck: account.deckVersionId ?? account.deckKey,
            free: account.freeMulligans,
            keep: runtime.keepHand,
          }
        : undefined,
    mulligansOpen: !finished && !teams && !playBegun && account?.mulligans === undefined,
    onRules,
  })
  const turnChipOptions = {
    choosingFirst: !!pregame.pressOffer,
    beside: (id: string) => modeChipBeside(boardModes, id, { dieOnChip, plays: () => true }),
  }
  const seatGrid = {
    ...dice.grid,
    bag: bagWithPlane(dice.grid.bag, boardModes),
    seatFor: (player: GamePlayer) => dice.grid.seatFor(player) ?? pregame.seatFor(player.id),
    onMulligan: pregame.mulligan,
    onSkip: pregame.skipFirst,
    onPressSeat: (player: GamePlayer) => {
      if (!pregame.pressOffer || dice.grid.seatFor(player)) return dice.grid.onPressSeat(player)
      pregame.pressOffer(player)
    },
    onChoose: (player: GamePlayer, order: "first" | "second") => {
      markFirstPlayerUsed()
      dice.grid.onChoose(player, order)
    },
    chipsFor: (player: GamePlayer) =>
      boardTurn.chipsFor(player.id, dice.grid.chipsFor(player), turnChipOptions),
    onPressChip: (player: GamePlayer, chip: DiceSeatChip) => {
      if (chip.kind === "claim") {
        markFirstPlayerUsed()
        boardTurn.claim(player.id)
      }
      dice.grid.onPressChip(player, chip)
    },
  }

  function showSummary(game: LocalGame, expanded: boolean) {
    setSummary(summaryOf(game, expanded))
    setSummaryHidden(false)
  }

  function confirmEnd(result: LocalGameResult) {
    const ended = runtime.end(result, endSource)
    setEndSource(undefined)
    if (ended.status === "active") return
    setEndFading(DIALOG_FADE_REPORTED)
    showSummary(ended, Boolean(ended.match?.result))
    if (ended.match && !ended.match.result) return
    reportTurnsGame({
      turnsEnabled,
      turn: ended.turn,
      playerCount: ended.players.length,
      mode: "local",
    })
  }

  function closeEndMatch() {
    setMatchEnding((ending) =>
      ending && DIALOG_FADE_REPORTED ? { ...ending, open: false } : undefined,
    )
  }

  function confirmEndMatch(outcomes: MatchSeatOutcome[]) {
    const matchId = matchEnding?.game.match?.id
    if (!matchId) return
    const last = runtime.endMatch(matchId, outcomes)
    closeEndMatch()
    if (last) showSummary(last, true)
  }

  function openEndMatch() {
    if (!match) return
    const latest = runtime.latestMatchGame(match.id)
    setMatchOpen(false)
    if (latest) setMatchEnding({ game: latest, open: true })
  }

  // why: iOS can't present a Modal while a sheet is leaving, so the summary steps aside and its next step waits for it to go.
  function afterSummaryLeft() {
    const step = summaryAside
    setSummaryAside(undefined)
    if (step === "endMatch" && summary) setMatchEnding({ game: summary.game, open: true })
    if (step === "sideboard") setSideboardOpen(true)
    if (step === "rating") setRatingOpen(true)
    if (step === "setup") {
      setSummaryHidden(true)
      onSetup?.()
    }
    if (step === "deckDetails" && summary) {
      setSummaryHidden(true)
      onDeckDetails?.(summary.game.id)
    }
  }

  // why: the dialog closes only after the discard, so anything it throws shows in the dialog instead of vanishing.
  function discardGame() {
    if (match) {
      runtime.restartMatchGame(endSource)
      setEndSource(undefined)
      return
    }
    if (!onGameDiscarded) return
    runtime.discard(endSource)
    setEndSource(undefined)
    setTimeout(onGameDiscarded, 0)
  }

  // why: a finished board's next game is the board waiting to follow it.
  const settingsBoard = runtime.next ?? runtime.game
  const atGameCap = summary ? localGamePhase(summary.game) === "awaitingMatchResult" : false
  // why: a match settled from another route leaves its summary behind here, and only storage says its result is still owed.
  if (atGameCap && turnsStore.loadPendingMatchEnd() !== summary?.game.match?.id)
    setSummary(undefined)
  const placeholder = namedDeck(summary?.game.account)
  const summaryMidMatch = summary ? canContinueMatch(summary.game) : false
  // why: at a match's game cap the result is still owed, so the sheet stays even over a board the route read in.
  const summaryOnBoard = summary !== undefined && (summary.game.id === runtime.game.id || atGameCap)
  const summarySheet = useSheetPresence(
    summaryOnBoard &&
      !summaryHidden &&
      !summaryAside &&
      !endSource &&
      !endFading &&
      !matchEnding &&
      !question.open &&
      !sideboardOpen &&
      !sideboardSheet.shown &&
      !ratingOpen &&
      !ratingSheet.shown
      ? true
      : undefined,
  )
  const endMatchAction: FinishedGameAction = {
    tx: "board:matchEnd.end",
    testID: "finished-end-match-button",
    onPress: () => setSummaryAside("endMatch"),
  }
  const summaryPrimary: FinishedGameAction = atGameCap
    ? endMatchAction
    : {
        tx: summaryMidMatch ? "board:match.nextGame" : "play:summary.sheet.rematch",
        testID: summaryMidMatch ? "next-game-button" : "rematch-button",
        onPress: runtime.playNext,
      }
  const summarySecondary: FinishedGameAction | undefined = summaryMidMatch
    ? endMatchAction
    : !atGameCap && onSetup
      ? {
          tx: "play:summary.sheet.newGame",
          testID: "new-game-button",
          onPress: () => setSummaryAside("setup"),
        }
      : undefined

  return (
    <Screen
      preset="fixed"
      fullWidth
      safeAreaEdges={[]}
      SystemBarsProps={{ hidden: true }}
      contentContainerStyle={themed($screen)}
    >
      <LifeLogContext.Provider value={lifeLog}>
        <GameBoard
          chrome={chrome}
          onBoardSizeChange={setBoardSize}
          roundClock={clock && active ? { clock, system, onPress: openClock } : undefined}
          turns={boardTurn.boardTurns}
          seam={
            finished
              ? undefined
              : modeSeamFor(boardModes, {
                  dieOnChip,
                  turnChips: !!boardTurn.boardTurns,
                  slotOf,
                })
          }
          toast={
            runtime.discarded ? (
              <GameToast
                key={runtime.discarded.id}
                inline
                message={translate("board:discardedToast.message")}
                actionTx="common:undo"
                testID="game-discarded-toast"
                actionTestID="game-discarded-undo-button"
                persistent
                onAction={runtime.undoDiscard}
              />
            ) : lastStanding && lastStanding.key !== dismissedStanding ? (
              <GameToast
                key={lastStanding.key}
                inline
                message={lastStanding.message}
                actionTx="board:menu.finish"
                testID="game-standing-toast"
                actionTestID="game-standing-end-button"
                persistent
                onAction={() => setEndSource("standing_toast")}
                onClose={() => setDismissedStanding(lastStanding.key)}
              />
            ) : null
          }
          renderGrid={(boardOrientation) => (
            <PlayerGrid
              boardOrientation={boardOrientation}
              players={runtime.game.players}
              system={system}
              onOpenRule={(ruleId) => system && onRules?.(system, ruleId, midGame)}
              onPlayStart={markFirstPlayerUsed}
              layoutVariant={layoutVariant}
              seatOrder={runtime.game.seatOrder}
              teams={teams}
              covered={menuOpen || finished}
              isPlayerFoil={isFoil ? () => true : undefined}
              outState={outState}
              commanderDamage={
                commanderDamageEnabled
                  ? {
                      incomingFor: commanderPort.incoming,
                      lethal: commanderLethal,
                      commit: commanderPort.commit,
                    }
                  : undefined
              }
              getSeatDeck={(player) => seatDeck(player.id)}
              table={runtime.tableRuntime}
              dice={seatGrid}
              seatPanel={
                finished
                  ? undefined
                  : {
                      hint: phoneHint.phase,
                      onOpen: phoneHint.dismiss,
                      contentFor: seatPanelFor,
                    }
              }
              onChange={runtime.changeLife}
            />
          )}
        />
      </LifeLogContext.Provider>
      <GameSettings
        open={chrome.gameSheet.open}
        board={settingsBoard}
        asks={settlesFirst(runtime.game, runtime.next)}
        finished={finished}
        repository={turnsStore}
        onClose={() => {
          const pending = heldLanding.current
          const show = leaving.current && pending !== undefined
          heldLanding.current = undefined
          leaving.current = false
          setDrafting(false)
          chrome.gameSheet.onClose()
          if (show && pending.summary) showSummary(pending.game, pending.summary.expanded)
        }}
        onClosed={() => setDrafting(false)}
        onLayout={runtime.changeLayout}
        onMatch={runtime.changeMatch}
        onStart={(setup) => runtime.startBoard(setup, { pregameFrom: settingsBoard })}
        prompt={chrome.gameSheet.open ? question.sheet : null}
        drafting={drafting}
        onLeave={() => {
          if (!runtime.persist()) return
          leaving.current = true
          question.finishCurrentThen(
            (previous) => {
              previousGame.current = previous
              setDrafting(true)
            },
            undefined,
            runtime.game,
          )
        }}
        onCommit={(setup) => {
          const result = runtime.startBoard(setup, {
            replacesDiscarded: keepsDiscardOffer(previousGame.current, turnsStore),
          })
          if (!("started" in result)) throw new Error(translate("board:gameSheet.notApplied"))
          previousGame.current = undefined
          heldLanding.current = undefined
          leaving.current = false
          setDrafting(false)
          chrome.gameSheet.onClose()
        }}
        // why: a clock picked here during turn one replaces that turn's bank; later turns keep theirs until the next game.
        onChessChange={(minutes) => {
          const current = runtime.game.turn
          const bankMs = minutes ? minutes * 60_000 : undefined
          if (current?.number === 1 && current.bank?.ms !== bankMs)
            runtime.setBank(current.playerId, bankMs)
        }}
        onJoin={openJoin}
        onHost={openHost}
      />
      {chrome.gameSheet.open ? null : question.sheet}
      <ModesDialog modes={boardModes} />
      {seatDecks.view}
      {clockOpen && clock ? (
        <RoundClockDialog
          clock={clock}
          system={system}
          players={runtime.game.players}
          onChange={runtime.changeClock}
          onClose={closeClock}
        />
      ) : null}

      {turnOpen ? (
        <TurnDialog
          turn={turn}
          seats={turnSeats}
          onTogglePause={
            turn?.bank && !turn.waiting
              ? () => runtime.tableRuntime.pauseTurn(turn.playerId, !turn.paused)
              : undefined
          }
          pick={
            !turn || casual
              ? {
                  canPick: () => true,
                  onPick: (playerId) => {
                    setTurn(turn?.playerId ?? playerId, playerId)
                    markFirstPlayerUsed()
                    setTurnOpen(false)
                  },
                }
              : undefined
          }
          onUndo={
            turn && undoSeat
              ? () => {
                  boardTurn.undo(undoSeat, turn.operationId)
                  setTurnOpen(false)
                }
              : undefined
          }
          onBank={turn ? (bankMs) => setBank(turn.playerId, bankMs) : undefined}
          onRoundClock={
            clock && active
              ? () => {
                  setTurnOpen(false)
                  setClockOpen(true)
                }
              : undefined
          }
          onClose={() => setTurnOpen(false)}
        />
      ) : null}

      {logOpen ? (
        <GameLogDialog
          players={runtime.game.players}
          events={events}
          turns={turnsEnabled ? runtime.game.turnLog : undefined}
          groups={turnGroups}
          counters={runtime.game.counterLog}
          sharedLife={!!teams}
          modes={boardModes.log.map(modeLogRow)}
          positionOf={localLogPositions(runtime.game)}
          canUndo={runtime.canUndo(turnsEnabled)}
          rollbackFloor={runtime.rollbackFloor(turnsEnabled)}
          origin={chrome.dialogOrigin}
          onUndo={() => runtime.undo(turnsEnabled)}
          onGoBack={(place, changes) => {
            setLogOpen(false)
            setGoingBack({ place, changes })
          }}
          onClose={() => setLogOpen(false)}
        />
      ) : null}

      {goingBack ? (
        <ConfirmDialog
          visible
          title={translate("board:log.goBackTitle")}
          message={translate("board:log.goBackMessage", { count: goingBack.changes })}
          confirmText={translate("board:log.goBack")}
          destructive
          origin={chrome.dialogOrigin}
          dialogTestID="game-log-go-back-dialog"
          confirmTestID="game-log-go-back-confirm"
          backdropAccessibilityLabel={translate("common:cancel")}
          onConfirm={() => {
            runtime.rollBack(goingBack.place, turnsEnabled)
            boardTurn.clearPassUndo()
            setGoingBack(undefined)
          }}
          onClose={() => {
            setGoingBack(undefined)
            setLogOpen(true)
          }}
        />
      ) : null}

      {endSource || endFading ? (
        <LocalGameEndDialog
          game={runtime.game}
          visible={endSource !== undefined}
          onDismissed={() => setEndFading(false)}
          origin={chrome.dialogOrigin}
          singleWinner={Boolean(match)}
          onClose={() => setEndSource(undefined)}
          onEnd={confirmEnd}
          onDiscard={onGameDiscarded ? discardGame : undefined}
        />
      ) : null}

      {matchOpen && shownMatch ? (
        <MatchScoreDialog
          bestOf={shownMatch.bestOf}
          gameNumber={shownMatch.gameNumber}
          seats={runtime.game.players.map((player, seat) => ({
            id: player.id,
            name: player.name,
            wins: shownMatch.wins[seat],
          }))}
          draws={shownMatch.draws}
          onClose={() => setMatchOpen(false)}
        >
          {isMatchInProgress(runtime.game) ? (
            <Button
              testID="end-match-button"
              tx="board:matchEnd.end"
              disabled={phase === "playing"}
              accessibilityHint={translate("board:match.endHint")}
              style={themed($menuItem)}
              onPress={openEndMatch}
            />
          ) : (
            <Button
              testID="leave-match-button"
              tx="board:match.leave"
              accessibilityHint={translate("board:match.leaveHint")}
              style={themed($menuItem)}
              onPress={() => {
                setMatchOpen(false)
                runtime.leaveMatch()
              }}
            />
          )}
          <Button tx="common:close" style={themed($menuItem)} onPress={() => setMatchOpen(false)} />
        </MatchScoreDialog>
      ) : null}

      {summarySheet.shown && summary ? (
        <FinishedGameSheet
          visible={summarySheet.visible}
          game={summary.game}
          model={summary.model}
          expanded={summary.expanded}
          dismissible={!atGameCap}
          primary={summaryPrimary}
          secondary={summarySecondary}
          onRate={() => setSummaryAside("rating")}
          onExpandedChange={(expanded) =>
            setSummary((current) => current && { ...current, expanded })
          }
          onClose={() => setSummaryHidden(true)}
          onDismissed={() => {
            summarySheet.onDismissed()
            afterSummaryLeft()
          }}
        >
          {atGameCap ? (
            <Text size="xs" tone="dim" tx="board:match.limitReached" />
          ) : placeholder && onDeckDetails ? (
            <TouchableOpacity
              testID="add-deck-details"
              accessibilityRole="button"
              style={themed($sideboardFirst)}
              onPress={() => setSummaryAside("deckDetails")}
            >
              <View style={$flex}>
                <Text weight="medium" text={placeholder.name} />
                <Text size="xs" tone="dim" tx="play:newGame.deckPlaceholderDetail" />
              </View>
              <Text
                size="sm"
                weight="medium"
                tx="play:newGame.addDeckDetails"
                style={themed($link)}
              />
            </TouchableOpacity>
          ) : sideboardFirst && summaryMidMatch ? (
            <TouchableOpacity
              testID="sideboard-first"
              accessibilityRole="button"
              style={themed($sideboardFirst)}
              onPress={() => setSummaryAside("sideboard")}
            >
              <View style={$flex}>
                <Text weight="medium" tx="decks:sideboard.first" />
                <Text
                  size="xs"
                  tone="dim"
                  numberOfLines={1}
                  text={translate("decks:sideboard.firstDetail", {
                    deck:
                      sideboardBoard.account?.deckName ??
                      translate("play:newGame.deckFallbackName"),
                    side: swapCount(sideboardFirst.pool.side),
                  })}
                />
              </View>
              <Text
                size="sm"
                weight="medium"
                tx="decks:sideboard.openAction"
                style={themed($link)}
              />
            </TouchableOpacity>
          ) : null}
        </FinishedGameSheet>
      ) : null}

      {ratingSheet.shown ? (
        <RatingAskSheet
          visible={ratingSheet.visible}
          onClose={() => setRatingOpen(false)}
          onDismissed={() => {
            ratingSheet.onDismissed()
            afterRating.current?.()
            afterRating.current = undefined
          }}
          onFeedback={
            onSupport
              ? () => {
                  afterRating.current = onSupport
                  setSummaryHidden(true)
                  setRatingOpen(false)
                }
              : undefined
          }
        />
      ) : null}

      {sideboardSheet.shown && sideboardFirst ? (
        <SideboardSwapSheet
          visible={sideboardSheet.visible}
          onDismissed={sideboardSheet.onDismissed}
          pool={sideboardFirst.pool}
          swaps={sideboardFirst.swaps}
          onApply={(swaps) => {
            sideboardFirst.apply(swaps)
            setSideboardOpen(false)
          }}
          onClose={() => setSideboardOpen(false)}
        />
      ) : null}

      {matchEnding ? (
        <LocalMatchEndDialog
          game={matchEnding.game}
          visible={matchEnding.open}
          onDismissed={() => setMatchEnding(undefined)}
          onClose={closeEndMatch}
          onEnd={confirmEndMatch}
        />
      ) : null}
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  width: "100%",
  justifyContent: "flex-start",
})
const $menuItem: ThemedStyle<ViewStyle> = () => ({ minHeight: 48 })
const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $sideboardFirst: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
