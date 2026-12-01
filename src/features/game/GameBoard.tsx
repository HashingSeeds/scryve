import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import type { GestureResponderEvent, ViewStyle } from "react-native"
import { ScrollView } from "react-native"
import { useKeepAwake } from "expo-keep-awake"

import type { AccountEntry } from "@/components/AppUtilityMenu"
import { Button } from "@/components/Button"
import { $dialogText, DialogCard, type DialogOrigin } from "@/components/DialogCard"
import type {
  GameMenuActions,
  GameMenuSignal,
  GameMenuStatusLine,
  RadialMenuAction,
} from "@/components/GameRadialMenu"
import { PlayerLayoutPicker } from "@/components/PlayerLayoutPicker"
import { ResultLiveRegion } from "@/components/ResultAnnouncer"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { gameRules } from "@/features/rules/gameRules"
import { prefetchLocalCards } from "@/features/rules/localCards"
import { prefetchRules } from "@/features/rules/rulesSource"
import type { OpenSettings } from "@/features/settings/settingsItems"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useStableCallbacks } from "@/utils/useStableCallbacks"
import { useStructurallyStable } from "@/utils/useStructurallyStable"

import { BoardSearch } from "./BoardSearch"
import type { DiceTool } from "./dice"
import { GameBoardStage, type GameBoardStageProps } from "./GameBoardStage"
import type { LocalGameRepository } from "./localPersistence"
import { getPlayerGridLayoutOptions, type PlayerGridLayoutVariant } from "./playerLayouts"
import { TurnsChoice } from "./TurnsChoice"
import type { ChessBankMinutes } from "./turnTab"
import type { GamePlayer } from "./types"
import type { CommanderAttack } from "./useCommanderAttack"
import { useDice } from "./useDice"
import type { SystemId } from "../../../convex/lib/systems"

export type BoardPetal = Pick<
  RadialMenuAction,
  "kind" | "label" | "detail" | "disabled" | "blocked"
> & { onPress: () => void }

// why: a connected board's game options are its players dialog, so only the local board brings this sheet.
export interface GameSheetOptions {
  turnsStore: LocalGameRepository
  onChessChange?: (minutes: ChessBankMinutes | undefined) => void
  onNewGame?: () => void
  onJoin?: () => void
  onHost?: () => void
}

export interface BoardChromeOptions {
  gameId: string
  system: SystemId | undefined
  players: readonly Pick<GamePlayer, "id" | "name">[]
  layout: {
    value: PlayerGridLayoutVariant
    onChange: (layout: PlayerGridLayoutVariant) => void
    seats?: ReactNode
    locked?: boolean
  }
  teams?: readonly (readonly string[])[]
  game: BoardPetal | GameSheetOptions
  end: BoardPetal
  attack: Pick<CommanderAttack, "armedPlayerId">
  onDiceTool?: () => void
  onLog?: () => void
  signal?: GameMenuSignal
  statusLine?: GameMenuStatusLine
  accountEntry?: AccountEntry
  ownerId?: string
  onRules?: (system: SystemId, ruleId?: string) => void
  onDecks?: () => void
  onHistory?: () => void
  onSettings?: OpenSettings
  onSupport?: () => void
  onAccount?: () => void
}

export type BoardChrome = ReturnType<typeof useBoardChrome>

