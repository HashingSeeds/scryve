import { useState } from "react"
import type { ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { DialogCard, $dialogActions, type DialogOrigin } from "@/components/DialogCard"
import { DrawMark } from "@/components/PlayerMark"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { TeamMarks } from "@/components/TeamMarks"
import { Text } from "@/components/Text"
import { localStandingWinners } from "@/features/game/domain"
import { counterValueLabel } from "@/features/game/playSystems"
import { teamChoices, teamMembers, teamName, teamValueLabel } from "@/features/game/teams"
import type { LocalGame, LocalGameResult, PlayerId } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { QuestionNotice, type QuestionNoticeContent } from "./QuestionNotice"

export function LocalGameEndDialog({
  game,
  origin,
  singleWinner = false,
  beforeNewGame = false,
  visible = true,
  notice,
  embedded = false,
  onDismissed,
  onClose,
  onEnd,
  onDiscard,
}: {
  game: LocalGame
  origin?: DialogOrigin
  singleWinner?: boolean
  /** why: asked before something new replaces this game, so closing keeps it in play. */
  beforeNewGame?: boolean
  visible?: boolean
  notice?: QuestionNoticeContent
  embedded?: boolean
  onDismissed?: () => void
  onClose: () => void
  onEnd: (result: LocalGameResult) => void
  onDiscard?: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const [error, setError] = useState<string>()
  function finish(action: () => void) {
    setError(undefined)
    try {
      action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : translate("board:endGame.failed"))
    }
  }
  const system = game.system
  const groups = game.turnGroups
  const [winnerPlayerIds, setWinnerPlayerIds] = useState<PlayerId[]>(
    () => localStandingWinners(game) ?? [],
  )
  const [drawSelected, setDrawSelected] = useState(false)
  const endResultSelected = winnerPlayerIds.length > 0 || drawSelected
  function toggleWinner(playerId: PlayerId) {
    setDrawSelected(false)
    const team = teamMembers(game.players, groups, playerId).map(({ id }) => id)
    setWinnerPlayerIds((current) =>
      current.includes(playerId)
        ? current.filter((id) => !team.includes(id))
        : singleWinner
          ? team
          : [...current, ...team],
    )
  }
  function selectDraw() {
    setWinnerPlayerIds([])
    setDrawSelected((current) => !current)
  }
  return (
    <DialogCard
      visible={visible}
      onDismissed={onDismissed}
      onClose={onClose}
      origin={origin}
      backdropTestID="end-game-backdrop"
      backdropAccessibilityLabel={translate("board:endGame.cancel")}
      dialogTestID="end-game-dialog"
      dialogAccessibilityRole="alert"
      embedded={embedded}
    >
      {notice ? (
        <QuestionNotice {...notice} onClose={onClose} />
      ) : (
        <>
          <View style={themed($dialogHeader)}>
            <Text
              tx={beforeNewGame ? "board:endGame.beforeNewTitle" : "board:endGame.title"}
              preset="subheading"
            />
            <Text tx="board:endGame.subtitle" size="xs" tone="dim" />
          </View>
          <ScrollView
            style={embedded ? [themed($sheetScroll), $embeddedChoices] : themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $resultChoices])}
          >
            {teamChoices(game.players, groups).map((player) => {
              const selected = winnerPlayerIds.includes(player.id)
              const name = teamName(game.players, groups, player.id) ?? player.name
              const value = teamValueLabel(game.players, groups, player.id, (life) =>
                counterValueLabel(system, life),
              )
              return (
                <ChoiceButton
                  key={player.id}
                  testID={`end-game-winner-${player.seat}`}
                  text={name}
                  TextProps={{ numberOfLines: 3 }}
                  detail={value.shown}
                  accentColor={player.color}
                  Leading={({ color }) => (
                    <TeamMarks
                      marks={teamMembers(game.players, groups, player.id).map((member) => ({
                        seatNumber: game.players.indexOf(member) + 1,
                        shape: member.shape,
                        color: member.color,
                      }))}
                      color={color}
                      selected={selected}
                    />
                  )}
                  accessibilityLabel={translate(
                    selected ? "board:endGame.playerWinner" : "board:endGame.player",
                    { name, value: value.spoken },
                  )}
                  selected={selected}
                  onPress={() => toggleWinner(player.id)}
                />
              )
            })}
            <ChoiceButton
              testID="end-game-result-draw"
              text={translate("board:endGame.draw")}
              accentColor={colors.palette.neutral400}
              Leading={({ color }) => <DrawMark color={color} />}
              selected={drawSelected}
              onPress={selectDraw}
            />
          </ScrollView>
          {error ? <AlertNote text={error} /> : null}
          <Button
            testID="discard-game-button"
            tx="board:endGame.discard"
            disabled={!onDiscard}
            style={themed($wideAction)}
            onPress={() => onDiscard && finish(onDiscard)}
          />
          <View style={themed($dialogActions)}>
            <Button
              testID="cancel-end-game-button"
              tx={beforeNewGame ? "board:endGame.keepPlaying" : "common:cancel"}
              style={themed($dialogAction)}
              onPress={onClose}
            />
            <Button
              testID="confirm-end-game-button"
              tx="board:endGame.finish"
              disabled={!endResultSelected}
              preset="primary"
              style={themed($dialogAction)}
              onPress={() =>
                finish(() =>
                  onEnd(
                    winnerPlayerIds.length ? { kind: "win", winnerPlayerIds } : { kind: "draw" },
                  ),
                )
              }
            />
          </View>
        </>
      )}
    </DialogCard>
  )
}

const $embeddedChoices: ViewStyle = { flexGrow: 1, flexShrink: 1 }
const $dialogHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $resultChoices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $wideAction: ThemedStyle<ViewStyle> = ({ radius }) => ({
  minHeight: 48,
  borderRadius: radius.xl,
})
const $dialogAction: ThemedStyle<ViewStyle> = (theme) => ({ ...$wideAction(theme), flex: 1 })
