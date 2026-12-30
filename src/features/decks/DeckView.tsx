import { useState, type ReactNode } from "react"
import { TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { router } from "expo-router"

import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { Icon } from "@/components/Icon"
import { PressMenu } from "@/components/PressMenu"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useCloseOnBack } from "@/utils/useCloseOnBack"

import { CardSearchScreen } from "./CardSearchScreen"
import { useDeckAnalysis } from "./DeckAnalysisPanel"
import { DeckCardList } from "./DeckCardList"
import { printingKey, type DeckCard } from "./deckCards"
import { recordText, type DeckRecord } from "./deckCopy"
import { isCommanderPick } from "./deckDraft"
import { DeckPageHeader } from "./DeckPageHeader"
import { useHostDeckSearch, type DeckSearchHost } from "./deckSearchHost"

type CardSearch = Omit<DeckSearchHost, "game" | "format" | "deckKey" | "deckName"> & {
  deckId: string
}

export type DeckMultiSelectProps = {
  selectedKeys?: ReadonlySet<string>
  selectedCount: number
  onStart?: (card: DeckCard) => void
  onExit: () => void
  onToggleCard: (card: DeckCard) => void
  onToggleSection: (cards: readonly DeckCard[]) => void
  onMarkOwned?: () => void
  onPutInToBuy?: () => void
  onMoveTo?: () => void
  onRemove?: () => void
  onRemoveCard?: (card: DeckCard) => void
}

const noop = () => {}