export function useBoardChrome({
  gameId,
  system,
  players,
  layout,
  game,
  end,
  teams,
  attack: { armedPlayerId },
  onDiceTool,
  onLog,
  signal,
  statusLine,
  accountEntry,
  ownerId,
  onRules,
  onDecks,
  onHistory,
  onSettings,
  onSupport,
  onAccount,
}: BoardChromeOptions) {
  useKeepAwake(undefined, { suppressDeactivateWarnings: true })
  const stable = useStableCallbacks()
  const [menuOpen, setMenuOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [gameOpen, setGameOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const [dialogOrigin, setDialogOrigin] = useState<DialogOrigin>()
  const seatDice = useDice(
    players,
    gameId,
    system,
    teams?.map(([lead]) => lead),
  )
  // why: rolling by hand means the players skipped the first-player offer.
  const rollFor = stable("bagRoll", (player: GamePlayer, tool: DiceTool) => {
    onDiceTool?.()
    seatDice.grid.bag.rollFor(player, tool)
  })
  const dice = {
    ...seatDice,
    grid: { ...seatDice.grid, bag: { ...seatDice.grid.bag, rollFor } },
  }
  const rules = gameRules(system)
  useEffect(() => {
    if (rules?.kind === "text") prefetchRules(rules)
  }, [rules])
  useEffect(() => {
    if (system) prefetchLocalCards(system)
  }, [system])
  const playerCount = teams?.length ?? players.length
  const canPickLayout =
    !layout.locked && (getPlayerGridLayoutOptions(playerCount).length > 1 || Boolean(layout.seats))

  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const closeLayout = useCallback(() => setLayoutOpen(false), [])
  const closeGame = useCallback(() => setGameOpen(false), [])
  const fromMenu = useCallback(
    (run: () => void) => (event?: GestureResponderEvent) => {
      setDialogOrigin(
        event?.nativeEvent ? { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY } : undefined,
      )
      setMenuOpen(false)
      run()
    },
    [],
  )
  const gamePetalOwn = "kind" in game ? game : undefined
  const gameSheet = "kind" in game ? undefined : game
  const pressGame = stable("game", () =>
    gamePetalOwn ? gamePetalOwn.onPress() : setGameOpen(true),
  )
  const pressEnd = stable("end", end.onPress)
  const gamePetal = useStructurallyStable(
    gamePetalOwn
      ? petal(gamePetalOwn)
      : { kind: "setup" as const, label: translate("board:menu.game") },
  )
  const endPetal = useStructurallyStable(petal(end))
  const showDecks = stable("decks", () => onDecks?.())
  const showLog = stable("log", () => onLog?.())
  const decksEnabled = Boolean(onDecks)
  const logEnabled = Boolean(onLog)
  const actions: GameMenuActions = useMemo(
    // why: fan order is upper left, top, upper right, lower left, lower right, so clockwise from the top they read Game, Log, Decks, Layout, End.
    () => [
      { ...endPetal, onPress: fromMenu(pressEnd) },
      { ...gamePetal, onPress: fromMenu(pressGame) },
      {
        kind: "history",
        label: translate("board:menu.log"),
        disabled: !logEnabled,
        onPress: fromMenu(showLog),
      },
      {
        kind: "layout",
        label: translate("board:menu.layout"),
        disabled: !canPickLayout,
        onPress: fromMenu(() => setLayoutOpen(true)),
      },
      {
        kind: "decks",
        label: translate("common:appNavigation.decks"),
        disabled: !decksEnabled,
        onPress: fromMenu(showDecks),
      },
    ],
    [
      canPickLayout,
      decksEnabled,
      endPetal,
      fromMenu,
      gamePetal,
      logEnabled,
      pressEnd,
      pressGame,
      showDecks,
      showLog,
    ],
  )

  // why: an open attack ends only at its own check, so the pentagon sits it out rather than pausing it.
  const attacking = !!armedPlayerId
  const toggleMenu = useCallback(() => {
    if (!attacking) setMenuOpen((current) => !current)
  }, [attacking])
  const pressStatus = stable("status", () => {
    setMenuOpen(false)
    statusLine?.onPress()
  })
  const statusText = statusLine?.text
  const statusTone = statusLine?.tone
  const shownStatusLine = useMemo(
    () =>
      statusText && statusTone
        ? { text: statusText, tone: statusTone, onPress: pressStatus }
        : undefined,
    [pressStatus, statusText, statusTone],
  )

  return {
    menuOpen,
    layoutOpen,
    gameSheet: gameOpen && gameSheet ? { ...gameSheet, onClose: closeGame } : undefined,
    dialogOrigin,
    dice,
    playerCount,
    teamBoard: teams !== undefined,
    layout,
    closeLayout,
    menu: {
      open: menuOpen,
      searching: menuOpen && searching,
      actions,
      signal,
      statusLine: shownStatusLine,
      onToggle: toggleMenu,
      onClose: closeMenu,
    },
    search: menuOpen
      ? {
          system,
          ownerId,
          accountEntry,
          onRules,
          onSearchingChange: setSearching,
          onLeave: closeMenu,
          go: {
            history: onHistory,
            account: onAccount,
            settings: onSettings,
            support: onSupport,
            decks: onDecks,
            join: gameSheet?.onJoin,
            host: gameSheet?.onHost,
          },
        }
      : undefined,
  }
}

function petal({ onPress: _onPress, ...shown }: BoardPetal) {
  return shown
}

export type GameBoardProps = Omit<
  GameBoardStageProps,
  "playerCount" | "teamBoard" | "layoutVariant" | "menu" | "windowOverlay"
> & { chrome: BoardChrome }

export function GameBoard({ chrome, ...stage }: GameBoardProps) {
  const { search, layout } = chrome
  return (
    <>
      <GameBoardStage
        {...stage}
        playerCount={chrome.playerCount}
        teamBoard={chrome.teamBoard}
        layoutVariant={layout.value}
        menu={chrome.menu}
        windowOverlay={search ? <BoardSearch {...search} /> : null}
      />
      <ResultLiveRegion testID="dice-announcer" message={chrome.dice.webMessage} />
      {chrome.gameSheet ? <GameSheet {...chrome.gameSheet} origin={chrome.dialogOrigin} /> : null}
      {chrome.layoutOpen ? (
        <LayoutDialog
          playerCount={chrome.playerCount}
          layout={layout}
          origin={chrome.dialogOrigin}
          onClose={chrome.closeLayout}
        />
      ) : null}
    </>
  )
}

function LayoutDialog({
  playerCount,
  layout: { value, onChange, seats },
  origin,
  onClose,
}: {
  playerCount: number
  layout: BoardChromeOptions["layout"]
  origin?: DialogOrigin
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <DialogCard
      visible
      onClose={onClose}
      origin={origin}
      backdropTestID="layout-picker-backdrop"
      backdropAccessibilityLabel={translate("board:menu.closeLayoutChooser")}
      dialogTestID="layout-picker-dialog"
      accessibilityViewIsModal
      wide
    >
      <ScrollView
        testID="layout-picker-scroll"
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $layoutContent])}
      >
        <Text tx="board:menu.layout" preset="subheading" style={themed($dialogText)} />
        {getPlayerGridLayoutOptions(playerCount).length > 1 ? (
          <PlayerLayoutPicker
            playerCount={playerCount}
            value={value}
            testID="layout"
            onChange={(next) => {
              onChange(next)
              onClose()
            }}
          />
        ) : null}
        {seats ? (
          <>
            <Text tx="board:seats.title" preset="subheading" style={themed($dialogText)} />
            {seats}
          </>
        ) : null}
      </ScrollView>
      <Button
        tx={seats ? "common:done" : "common:cancel"}
        style={themed($dialogButton)}
        onPress={onClose}
      />
    </DialogCard>
  )
}

