import { createContext, useContext, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"
import { useMutation } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { PlayerLayoutPicker } from "@/components/PlayerLayoutPicker"
import { PlayerMark } from "@/components/PlayerMark"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { TeamPicker } from "@/components/TeamPicker"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { useConfirmedFree } from "@/features/billing/useConfirmedFree"
import type { ConnectedBoardView } from "@/features/connected/boardView"
import type { ReportablePlayer } from "@/features/connected/PlayerActionsDialog"
import { MAX_PLAYERS, PLAYER_COLORS } from "@/features/game/domain"
import { GamePickerBody } from "@/features/game/GamePicker"
import {
  gameTypeCounterDetail,
  newGameTabs,
  recentGameTypes,
  type GameType,
} from "@/features/game/gameTypes"
import { localGameRepository, type LocalGameRepository } from "@/features/game/localPersistence"
import {
  deriveGameSetup,
  draftPlayers,
  gameDraftReducer,
  SETTING_KINDS,
  VARIANT_MIN_SEATS,
  withTeamColors,
  type GameDraft,
  type GameDraftAction,
  type GameSetting,
} from "@/features/game/newGameDraft"
import {
  getPlayerGridLayoutOptions,
  type PlayerGridLayoutVariant,
} from "@/features/game/playerLayouts"
import {
  counterValueLabel,
  playFormatLabel,
  playSystemShortLabel,
} from "@/features/game/playSystems"
import { TurnsChoice } from "@/features/game/TurnsChoice"
import type { ChessBankMinutes } from "@/features/game/turnTab"
import { modeChoicesOf } from "@/features/modes/ModeSetupFields"
import type { TxKeyPath } from "@/i18n"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { GameSetupFields, SetupOptionsFields, type SettingRow } from "./NewGameSections"
import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { PLAYER_MARK_SHAPES, shapeForSeat, shownMarkShape } from "../../convex/lib/appearance"
import type { ActiveSetupPatch } from "../../convex/lib/games/setup"
import { isTeamVariant } from "../../convex/lib/teamVariants"
import { isTreacheryPlayerCount } from "../../convex/lib/treachery"

const REPORT_REVIEW_HOURS = 24
const NOTE_MAX_LENGTH = 500

const REPORT_REASONS = [
  { id: "offensive_username", labelTx: "connected:playerActions.reasons.offensiveUsername" },
  { id: "harassment", labelTx: "connected:playerActions.reasons.harassment" },
  { id: "impersonation", labelTx: "connected:playerActions.reasons.impersonation" },
  { id: "other", labelTx: "connected:playerActions.reasons.other" },
] as const satisfies readonly { id: string; labelTx: TxKeyPath }[]

type ReportReason = (typeof REPORT_REASONS)[number]["id"]

type ReportPlayer = (args: {
  publicId: string
  playerId: Id<"gamePlayers">
  reason: ReportReason
  note?: string
}) => Promise<unknown>

type BlockPlayer = (args: { publicId: string; playerId: Id<"gamePlayers"> }) => Promise<unknown>

export interface ConnectedGameSettingsProps {
  open: boolean
  publicId: string
  game: ConnectedBoardView
  cloud: boolean
  allowModeration?: boolean
  layout: PlayerGridLayoutVariant
  layoutCount: number
  teams?: readonly (readonly string[])[]
  players: readonly ReportablePlayer[]
  awayPlayerIds?: readonly string[]
  repository?: LocalGameRepository
  onClose: () => void
  onLayout: (layout: PlayerGridLayoutVariant) => void
  onChessChange?: (minutes: ChessBankMinutes | undefined) => void
  onUpdateSetup?: (patch: ActiveSetupPatch) => Promise<void>
  onAskNextGame?: (patch: ActiveSetupPatch) => void
  onWatch?: () => void
  onRole?: () => void
}

function connectedGameDraft(
  game: ConnectedBoardView,
  layout: PlayerGridLayoutVariant,
  teams: readonly (readonly string[])[] | undefined,
): GameDraft {
  const sorted = [...game.players].sort((a, b) => a.seat - b.seat)
  const seatIndexOf = new Map(sorted.map((player, index) => [player.playerId, index]))
  const teamDraft =
    isTeamVariant(game.variant) && teams
      ? teams.map((group) =>
          group.flatMap((id) => {
            const index = seatIndexOf.get(id)
            return index === undefined ? [] : [index]
          }),
        )
      : []
  return {
    system: game.system,
    format: game.system ? (game.format ?? game.ruleset) : undefined,
    startingLife: game.startingLife,
    playerCount: game.playerCount,
    chosenLayout: layout,
    names: Array.from({ length: MAX_PLAYERS }, (_, index) => sorted[index]?.displayName ?? ""),
    appearances: Array.from({ length: MAX_PLAYERS }, (_, index) => ({
      color: sorted[index]?.color ?? PLAYER_COLORS[index],
      shape:
        (sorted[index] ? shownMarkShape(sorted[index]) : undefined) ??
        shapeForSeat(index + 1, PLAYER_MARK_SHAPES),
    })),
    treacheryChosen: game.variant === "treachery",
    archenemyChosen: game.variant === "archenemy",
    modeChoices: modeChoicesOf(game.modeSetup),
    teamsChosen: isTeamVariant(game.variant),
    teamDraft,
    teamColorDraft: teamDraft.map(([lead]) => sorted[lead]?.color),
    meSeat: undefined,
    deck: undefined,
    deckName: "",
    matchOn: Boolean(game.match),
    chosenBestOf: game.match?.bestOf,
    clockMode: "off",
    chosenClockMinutes: undefined,
    hostOn: "cloud",
    formatPicked: false,
  }
}

function activeSetupPatchFrom(next: GameDraft, connectedTabs: boolean): ActiveSetupPatch {
  const derived = deriveGameSetup(next, { connected: connectedTabs })
  const system = next.system ?? "none"
  const format = next.system ? (next.format ?? null) : null
  const ruleset = next.system ? (next.format ?? "custom") : "custom"
  return {
    system,
    format,
    ruleset,
    variant: derived.gameSetup.variant ?? null,
    playerCount: next.playerCount,
    startingLife: next.startingLife,
    modeSetup: derived.gameSetup.modeSetup ?? null,
    ...(derived.teams ? { teams: derived.teams.map((group) => [...group]) } : {}),
  }
}

/** why: the connected board's Game sheet mirrors local's Game sheet, with host editing and compact player actions. */
export function ConnectedGameSettings({
  open,
  onClose,
  onAskNextGame,
  onWatch,
  onRole,
  ...sheet
}: ConnectedGameSettingsProps) {
  const presence = useSheetPresence(open ? true : undefined)
  const afterClose = useRef<() => void>(undefined)
  const defer = (run: () => void) => {
    afterClose.current = run
    onClose()
  }
  if (!presence.shown) return null
  const sheetProps = {
    ...sheet,
    visible: presence.visible,
    onClose,
    onDismissed: () => {
      presence.onDismissed()
      const run = afterClose.current
      afterClose.current = undefined
      run?.()
    },
    onAskNextGame: onAskNextGame
      ? (patch: ActiveSetupPatch) => defer(() => onAskNextGame(patch))
      : undefined,
    onWatch: onWatch ? () => defer(onWatch) : undefined,
    onRole: onRole ? () => defer(onRole) : undefined,
  }
  return sheet.cloud && sheet.allowModeration !== false ? (
    <CloudConnectedGameSettingsSheet {...sheetProps} />
  ) : (
    <ConnectedGameSettingsSheet {...sheetProps} />
  )
}

type ConnectedGameSettingsSheetProps = Omit<ConnectedGameSettingsProps, "open"> & {
  visible: boolean
  onDismissed: () => void
  onReport?: ReportPlayer
  onBlock?: BlockPlayer
}

/** why: nearby games run without a ConvexProvider, so Convex hooks only mount for cloud boards. */
function CloudConnectedGameSettingsSheet(
  props: Omit<ConnectedGameSettingsSheetProps, "onReport" | "onBlock">,
) {
  const report = useMutation(api.moderation.reportPlayer)
  const block = useMutation(api.moderation.blockPlayer)
  return <ConnectedGameSettingsSheet {...props} onReport={report} onBlock={block} />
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

function ConnectedGameSettingsSheet({
  visible,
  publicId,
  game,
  cloud,
  layout,
  layoutCount,
  teams,
  players,
  awayPlayerIds = [],
  repository = localGameRepository,
  onClose,
  onDismissed,
  onLayout,
  onChessChange,
  onUpdateSetup,
  onAskNextGame,
  onWatch,
  onRole,
  onReport,
  onBlock,
}: ConnectedGameSettingsSheetProps) {
  const { themed } = useAppTheme()
  const confirmedFree = useConfirmedFree()
  const [defaults] = useState(() => repository.loadSettings())
  const [recentSetups] = useState(() => repository.loadRecentSetups())
  const [setupError, setSetupError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState<ReportablePlayer>()
  const [reason, setReason] = useState<ReportReason>("offensive_username")
  const [note, setNote] = useState("")
  const [moderationBusy, setModerationBusy] = useState(false)
  const [moderationError, setModerationError] = useState<string>()
  const [moderationDone, setModerationDone] = useState<string>()
  const [pickingGame, setPickingGame] = useState(false)

  const active = game.status === "active"
  const finished = !active
  const canEditSetup = cloud && game.isHost && active && onUpdateSetup !== undefined
  const asks = game.played || (game.match?.gameNumber ?? 1) > 1
  const allClaimed =
    game.allDeviceClaimed === true &&
    isTreacheryPlayerCount(game.players.length) &&
    game.players.length === game.playerCount
  const connectedTabs = game.variant === "treachery" || allClaimed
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
        connected: connectedTabs,
      }),
    [connectedTabs, defaults, recentPlayed],
  )
  const recentTypes = useMemo(
    () => recentGameTypes({ tabs, recent: recentPlayed }),
    [tabs, recentPlayed],
  )
  const draft = useMemo(() => connectedGameDraft(game, layout, teams), [game, layout, teams])
  const setup = deriveGameSetup(draft, { connected: connectedTabs })
  const seats = withTeamColors(draft.appearances, setup.teams, draft.teamColorDraft)
  const { players: draftSeats } = draftPlayers(draft, seats)
  const boardState = useMemo(() => ({ asks, finished }), [asks, finished])

  const minPlayers = Math.max(2, game.minSetupPlayers ?? game.playerCount)
  const matchState = useMemo(
    () =>
      game.match
        ? {
            bestOf: game.match.bestOf,
            gameNumber: game.match.gameNumber,
            wins: game.match.seats.map((seat) => seat.gamesWon),
          }
        : undefined,
    [game.match],
  )
  const opponents = useMemo(() => players.filter((player) => !player.controlledByMe), [players])

  async function applySetup(patch: ActiveSetupPatch) {
    if (!onUpdateSetup || saving) return
    setSaving(true)
    setSetupError(undefined)
    try {
      await onUpdateSetup(patch)
    } catch (cause) {
      setSetupError(convexErrorMessage(cause, translate("connected:board.gameSheet.updateFailed")))
    } finally {
      setSaving(false)
    }
  }

  function change(setting: GameSetting, action: GameDraftAction) {
    const next = gameDraftReducer(draft, action)
    if (setting === "layout") {
      onLayout(deriveGameSetup(next, { connected: true }).layout)
      return
    }
    if (setting === "match") {
      const nextBestOf = deriveGameSetup(next, { connected: connectedTabs }).matchBestOf
      if (nextBestOf !== game.match?.bestOf) void applySetup({ matchBestOf: nextBestOf ?? null })
      return
    }
    const patch = activeSetupPatchFrom(next, connectedTabs)
    if (asks) {
      onAskNextGame?.(patch)
      return
    }
    void applySetup(patch)
  }

  function chooseGameType(gameType: GameType) {
    setPickingGame(false)
    if (gameType.id !== setup.typeId) {
      change("gameType", { type: "chooseGameType", gameType, confirmedFree })
    }
  }

  async function runModeration(action: () => Promise<unknown>, confirmation: string) {
    try {
      setModerationBusy(true)
      setModerationError(undefined)
      await action()
      setModerationDone(confirmation)
    } catch (cause) {
      setModerationError(
        convexErrorMessage(cause, translate("connected:playerActions.requestFailed")),
      )
    } finally {
      setModerationBusy(false)
    }
  }

  const setupSummary = joinParts([
    game.system && game.format
      ? playFormatLabel(game.system, game.format)
      : game.system
        ? playSystemShortLabel(game.system)
        : undefined,
    translate("connected:seatCount", { count: game.playerCount }),
    counterValueLabel(game.system, game.startingLife),
    game.match ? translate("play:newGame.bestOfCount", { bestOf: game.match.bestOf }) : undefined,
  ])

  const layoutOptions = getPlayerGridLayoutOptions(layoutCount)
  const hasQuickActions = Boolean(onRole || onWatch)

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      dismissible={!moderationBusy}
      testID="connected-game-sheet"
    >
      {moderationDone ? (
        <View style={themed($sections)}>
          <Text preset="subheading" tx="connected:playerActions.thanks" />
          <Text
            testID="player-actions-confirmation"
            accessibilityRole="alert"
            text={moderationDone}
          />
          <Button
            tx="common:close"
            preset="primary"
            style={themed($compactButton)}
            onPress={onClose}
          />
        </View>
      ) : selected ? (
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed([$sheetScrollContent, $sections])}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <Text
            preset="subheading"
            tx="connected:playerActions.reportPlayer"
            txOptions={{ name: selected.displayName }}
          />
          <Text
            size="xs"
            tone="dim"
            tx="connected:playerActions.reportExplanation"
            txOptions={{ count: REPORT_REVIEW_HOURS }}
          />
          <View style={themed($choices)}>
            {REPORT_REASONS.map((option) => (
              <ChoiceButton
                key={option.id}
                text={translate(option.labelTx)}
                compact
                selected={reason === option.id}
                onPress={() => setReason(option.id)}
              />
            ))}
          </View>
          <TextField
            labelTx="connected:playerActions.noteLabel"
            multiline
            maxLength={NOTE_MAX_LENGTH}
            value={note}
            onChangeText={setNote}
          />
          {moderationError ? (
            <Text testID="player-actions-error" accessibilityRole="alert" text={moderationError} />
          ) : null}
          <View style={themed($compactRow)}>
            <Button
              tx="common:back"
              disabled={moderationBusy}
              style={themed($compactButton)}
              onPress={() => {
                setSelected(undefined)
                setModerationError(undefined)
              }}
            />
            <Button
              testID="submit-player-report-button"
              tx={
                moderationBusy
                  ? "connected:playerActions.sending"
                  : "connected:playerActions.sendReport"
              }
              preset="primary"
              disabled={moderationBusy}
              style={themed($compactButton)}
              onPress={() => {
                if (!onReport) return
                void runModeration(
                  () =>
                    onReport({
                      publicId,
                      playerId: selected.playerId as Id<"gamePlayers">,
                      reason,
                      ...(note.trim() ? { note: note.trim() } : {}),
                    }),
                  translate("connected:playerActions.reportConfirmation", {
                    name: selected.displayName,
                  }),
                )
              }}
            />
          </View>
        </ScrollView>
      ) : pickingGame && canEditSetup ? (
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
        <BoardState value={boardState}>
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $sections])}
          >
            <View style={themed($titleRow)}>
              <Text tx="board:menu.game" preset="subheading" accessibilityRole="header" />
              {canEditSetup && asks ? <NextGameTag /> : null}
            </View>
            {setupError ? (
              <AlertNote testID="connected-game-setup-error" text={setupError} />
            ) : null}

            {canEditSetup ? (
              <>
                <GameSetupFields
                  draft={draft}
                  setup={setup}
                  tabs={tabs}
                  recentTypes={recentTypes}
                  connected
                  seatNames={draftSeats.map(({ name }) => name)}
                  repository={repository}
                  minPlayers={minPlayers}
                  firstPlayer={{
                    value: game.firstPlayer?.mode ?? game.firstPlayerMode ?? "off",
                    onChange: (mode) =>
                      void applySetup({ firstPlayerMode: mode === "off" ? null : mode }),
                  }}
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
                      players={draftSeats}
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
                  matchState={matchState}
                  clockOffered={false}
                  Row={BoardRow}
                  onChange={(patch, setting) => change(setting, { type: "set", patch })}
                  onToggleMatch={(on) => change("match", { type: "toggleMatch", on })}
                />
              </>
            ) : (
              <>
                <View style={themed($summaryBlock)}>
                  {setupSummary ? (
                    <Text testID="connected-game-setup-summary" size="sm" text={setupSummary} />
                  ) : null}
                  {!game.isHost ? (
                    <Text
                      testID="connected-game-host-only-note"
                      size="xs"
                      tone="dim"
                      tx="connected:board.gameSheet.onlyHost"
                    />
                  ) : !cloud && active ? (
                    <Text
                      testID="connected-game-nearby-note"
                      size="xs"
                      tone="dim"
                      tx="connected:board.gameSheet.nearbyLocked"
                    />
                  ) : null}
                </View>
                <TurnsChoice
                  repository={repository}
                  chessOffered={game.isHost}
                  onChessChange={game.isHost ? onChessChange : undefined}
                />
                {active && layoutOptions.length > 1 ? (
                  <View style={themed($subSection)}>
                    <Text tx="play:newGame.layout" preset="subheading" accessibilityRole="header" />
                    <PlayerLayoutPicker
                      playerCount={layoutCount}
                      value={layout}
                      onChange={onLayout}
                    />
                  </View>
                ) : null}
              </>
            )}

            {hasQuickActions ? (
              <View style={themed($compactRow)}>
                {onRole ? (
                  <Button
                    testID="role-from-players-button"
                    tx="connected:playerActions.yourRole"
                    style={themed($compactButton)}
                    onPress={onRole}
                  />
                ) : null}
                {onWatch ? (
                  <Button
                    testID="watch-from-players-button"
                    tx="connected:watch.label"
                    style={themed($compactButton)}
                    onPress={onWatch}
                  />
                ) : null}
              </View>
            ) : null}

            {cloud && onReport && onBlock && opponents.length > 0 ? (
              <View style={themed($playersSection)}>
                <Text
                  tx="connected:playerActions.title"
                  preset="subheading"
                  accessibilityRole="header"
                />
                <Text size="xs" tone="dim" tx="connected:playerActions.description" />
                {moderationError ? (
                  <Text
                    testID="player-actions-error"
                    accessibilityRole="alert"
                    text={moderationError}
                  />
                ) : null}
                {opponents.map((player) => (
                  <View key={player.playerId} style={themed($playerRow)}>
                    <View style={themed($identity)}>
                      <PlayerMark
                        seatNumber={player.seat}
                        shape={player.shape}
                        color={player.color}
                        size={24}
                      />
                      <Text
                        numberOfLines={1}
                        text={player.displayName}
                        style={themed($identityName)}
                      />
                    </View>
                    <View style={themed($inlineActions)}>
                      <Button
                        testID={`report-player-seat-${player.seat}`}
                        tx="connected:playerActions.report"
                        disabled={moderationBusy}
                        style={themed($inlineButton)}
                        onPress={() => {
                          setSelected(player)
                          setModerationError(undefined)
                        }}
                      />
                      <Button
                        testID={`block-player-seat-${player.seat}`}
                        tx="connected:playerActions.block"
                        disabled={moderationBusy}
                        style={themed($inlineButton)}
                        onPress={() => {
                          if (!onBlock) return
                          void runModeration(
                            () =>
                              onBlock({
                                publicId,
                                playerId: player.playerId as Id<"gamePlayers">,
                              }),
                            translate("connected:playerActions.blockConfirmation", {
                              name: player.displayName,
                            }),
                          )
                        }}
                      />
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {!cloud ? (
              <View style={themed($playersSection)}>
                <Text
                  tx="connected:playerActions.title"
                  preset="subheading"
                  accessibilityRole="header"
                />
                {players.map((player) => (
                  <View key={player.playerId} style={themed($identity)}>
                    <PlayerMark
                      seatNumber={player.seat}
                      shape={player.shape}
                      color={player.color}
                      size={24}
                    />
                    <Text
                      numberOfLines={1}
                      style={themed($identityName)}
                      weight={player.controlledByMe ? "semiBold" : "normal"}
                      text={
                        player.controlledByMe
                          ? translate("connected:nearby.you", { name: player.displayName })
                          : player.displayName
                      }
                    />
                    {awayPlayerIds.includes(player.playerId) ? (
                      <Text
                        testID={`nearby-away-seat-${player.seat}`}
                        size="xs"
                        tone="dim"
                        tx="connected:nearby.away"
                      />
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </BoardState>
      )}
    </Sheet>
  )
}

const $sections: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $subSection: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $summaryBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $titleRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $dimmed: ViewStyle = { opacity: 0.4 }
const $tag: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.text })
const $rowTag: ThemedStyle<TextStyle> = () => ({ position: "absolute", top: 0, end: 0 })
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $compactRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $compactButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minHeight: 40,
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.sm,
})
const $playersSection: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
  borderTopWidth: 1,
  borderTopColor: colors.border,
})
const $playerRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $identity: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $identityName: ThemedStyle<TextStyle> = () => ({ flex: 1 })
const $inlineActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xxs,
})
const $inlineButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 36,
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.sm,
})
