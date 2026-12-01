import { useState } from "react"
import { ScrollView, View } from "react-native"

import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { $dialogActions, $dialogButton } from "@/components/DialogCard"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { ValueField } from "@/components/ValueField"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"

import { $section } from "./EventFrame"
import { playerName, resultIsValid } from "./eventLogic"
import type { EventTableView, EventView } from "./eventSource"
import type { TableResult } from "../../../convex/lib/events/model"
import { eventRules } from "../../../convex/lib/events/rules"
import { winsNeeded } from "../../../convex/lib/matchResults"

type MatchDraft = { kind: "match"; gamesWon: number[]; gamesDrawn: number }
type Draft =
  | MatchDraft
  | { kind: "doubleLoss"; games: MatchDraft }
  | { kind: "pod"; winnerSeat: number | null | undefined }

const noGames = (table: EventTableView): MatchDraft => ({
  kind: "match",
  gamesWon: table.playerIds.map(() => 0),
  gamesDrawn: 0,
})

function initialDraft(view: EventView, table: EventTableView): Draft {
  const { result } = table
  if (view.structure === "pods")
    return { kind: "pod", winnerSeat: result?.kind === "pod" ? result.winnerSeat : undefined }
  if (result?.kind === "doubleLoss") return { kind: "doubleLoss", games: noGames(table) }
  return result?.kind === "match"
    ? { kind: "match", gamesWon: [...result.gamesWon], gamesDrawn: result.gamesDrawn }
    : noGames(table)
}

const draftResult = (draft: Draft): TableResult | undefined =>
  draft.kind === "pod"
    ? draft.winnerSeat === undefined
      ? undefined
      : { kind: "pod", winnerSeat: draft.winnerSeat }
    : draft.kind === "doubleLoss"
      ? { kind: "doubleLoss" }
      : draft

export function ResultDialog({
  view,
  table,
  busy,
  visible,
  onClose,
  onDismissed,
  onSave,
}: {
  view: EventView
  table: EventTableView
  busy: boolean
  visible: boolean
  onClose: () => void
  onDismissed: () => void
  onSave: (result: TableResult | null) => void
}) {
  const { themed } = useAppTheme()
  const [draft, setDraft] = useState(() => initialDraft(view, table))
  const result = draftResult(draft)
  const valid = result !== undefined && resultIsValid(view, table, result)
  const { draws, doubleLoss } = eventRules(view.system)
  const games =
    draft.kind === "doubleLoss" ? draft.games : draft.kind === "match" ? draft : noGames(table)
  // why: scores stay editable under Double loss so turning it off restores them; editing them keeps Double loss chosen.
  const setGames = (next: MatchDraft) =>
    setDraft(draft.kind === "doubleLoss" ? { kind: "doubleLoss", games: next } : next)
  const canClear = view.isOrganizer && table.result !== null
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      dismissible={!busy}
      testID="result-dialog"
    >
      <ScrollView
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $section])}
      >
        <Text
          preset="subheading"
          accessibilityRole="header"
          tx="events:result.title"
          txOptions={{ table: table.table }}
        />
        {draft.kind !== "pod" ? (
          <>
            {table.playerIds.map((id, seat) => (
              <ValueField
                key={id}
                testID={`games-won-${seat}`}
                label={playerName(view, id)}
                value={games.gamesWon[seat] ?? 0}
                min={0}
                max={winsNeeded(view.bestOf)}
                onChange={(won) =>
                  setGames({
                    ...games,
                    gamesWon: games.gamesWon.map((value, index) => (index === seat ? won : value)),
                  })
                }
              />
            ))}
            {draws ? (
              <ValueField
                testID="games-drawn"
                label={translate("events:result.drawnGames")}
                value={games.gamesDrawn}
                min={0}
                max={view.bestOf}
                onChange={(gamesDrawn) => setGames({ ...games, gamesDrawn })}
              />
            ) : null}
            {doubleLoss ? (
              <ChoiceButton
                testID="double-loss"
                selected={draft.kind === "doubleLoss"}
                tx="events:result.doubleLoss"
                onPress={() =>
                  setDraft(draft.kind === "doubleLoss" ? games : { kind: "doubleLoss", games })
                }
              />
            ) : null}
            {valid ? null : <Text size="xs" tone="dim" tx="events:result.twoWinners" />}
          </>
        ) : (
          <>
            {table.playerIds.map((id, seat) => (
              <ChoiceButton
                key={id}
                testID={`winner-${seat}`}
                selected={draft.winnerSeat === seat}
                text={playerName(view, id)}
                onPress={() => setDraft({ kind: "pod", winnerSeat: seat })}
              />
            ))}
            {draws ? (
              <ChoiceButton
                testID="winner-draw"
                selected={draft.winnerSeat === null}
                tx="events:result.draw"
                onPress={() => setDraft({ kind: "pod", winnerSeat: null })}
              />
            ) : null}
          </>
        )}
      </ScrollView>
      <View style={themed($dialogActions)}>
        {canClear ? (
          <Button
            testID="clear-result-button"
            tx="events:result.clear"
            disabled={busy}
            style={themed($dialogButton)}
            onPress={() => onSave(null)}
          />
        ) : null}
        <Button
          testID="save-result-button"
          preset="primary"
          tx="events:result.save"
          disabled={busy || !valid}
          style={themed($dialogButton)}
          onPress={() => result && onSave(result)}
        />
      </View>
    </Sheet>
  )
}