function GameSheet({
  turnsStore,
  onChessChange,
  onNewGame,
  onJoin,
  onHost,
  origin,
  onClose,
}: GameSheetOptions & { origin?: DialogOrigin; onClose: () => void }) {
  const { themed } = useAppTheme()
  const leaveFor = (run: (() => void) | undefined) => () => {
    onClose()
    run?.()
  }
  return (
    <DialogCard
      visible
      onClose={onClose}
      origin={origin}
      backdropTestID="game-sheet-backdrop"
      backdropAccessibilityLabel={translate("board:gameSheet.close")}
      dialogTestID="game-sheet"
      accessibilityViewIsModal
      wide
    >
      <ScrollView
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $layoutContent])}
      >
        <Text tx="board:menu.game" preset="subheading" style={themed($dialogText)} />
        <TurnsChoice repository={turnsStore} onChessChange={onChessChange} />
      </ScrollView>
      <Button
        testID="game-sheet-new-game"
        tx="board:gameSheet.newGame"
        disabled={!onNewGame}
        style={themed($dialogButton)}
        onPress={leaveFor(onNewGame)}
      />
      {onJoin ? (
        <Button
          testID="game-sheet-join"
          tx="board:gameSheet.join"
          style={themed($dialogButton)}
          onPress={leaveFor(onJoin)}
        />
      ) : null}
      {onHost ? (
        <Button
          testID="game-sheet-host"
          tx="board:gameSheet.host"
          style={themed($dialogButton)}
          onPress={leaveFor(onHost)}
        />
      ) : null}
    </DialogCard>
  )
}

const $layoutContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
const $dialogButton: ThemedStyle<ViewStyle> = () => ({ minHeight: 48 })
