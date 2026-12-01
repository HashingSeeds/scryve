import { createContext, useContext, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"

import { Button } from "@/components/Button"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { useConfirmedFree } from "@/features/billing/useConfirmedFree"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { newGameTabs } from "@/features/game/gameTypes"
import type { LocalGameAccountInput, LocalGameRepository } from "@/features/game/localPersistence"
import { unsettledGame } from "@/features/game/localSession"
import {
  boardSetupFrom,
  deriveGameSetup,
  gameDraftReducer,
  initialGameDraft,
  SETTING_KINDS,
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

type BoardSetup = LocalSetup & { account?: LocalGameAccountInput }

export interface GameSettingsProps {
  open: boolean
  game: LocalGame
  repository: LocalGameRepository
  ownerId?: string
  onClose: () => void
  onLayout: (layout: PlayerGridLayoutVariant) => void
  onStart: (setup: BoardSetup, options?: { replacesDiscarded?: boolean }) => void
  /** why: a match game settled before Keep playing has already left storage, so the board shows what replaced it. */
  onSettled: () => void
  onChessChange?: (minutes: ChessBankMinutes | undefined) => void
  onNewGame?: () => void
  onJoin?: () => void
  onHost?: () => void
}

/**
 * why: the local board's Game sheet edits the board's own setup. A fresh or finished board starts its
 * next board with each change at once. Once a game is in play, a next-game change asks the Finish current
 * game question first, after the sheet has gone, since iOS presents nothing while a sheet leaves.
 */
export function GameSettings({ open, onClose, ownerId, onSettled, ...sheet }: GameSettingsProps) {
  const { repository, onStart } = sheet
  const { finishCurrentThen, sheet: question } = useFinishCurrentGame({
    ownerId,
    repository,
    onSettled,
  })
  const presence = useSheetPresence(open ? true : undefined)
  const afterClose = useRef<() => void>(undefined)

  function startNext(setup: BoardSetup) {
    if (!unsettledGame(repository)) return onStart(setup)
    afterClose.current = () =>
      finishCurrentThen((previous) =>
        onStart(setup, { replacesDiscarded: previous?.how === "discarded" }),
      )
    onClose()
  }

  return (
    <>
      {presence.shown ? (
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
          onNext={startNext}
        />
      ) : null}
      {question}
    </>
  )
}

// why: one read of storage per render decides both the dimmed rows and whether a change asks first.
const AppliesNextGame = createContext(false)

const BoardRow: SettingRow = ({ setting, children }) => {
  const { themed } = useAppTheme()
  const later = useContext(AppliesNextGame) && SETTING_KINDS[setting] === "nextGame"
  if (!later) return children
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
  game,
  repository,
  onClose,
  onDismissed,
  onLayout,
  onNext,
  onChessChange,
  onNewGame,
  onJoin,
  onHost,
}: Omit<GameSettingsProps, "open" | "ownerId" | "onStart" | "onSettled"> & {
  visible: boolean
  onDismissed: () => void
  onNext: (setup: BoardSetup) => void
}) {
  const { themed } = useAppTheme()
  const confirmedFree = useConfirmedFree()
  const [defaults] = useState(() => repository.loadSettings())
  const [recentSetups] = useState(() => repository.loadRecentSetups())
  const tabs = useMemo(
    () =>
      newGameTabs({
        chosen: defaults.defaultSystem
          ? { system: defaults.defaultSystem, format: defaults.defaultFormat }
          : undefined,
        recent: recentSetups.map((recent) =>
          recent.mode === "local" ? recent.game : recent.lobby,
        ),
        connected: false,
      }),
    [defaults, recentSetups],
  )
  // why: the board is the draft, so Keep playing, or a refused start, leaves every row as the board shows it.
  const draft = useMemo(() => initialGameDraft({ defaults, initialGame: game }), [defaults, game])
  const setup = deriveGameSetup(draft, { connected: false })
  const later = unsettledGame(repository) !== undefined

  function change(setting: GameSetting, action: GameDraftAction) {
    const next = gameDraftReducer(draft, action)
    if (SETTING_KINDS[setting] === "now" && game.status === "active")
      return onLayout(deriveGameSetup(next, { connected: false }).layout)
    const nextSetup = boardSetupFrom(next, game)
    if (nextSetup) onNext(nextSetup)
  }

  const leaveFor = (run: (() => void) | undefined) => () => {
    onClose()
    run?.()
  }

  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID="game-sheet">
      <AppliesNextGame value={later}>
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed([$sheetScrollContent, $sections])}
        >
          <View style={themed($titleRow)}>
            <Text tx="board:menu.game" preset="subheading" accessibilityRole="header" />
            {later ? <NextGameTag /> : null}
          </View>
          <GameSetupFields
            draft={draft}
            setup={setup}
            tabs={tabs}
            connected={false}
            seatNames={game.players.map(({ name }) => name)}
            repository={repository}
            onChessChange={onChessChange}
            Row={BoardRow}
            onChooseType={(gameType) =>
              gameType.id !== setup.typeId &&
              change("gameType", { type: "chooseGameType", gameType, confirmedFree })
            }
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
          <SetupOptionsFields
            draft={draft}
            setup={setup}
            matchOffered
            clockOffered
            Row={BoardRow}
            onChange={(patch, setting) => change(setting, { type: "set", patch })}
            onToggleMatch={(on) => change("match", { type: "toggleMatch", on })}
          />
        </ScrollView>
      </AppliesNextGame>
      <Button
        testID="game-sheet-new-game"
        tx="board:gameSheet.newGame"
        disabled={!onNewGame}
        style={themed($button)}
        onPress={leaveFor(onNewGame)}
      />
      {onJoin ? (
        <Button
          testID="game-sheet-join"
          tx="board:gameSheet.join"
          style={themed($button)}
          onPress={leaveFor(onJoin)}
        />
      ) : null}
      {onHost ? (
        <Button
          testID="game-sheet-host"
          tx="board:gameSheet.host"
          style={themed($button)}
          onPress={leaveFor(onHost)}
        />
      ) : null}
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
const $button: ThemedStyle<ViewStyle> = () => ({ minHeight: 48 })