export function DeckView({
  name,
  deckKey,
  game,
  format,
  cards,
  note,
  changes,
  busy,
  cardsUnavailable,
  cardsLoading,
  addUnavailable,
  editingDisabled,
  detailsDisabled,
  version,
  record,
  built,
  match,
  error,
  onBack,
  onSave,
  onDiscard,
  onDetails,
  onMarkOwned,
  onStartGame,
  cardSearch,
  canChooseCommander,
  commanderWarnings,
  onNoteChange,
  onFocus,
  undo,
  multiSelect,
}: {
  name: string
  deckKey?: string
  game: string
  format: string
  cards: DeckCard[]
  note: string
  changes: number
  busy?: boolean
  cardsUnavailable?: boolean
  cardsLoading?: boolean
  addUnavailable?: string
  editingDisabled?: boolean
  detailsDisabled?: boolean
  version?: { label: string; onPress?: () => void }
  record?: DeckRecord
  built?: boolean
  match?: { swaps: number; onPress?: () => void }
  error?: ReactNode
  onBack: () => void
  onSave: () => void
  onDiscard: () => void
  onDetails: () => void
  onMarkOwned?: () => void
  onStartGame?: () => void
  cardSearch: CardSearch
  canChooseCommander?: boolean
  commanderWarnings?: string[]
  onNoteChange: (note: string) => void
  onFocus: (card: DeckCard) => void
  undo?: { name: string; reprinted?: boolean; restore: () => void }
  multiSelect?: DeckMultiSelectProps
}) {
  const { themed, theme } = useAppTheme()
  const [choosingCommander, setChoosingCommander] = useState(false)
  const [cardMenu, setCardMenu] = useState<{
    card: DeckCard
    version?: string
    x: number
    y: number
  }>()
  const [discarding, setDiscarding] = useState(false)
  const [addError, setAddError] = useState<string>()
  const [replaceCompleted, setReplaceCompleted] = useState(0)
  if (discarding && changes === 0) setDiscarding(false)
  if (cardMenu && cardMenu.version !== version?.label) setCardMenu(undefined)
  const selecting = multiSelect?.selectedKeys !== undefined
  const selectedCount = multiSelect?.selectedCount ?? 0
  useCloseOnBack(selecting, multiSelect?.onExit ?? noop)
  const analysis = useDeckAnalysis(game, format, cards)
  const chooseCommander = canChooseCommander ? () => setChoosingCommander(true) : undefined
  const { deckId, ...search } = cardSearch
  const addsCards = !cardsUnavailable && !editingDisabled && !addUnavailable
  useHostDeckSearch(
    deckId,
    addsCards
      ? {
          ...search,
          game,
          format,
          deckKey,
          deckName: name,
          onReplaceCompleted: () => setReplaceCompleted((count) => count + 1),
        }
      : undefined,
  )
  useCatalogSync(game, !cardsUnavailable && cards.length > 0)
  const cardsMessage = cardsUnavailable ? (
    <Text
      style={themed($notes)}
      tx={cardsLoading ? "decks:deckView.cardsLoading" : "decks:deckView.cardsUnavailable"}
    />
  ) : cards.length === 0 ? (
    <Text style={themed($notes)} text={addUnavailable || translate("decks:deckView.noCards")} />
  ) : addUnavailable ? (
    <Text style={themed($notes)} text={addUnavailable} />
  ) : null
  const showSelectionActions =
    selecting &&
    selectedCount > 0 &&
    Boolean(
      multiSelect?.onMarkOwned ||
      multiSelect?.onPutInToBuy ||
      multiSelect?.onMoveTo ||
      multiSelect?.onRemove,
    )
  return (
    <>
      {selecting ? (
        <Header
          title={
            selectedCount > 0
              ? translate("decks:multiSelect.selectedCount", { count: selectedCount })
              : translate("decks:multiSelect.selectCards")
          }
          backgroundColor={theme.colors.surface}
          RightActionComponent={
            <TextAction
              testID="deck-selection-done"
              tx="common:done"
              style={themed($headerAction)}
              onPress={multiSelect.onExit}
            />
          }
        />
      ) : (
        <Header
          title=""
          backgroundColor={theme.colors.surface}
          LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
          RightActionComponent={
            <HeaderIcon
              icon="more"
              label={translate("decks:deckView.details")}
              testID="deck-settings-button"
              disabled={busy || detailsDisabled || editingDisabled}
              onPress={onDetails}
            />
          }
        />
      )}
      <DeckCardList
        header={
          <DeckPageHeader
            name={name}
            game={game}
            format={format}
            cards={cardsUnavailable ? [] : cards}
            version={
              version
                ? {
                    label: version.label,
                    onPress: selecting || busy ? undefined : version.onPress,
                  }
                : undefined
            }
            record={
              deckKey && record?.games
                ? {
                    text: recordText(record),
                    onPress: () =>
                      router.push({
                        pathname: "/connected/decks/stats",
                        params: { deckKey, deckName: name, game, format },
                      }),
                  }
                : undefined
            }
          />
        }
        actions={{
          lead: {
            label: translate("decks:deckView.play"),
            testID: "start-game",
            disabled: busy,
            onPress: onStartGame,
          },
          hand: true,
        }}
        afterActions={
          match ? (
            <TouchableOpacity
              testID="deck-match-sideboard"
              accessibilityRole="button"
              disabled={!match.onPress}
              style={themed($matchLine)}
              onPress={match.onPress}
            >
              <Text
                size="xs"
                style={$flex}
                text={joinParts([
                  translate("decks:play.thisMatch"),
                  match.swaps
                    ? translate("decks:deckView.swaps", { count: match.swaps })
                    : translate("decks:play.asBuilt"),
                ])}
              />
              {match.onPress ? (
                <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
              ) : null}
            </TouchableOpacity>
          ) : null
        }
        notice={cardsMessage}
        footer={
          <View style={themed($notes)}>
            <TextField
              testID="deck-note-input"
              labelTx="decks:build.notes"
              optional
              accessibilityLabel={translate("decks:deckView.notesLabel")}
              value={note}
              onChangeText={onNoteChange}
              placeholderTx="decks:deckView.notePlaceholder"
              editable={!busy && !editingDisabled}
              multiline
              maxLength={1000}
              style={$noteInput}
            />
          </View>
        }
        game={game}
        format={format}
        cards={cards}
        analysis={analysis}
        built={built}
        commanderDisabled={busy || editingDisabled}
        canAdd={addsCards}
        addDisabled={busy}
        cardsUnavailable={cardsUnavailable}
        onFind={() => router.push({ pathname: "/cards", params: { deckId, game } })}
        onAdd={(card) => setAddError(search.onAdd(card))}
        onQueryChange={() => setAddError(undefined)}
        onChooseCommander={chooseCommander}
        onMarkOwned={onMarkOwned}
        onFocus={onFocus}
        selectedKeys={multiSelect?.selectedKeys}
        onCardLongPress={
          multiSelect?.onStart &&
          ((card, { nativeEvent }) =>
            setCardMenu({
              card,
              version: version?.label,
              x: nativeEvent.pageX,
              y: nativeEvent.pageY,
            }))
        }
        onToggleCard={multiSelect?.onToggleCard}
        onToggleSection={multiSelect?.onToggleSection}
        onReplace={
          busy || cardsUnavailable || editingDisabled || !addsCards || !search.onReplace
            ? undefined
            : (card, query) =>
                router.push({
                  pathname: "/cards",
                  params: {
                    deckId,
                    game,
                    replace: printingKey(card),
                    ...(query ? { query } : {}),
                  },
                })
        }
        replaceCompleted={replaceCompleted}
      />
      {selecting ? (
        error || showSelectionActions ? (
          <BottomActionBar style={themed($bar)}>
            {error}
            {showSelectionActions ? (
              <View style={themed($selectionGrid)} testID="deck-selection-bar">
                {multiSelect?.onMarkOwned ? (
                  <Button
                    testID="deck-selection-mark-owned"
                    tx="decks:collection.markOwned"
                    preset="primary"
                    disabled={busy}
                    style={$selectionButton}
                    onPress={multiSelect.onMarkOwned}
                  />
                ) : null}
                {multiSelect?.onPutInToBuy ? (
                  <Button
                    testID="deck-selection-to-buy"
                    tx="decks:multiSelect.putInToBuy"
                    disabled={busy}
                    style={$selectionButton}
                    onPress={multiSelect.onPutInToBuy}
                  />
                ) : null}
                {multiSelect?.onMoveTo ? (
                  <Button
                    testID="deck-selection-move-to"
                    tx="decks:multiSelect.moveTo"
                    disabled={busy}
                    style={$selectionButton}
                    onPress={multiSelect.onMoveTo}
                  />
                ) : null}
                {multiSelect?.onRemove ? (
                  <Button
                    testID="deck-selection-remove"
                    tx="decks:multiSelect.remove"
                    disabled={busy}
                    style={$selectionButton}
                    textStyle={themed($destructiveText)}
                    onPress={multiSelect.onRemove}
                  />
                ) : null}
              </View>
            ) : null}
          </BottomActionBar>
        ) : null
      ) : error || addError || commanderWarnings?.length || undo || changes > 0 ? (
        <BottomActionBar style={themed($bar)}>
          {error}
          {addError ? <Text size="xs" text={addError} style={themed($addError)} /> : null}
          {commanderWarnings?.map((warning) => (
            <Text key={warning} size="xs" text={warning} />
          ))}
          {undo ? (
            <View style={$row}>
              <Text
                size="xs"
                style={$flex}
                tx={undo.reprinted ? "decks:deckView.printingChanged" : "decks:deckView.removed"}
                txOptions={{ card: undo.name }}
              />
              <TextAction tx="common:undo" onPress={undo.restore} />
            </View>
          ) : null}
          {changes > 0 ? (
            <View style={themed($footer)} testID="deck-draft-bar">
              <Text
                size="sm"
                weight="semiBold"
                style={$flex}
                tx="decks:build.changes"
                txOptions={{ count: changes }}
              />
              <Button
                testID="deck-draft-discard"
                tx="decks:detail.discard"
                disabled={busy}
                style={$barButton}
                onPress={() => setDiscarding(true)}
              />
              <Button
                testID="save-version-button"
                tx={busy ? "decks:saving" : "common:save"}
                preset="primary"
                disabled={busy || editingDisabled}
                style={$barButton}
                onPress={onSave}
              />
            </View>
          ) : null}
        </BottomActionBar>
      ) : null}
      {choosingCommander ? (
        <CardSearchScreen
          game={game}
          format={format}
          offlineCandidates={search.offlineCandidates}
          initialSection="commander"
          commanderCards={cards}
          onClose={() => setChoosingCommander(false)}
          onRemove={search.onRemove}
          onReplace={search.onReplace}
          onAdd={(card) => {
            const addError = search.onAdd(card)
            if (!addError && isCommanderPick({ game, format }, card)) setChoosingCommander(false)
            return addError
          }}
        />
      ) : null}
      <PressMenu
        menu={
          cardMenu && {
            testID: "deck-card-menu",
            title: cardMenu.card.name,
            x: cardMenu.x,
            y: cardMenu.y,
            onClose: () => setCardMenu(undefined),
            actions: [
              {
                id: "select",
                label: translate("decks:collection.select"),
                onPress: () => multiSelect?.onStart?.(cardMenu.card),
              },
              ...(multiSelect?.onRemoveCard
                ? [
                    {
                      id: "remove",
                      label: translate("decks:multiSelect.remove"),
                      destructive: true,
                      onPress: () => multiSelect.onRemoveCard?.(cardMenu.card),
                    },
                  ]
                : []),
            ],
          }
        }
      />
      <ConfirmDialog
        visible={discarding}
        title={translate("decks:detail.discardTitle")}
        message={translate("decks:detail.discardBody")}
        confirmText={translate("decks:detail.discard")}
        cancelText={translate("decks:detail.keepEditing")}
        backdropAccessibilityLabel={translate("decks:detail.keepEditing")}
        destructive
        busy={busy}
        dialogTestID="deck-discard-dialog"
        confirmTestID="deck-discard-confirm"
        cancelTestID="deck-discard-cancel"
        onClose={() => setDiscarding(false)}
        onConfirm={() => {
          setDiscarding(false)
          onDiscard()
        }}
      />
    </>
  )
}
const $flex: ViewStyle = { flex: 1 }
const $row: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $noteInput: TextStyle = { minHeight: 120, textAlignVertical: "top" }
const $barButton: ViewStyle = { minHeight: 44 }
const $selectionButton: ViewStyle = { flexGrow: 1, flexBasis: "45%", minHeight: 44 }
const $headerAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  minHeight: 44,
  justifyContent: "center",
})
const $selectionGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
const $destructiveText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
const $matchLine: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
})
const $addError: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
const $notes: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.lg,
  gap: spacing.sm,
})
const $bar: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.surface })
const $footer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.sm,
  alignItems: "center",
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
