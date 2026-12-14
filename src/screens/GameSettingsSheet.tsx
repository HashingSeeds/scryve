import { createContext, useContext, useMemo, useRef, useState } from "react"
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
import type { LocalSetup } from "@/features/game/recentSetups"
import type { ChessBankMinutes } from "@/features/game/turnTab"
import type { LocalGame } from "@/features/game/types"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { GameSetupFields, SetupOptionsFields, type SettingRow } from "./NewGameSections"
import type { MatchBestOf } from "../../convex/lib/matchResults"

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
  /** why: a next-game change on a board with nothing to settle replaces it at once. */
  onStart: (setup: BoardSetup) => void
  /** why: a next-game change that settles first, run once the sheet has gone, since iOS presents nothing while a sheet leaves. */
  onAsk: (setup: BoardSetup) => void
  onChessChange?: (minutes: ChessBankMinutes | undefined) => void
  onNewGame?: () => void
  onJoin?: () => void
  onHost?: () => void
}

/** why: the local board's Game sheet edits the board's own setup with setup's own fields and rules. */
export function GameSettings({ open, onClose, onAsk, ...sheet }: GameSettingsProps) {
  const presence = useSheetPresence(open ? true : undefined)
  const afterClose = useRef<() => void>(undefined)
  return presence.shown ? (
    <GameSettingsSheet
      {...sheet}
      visible={presence.visible}
      onClose={onClose}
      onDismissed={() => {
        presence.onDismissed()
        const run = afterClose.current
        afterClose.current = undefined
        run?.()
      }}
      onAsk={(setup) => {
        afterClose.current = () => onAsk(setup)
        onClose()
      }}
    />
  ) : null
}

const BoardState = createContext({ asks: false, finished: false })

const BoardRow: SettingRow = ({ setting, children }) => {
  const { themed } = useAppTheme()
  const { asks, finished } = useContext(BoardState)
  const kind = SETTING_KINDS[setting]
  if ((kind === "board" && finished) || (kind === "beforePlay" && asks)) return null
  if (kind !== "nextGame" || !asks) return children
  return (
    <View>
      <View style={$dimmed}>{children}</View>
      {setting === "gameType" ? null : <NextGameTag style={themed($rowTag)} />}
    </View>
  )
}

function NextGameTag({ style }: { style?: TextStyle }) {
  const { themed } = useAppTheme()
  return (
    <Text
      size="xs"
      weight="medium"
      tx="board:gameSheet.nextGame"
      style={[themed($tag), style]}
      testID="game-sheet-next-game"
    />
  )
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
  onAsk,
  onChessChange,
  onNewGame,
  onJoin,
  onHost,
}: Omit<GameSettingsProps, "open"> & { visible: boolean; onDismissed: () => void }) {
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

  function chooseGameType(gameType: GameType) {
    setPickingGame(false)
    if (gameType.id !== setup.typeId) {
      change("gameType", { type: "chooseGameType", gameType, confirmedFree })
    }
  }

  function change(setting: GameSetting, action: GameDraftAction) {
    const next = gameDraftReducer(draft, action)
    if (setting === "layout") return onLayout(deriveGameSetup(next, { connected: false }).layout)
    if (setting === "match")
      return onMatch?.(deriveGameSetup(next, { connected: false }).matchBestOf)
    const nextSetup = boardSetupFrom(next, board)
    if (!nextSetup) return
    if (asks) return onAsk(nextSetup)
    // why: storage can refuse the new board (a full web quota); the board stays as it was and says so here.
    try {
      onStart(nextSetup)
      setStartError(undefined)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const leaveFor = (run: (() => void) | undefined) => () => {
    onClose()
    run?.()
  }

  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID="game-sheet">
      {pickingGame ? (
        <GamePickerBody
          tabs={tabs}
          recentTypes={recentTypes}
          selectedId={setup.typeId}
          counterDetail={(type) =>
            gameTypeCounterDetail(
              type,
              type.variant ? Math.max(draft.playerCount, VARIANT_MIN_SEATS) : draft.playerCount,
            )
          }
          onClose={() => setPickingGame(false)}
          onChoose={chooseGameType}
        />
      ) : (
        <>
          <BoardState value={boardState}>
            <ScrollView
              style={themed($sheetScroll)}
              contentContainerStyle={themed([$sheetScrollContent, $sections])}
            >
              <View style={themed($titleRow)}>
                <Text tx="board:menu.game" preset="subheading" accessibilityRole="header" />
                {asks ? <NextGameTag /> : null}
              </View>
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
            <Button
              testID="game-sheet-new-game"
              tx="board:gameSheet.newGame"
              disabled={!onNewGame}
              style={themed($actionButton)}
              textStyle={$actionText}
              onPress={leaveFor(onNewGame)}
            />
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
const $titleRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $dimmed: ViewStyle = { opacity: 0.4 }
const $tag: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.text })
const $rowTag: ThemedStyle<TextStyle> = () => ({ position: "absolute", top: 0, end: 0 })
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
