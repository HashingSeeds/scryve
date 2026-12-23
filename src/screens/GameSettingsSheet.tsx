import { createContext, useContext, useMemo, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { TeamPicker } from "@/components/TeamPicker"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { useConfirmedFree } from "@/features/billing/useConfirmedFree"
import { GamePickerBody } from "@/features/game/GamePicker"
import {
  gameTypeCounterDetail,
  newGameTabs,
  recentGameTypes,
  type GameType,
} from "@/features/game/gameTypes"
import type { LocalGameAccountInput, LocalGameRepository } from "@/features/game/localPersistence"
import {
  boardSetupFrom,
  deriveGameSetup,
  draftPlayers,
  gameDraftReducer,
  initialGameDraft,
  SETTING_KINDS,
  VARIANT_MIN_SEATS,
  withTeamColors,
  type GameDraftAction,
  type GameSetting,
} from "@/features/game/newGameDraft"
import type { PlayerGridLayoutVariant } from "@/features/game/playerLayouts"
import {
  counterValueLabel,
  playFormatLabel,
  playSystemShortLabel,
} from "@/features/game/playSystems"
import type { LocalSetup } from "@/features/game/recentSetups"
import type { ChessBankMinutes } from "@/features/game/turnTab"
import type { LocalGame } from "@/features/game/types"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { GameSetupFields, SetupOptionsFields, type SettingRow } from "./NewGameSections"
import type { MatchBestOf } from "../../convex/lib/matchResults"

const PlainRow: SettingRow = ({ children }) => children

type BoardSetup = LocalSetup & { account?: LocalGameAccountInput }

export interface GameSettingsProps {
  open: boolean
  /** why: the board a next-game change replaces: the one shown, or the one waiting to follow a finished game. */
  board: LocalGame
  /** why: whether a next-game change settles the shown game first (`settlesFirst`), decided by the screen from what it shows. */
  asks: boolean
  /** why: a finished board no longer changes, so its own layout is not offered. */
  finished: boolean
  repository: LocalGameRepository
  onClose: () => void
  onLayout: (layout: PlayerGridLayoutVariant) => void
  onMatch?: (bestOf: MatchBestOf | undefined) => void
  /** why: a change on a board with nothing played yet replaces it at once. */
  onStart: (setup: BoardSetup) => void
  /** why: the finish question renders in this sheet, because iOS presents nothing over it. */
  onLeave?: () => void
  /** why: the drafted next game, started once the current one is already settled. */
  onCommit?: (setup: BoardSetup) => void
  prompt?: ReactNode
  drafting?: boolean
  onClosed?: () => void
  onChessChange?: (minutes: ChessBankMinutes | undefined) => void
  onJoin?: () => void
  onHost?: () => void
}

/** why: the local board's Game sheet edits the board's own setup with setup's own fields and rules. */
export function GameSettings({ open, onClose, onClosed, ...sheet }: GameSettingsProps) {
  const presence = useSheetPresence(open ? true : undefined)
  return presence.shown ? (
    <GameSettingsSheet
      {...sheet}
      visible={presence.visible}
      onClose={onClose}
      onDismissed={() => {
        presence.onDismissed()
        onClosed?.()
      }}
    />
  ) : null
}

const BoardState = createContext({ asks: false, finished: false })

const BoardRow: SettingRow = ({ setting, children }) => {
  const { asks, finished } = useContext(BoardState)
  const kind = SETTING_KINDS[setting]
  if (
    (kind === "board" && finished) ||
    (kind === "beforePlay" && asks) ||
    (kind === "nextGame" && asks)
  )
    return null
  return children
}

function GameSettingsSheet({
  visible,
  board,
  asks,
  finished,
  repository,
  onClose,
  onDismissed,
  onLayout,
  onMatch,
  onStart,
  onLeave,
  onCommit,
  prompt,
  drafting = false,
  onChessChange,
  onJoin,
  onHost,
}: Omit<GameSettingsProps, "open" | "onClosed"> & { visible: boolean; onDismissed: () => void }) {
  const { themed } = useAppTheme()
  const confirmedFree = useConfirmedFree()
  const [defaults] = useState(() => repository.loadSettings())
  const [recentSetups] = useState(() => repository.loadRecentSetups())
  const recentPlayed = useMemo(
    () => recentSetups.map((recent) => (recent.mode === "local" ? recent.game : recent.lobby)),
    [recentSetups],
  )
  const tabs = useMemo(
    () =>
      newGameTabs({
        chosen: defaults.defaultSystem
          ? { system: defaults.defaultSystem, format: defaults.defaultFormat }
          : undefined,
        played: defaults.playedSystems,
        recent: recentPlayed,
        connected: false,
      }),
    [defaults, recentPlayed],
  )
  const recentTypes = useMemo(
    () => recentGameTypes({ tabs, recent: recentPlayed }),
    [tabs, recentPlayed],
  )
  // why: the board is the draft, so Keep playing, or a refused start, leaves every row as the board shows it.
  const draft = useMemo(() => initialGameDraft({ defaults, initialGame: board }), [defaults, board])
  const setup = deriveGameSetup(draft, { connected: false })
  const seats = withTeamColors(draft.appearances, setup.teams, draft.teamColorDraft)
  const { players } = draftPlayers(draft, seats)
  const boardState = useMemo(() => ({ asks, finished }), [asks, finished])
  const [startError, setStartError] = useState<string>()
  const [pickingGame, setPickingGame] = useState(false)
  // why: the form is a snapshot of the game being left. Later landings must not rewrite it.
  const [setupDraft, setSetupDraft] = useState<ReturnType<typeof initialGameDraft> | null>(null)
  if (drafting && setupDraft === null) setSetupDraft(draft)
  if (!drafting && setupDraft !== null) setSetupDraft(null)
  const form = setupDraft ?? draft
  const formSetup = deriveGameSetup(form, { connected: false })
  const formSeats = withTeamColors(form.appearances, formSetup.teams, form.teamColorDraft)
  const formPlayers = draftPlayers(form, formSeats).players
  const currentGame = joinParts([
    board.system
      ? board.format
        ? playFormatLabel(board.system, board.format)
        : playSystemShortLabel(board.system)
      : undefined,
    translate("play:summary.playerCount", { count: board.players.length }),
    counterValueLabel(board.system, board.startingLife),
  ])

  function editForm(action: GameDraftAction) {
    setSetupDraft((current) => gameDraftReducer(current ?? draft, action))
  }

  function chooseGameType(gameType: GameType) {
    setPickingGame(false)
    const currentId = (setupDraft ? formSetup : setup).typeId
    if (gameType.id === currentId) return
    const action = { type: "chooseGameType" as const, gameType, confirmedFree }
    if (drafting) editForm(action)
    else change("gameType", action)
  }

  function change(setting: GameSetting, action: GameDraftAction) {
    if (asks && SETTING_KINDS[setting] === "nextGame") return
    const next = gameDraftReducer(draft, action)
    if (setting === "layout") return onLayout(deriveGameSetup(next, { connected: false }).layout)
    if (setting === "match")
      return onMatch?.(deriveGameSetup(next, { connected: false }).matchBestOf)
    const nextSetup = boardSetupFrom(next, board)
    if (!nextSetup) return
    // why: storage can refuse the new board (a full web quota); the board stays as it was and says so here.
    try {
      onStart(nextSetup)
      setStartError(undefined)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  function commitForm() {
    if (!onCommit) return
    const nextSetup = boardSetupFrom(setupDraft ?? draft, board)
    if (!nextSetup) return
    try {
      onCommit(nextSetup)
      setStartError(undefined)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const leaveFor = (run: (() => void) | undefined) => () => {
    onClose()
    run?.()
  }

  const shown = setupDraft ?? draft
  const shownSetup = setupDraft ? formSetup : setup
  const shownCount = shown.playerCount

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      dismissible={!prompt}
      size={drafting ? "full" : "fit"}
      fitContent={Boolean(prompt)}
      testID="game-sheet"
    >
      {prompt ? (
        prompt
      ) : pickingGame ? (
        <GamePickerBody
          tabs={tabs}
          recentTypes={recentTypes}
          selectedId={shownSetup.typeId}
          counterDetail={(type) =>
            gameTypeCounterDetail(
              type,
              type.variant ? Math.max(shownCount, VARIANT_MIN_SEATS) : shownCount,
            )
          }
          onClose={() => setPickingGame(false)}
          onChoose={chooseGameType}
        />
      ) : drafting ? (
        <View testID="game-sheet-setup" style={$draftPage}>
          <ScrollView
            style={themed($draftScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $sections])}
          >
            <Text tx="play:newGame.newTitle" preset="subheading" accessibilityRole="header" />
            {startError ? <AlertNote text={startError} /> : null}
            <GameSetupFields
              draft={form}
              setup={formSetup}
              tabs={tabs}
              recentTypes={recentTypes}
              connected={false}
              seatNames={formPlayers.map(({ name }) => name)}
              repository={repository}
              Row={PlainRow}
              pickTypedOnDone
              onChooseType={chooseGameType}
              onOpenGamePicker={() => setPickingGame(true)}
              onPlayerCount={(count) =>
                count !== form.playerCount &&
                editForm({ type: "choosePlayerCount", count, confirmedFree })
              }
              onStartingLife={(startingLife) =>
                startingLife !== form.startingLife &&
                editForm({ type: "set", patch: { startingLife } })
              }
              onModeChoices={(modeChoices) => editForm({ type: "set", patch: { modeChoices } })}
            />
            {formSetup.teams ? (
              <TeamPicker
                players={formPlayers}
                teams={formSetup.teams}
                onSwap={(first, second) =>
                  editForm({
                    type: "swapSeats",
                    first,
                    second,
                    teamColors: formSetup.teams?.map(([lead]) => formSeats[lead].color) ?? [],
                  })
                }
              />
            ) : null}
            <SetupOptionsFields
              draft={form}
              setup={formSetup}
              matchOffered
              clockOffered
              onChange={(patch) => editForm({ type: "set", patch })}
              onToggleMatch={(on) => editForm({ type: "toggleMatch", on })}
            />
          </ScrollView>
          <Button
            testID="game-sheet-start"
            tx="play:startGame"
            preset="primary"
            onPress={commitForm}
          />
        </View>
      ) : (
        <>
          <BoardState value={boardState}>
            <ScrollView
              style={themed($sheetScroll)}
              contentContainerStyle={themed([$sheetScrollContent, $sections])}
            >
              <Text tx="board:menu.game" preset="subheading" accessibilityRole="header" />
              {asks ? <Text testID="game-sheet-current" size="xs" text={currentGame} /> : null}
              {startError ? <AlertNote text={startError} /> : null}
              <GameSetupFields
                draft={draft}
                setup={setup}
                tabs={tabs}
                recentTypes={recentTypes}
                connected={false}
                seatNames={players.map(({ name }) => name)}
                repository={repository}
                onChessChange={onChessChange}
                Row={BoardRow}
                pickTypedOnDone
                onChooseType={chooseGameType}
                onOpenGamePicker={() => setPickingGame(true)}
                onPlayerCount={(count) =>
                  count !== draft.playerCount &&
                  change("players", { type: "choosePlayerCount", count, confirmedFree })
                }
                onStartingLife={(startingLife) =>
                  startingLife !== draft.startingLife &&
                  change("startingLife", { type: "set", patch: { startingLife } })
                }
                onModeChoices={(modeChoices) =>
                  change("modes", { type: "set", patch: { modeChoices } })
                }
              />
              {setup.teams ? (
                <BoardRow setting="teams">
                  <TeamPicker
                    players={players}
                    teams={setup.teams}
                    onSwap={(first, second) =>
                      change("teams", {
                        type: "swapSeats",
                        first,
                        second,
                        teamColors: setup.teams?.map(([lead]) => seats[lead].color) ?? [],
                      })
                    }
                  />
                </BoardRow>
              ) : null}
              <SetupOptionsFields
                draft={draft}
                setup={setup}
                matchOffered
                matchState={board.match}
                clockOffered
                Row={BoardRow}
                onChange={(patch, setting) => change(setting, { type: "set", patch })}
                onToggleMatch={(on) => change("match", { type: "toggleMatch", on })}
              />
            </ScrollView>
          </BoardState>
          <View style={themed($actionRow)}>
            {asks && onLeave ? (
              <Button
                testID="game-sheet-new-game"
                tx="board:gameSheet.newGame"
                style={themed($actionButton)}
                textStyle={$actionText}
                onPress={onLeave}
              />
            ) : null}
            {onJoin ? (
              <Button
                testID="game-sheet-join"
                tx="board:gameSheet.join"
                style={themed($actionButton)}
                textStyle={$actionText}
                onPress={leaveFor(onJoin)}
              />
            ) : null}
            {onHost ? (
              <Button
                testID="game-sheet-host"
                tx="board:gameSheet.host"
                style={themed($actionButton)}
                textStyle={$actionText}
                onPress={leaveFor(onHost)}
              />
            ) : null}
          </View>
        </>
      )}
    </Sheet>
  )
}

const $sections: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $draftPage: ViewStyle = { flex: 1, minHeight: 0 }
const $draftScroll: ThemedStyle<ViewStyle> = (theme) => ({
  ...$sheetScroll(theme),
  flexGrow: 1,
})
const $actionRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xxs,
  marginBottom: -spacing.md,
})
const $actionButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  paddingHorizontal: spacing.xs,
  minHeight: 48,
})
const $actionText: TextStyle = { fontSize: 14, lineHeight: 21 }
