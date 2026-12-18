import { useState, type ReactNode } from "react"
import { ScrollView, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { router } from "expo-router"

import { BottomActionBar } from "@/components/BottomActionBar"
import { Button, PlusAccessory } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { BuiltDeckSwitch } from "@/features/collection/BuiltDeck"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { formatName, gameName } from "@/features/game/playSystems"
import { DeckStats } from "@/features/stats/DeckStats"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { CardSearchScreen } from "./CardSearchScreen"
import { useDeckAnalysis } from "./DeckAnalysisPanel"
import { $deckListContent, DeckCardList } from "./DeckCardList"
import { cardSection, printingKey, totalQuantity, type DeckCard } from "./deckCards"
import { cardCountLabel } from "./deckCopy"
import { isCommanderPick, sideboardSection } from "./deckDraft"
import { useHostDeckSearch, type DeckSearchHost } from "./deckSearchHost"
import { tracksResults } from "../../../convex/lib/systems"

export type DeckMode = "play" | "build" | "stats"

export const DECK_MODES = [
  { mode: "play", tx: "decks:deckView.play" },
  { mode: "build", tx: "decks:deckView.build" },
  { mode: "stats", tx: "decks:deckView.stats" },
] as const

/** why: the loading screen draws this same bar; a second hand-built copy made the tabs jump when the deck arrived. */
export function DeckModeTabs({
  mode,
  onModeChange,
  disabled,
  game,
}: {
  mode: DeckMode
  onModeChange?: (mode: DeckMode) => void
  disabled?: boolean
  game?: string
}) {
  const modes = tracksResults(game)
    ? DECK_MODES
    : DECK_MODES.filter((option) => option.mode !== "stats")
  return (
    <Tabs
      testID="deck-mode"
      tabs={modes.map((option) => ({ id: option.mode, label: translate(option.tx) }))}
      selectedId={mode}
      disabled={disabled}
      onSelect={(next) => onModeChange?.(next)}
    />
  )
}

type CardSearch = Omit<DeckSearchHost, "game" | "format" | "deckKey"> & { deckId: string }

export function DeckView({
  mode,
  onModeChange,
  name,
  deckKey,
  game,
  format,
  cards,
  savedCards,
  note,
  changes,
  busy,
  guest,
  access,
  cardsUnavailable,
  cardsLoading,
  cardsCached,
  addUnavailable,
  editingDisabled,
  detailsDisabled,
  saveStatus,
  version,
  error,
  onBack,
  onSave,
  onDiscard,
  onDetails,
  onAddToCollection,
  onVersions,
  play,
  onAddMatch,
  onStartGame,
  cardSearch,
  canChooseCommander,
  commanderWarnings,
  onNoteChange,
  onFocus,
  onIncrement,
  onDecrement,
  onMove,
  undo,
}: {
  mode: DeckMode
  onModeChange: (mode: DeckMode) => void
  name: string
  deckKey?: string
  game: string
  format: string
  cards: DeckCard[]
  savedCards: DeckCard[]
  note: string
  changes: number
  busy?: boolean
  guest?: boolean
  access?: CloudAccess
  cardsUnavailable?: boolean
  cardsLoading?: boolean
  cardsCached?: boolean
  addUnavailable?: string
  editingDisabled?: boolean
  detailsDisabled?: boolean
  saveStatus?: string
  version?: { label: string; latest: boolean }
  error?: ReactNode
  onBack: () => void
  onSave: () => void
  onDiscard: () => void
  onDetails: () => void
  onAddToCollection?: (source: "shown" | "saved") => void
  onVersions?: () => void
  play: ReactNode
  onAddMatch?: () => void
  onStartGame?: () => void
  cardSearch: CardSearch
  canChooseCommander?: boolean
  commanderWarnings?: string[]
  onNoteChange: (note: string) => void
  onFocus: (card: DeckCard) => void
  onIncrement: (card: DeckCard) => void
  onDecrement: (card: DeckCard) => void
  onMove?: (card: DeckCard) => void
  undo?: { name: string; restore: () => void }
}) {
  const { themed, theme } = useAppTheme()
  const [choosingCommander, setChoosingCommander] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [addError, setAddError] = useState<string>()
  const [replaceCompleted, setReplaceCompleted] = useState(0)
  if (discarding && changes === 0) setDiscarding(false)
  const building = mode === "build"
  const analysis = useDeckAnalysis(game, format, building ? cards : savedCards)
  const tracked = tracksResults(game)
  const chooseCommander = canChooseCommander ? () => setChoosingCommander(true) : undefined
  const { deckId, ...search } = cardSearch
  const addsCards = building && !cardsUnavailable && !editingDisabled && !addUnavailable
  useHostDeckSearch(
    deckId,
    addsCards
      ? {
          ...search,
          game,
          format,
          deckKey,
          ...(search.onReplace
            ? {
                onReplace: (previous, next) => {
                  const error = search.onReplace?.(previous, next)
                  if (!error) setReplaceCompleted((count) => count + 1)
                  return error
                },
              }
            : {}),
        }
      : undefined,
  )
  const shownCards = building ? cards : savedCards
  const side = sideboardSection({ game, format })
  const sideCount = totalQuantity(shownCards.filter((card) => cardSection(card) === side?.id))
  const mainCount = totalQuantity(shownCards) - sideCount
  // why: the catalog pack (~20 MB JSON) is fetched, decoded and inserted on the JS thread, so starting it on the first Build tap stalls the frames the user is watching; starting it at deck open gets it out of the tap's way.
  useCatalogSync(game, prereleaseBuild() && !cardsUnavailable && shownCards.length > 0)
  const cardsMessage = cardsUnavailable ? (
    <Text
      style={themed($notes)}
      tx={cardsLoading ? "decks:deckView.cardsLoading" : "decks:deckView.cardsUnavailable"}
    />
  ) : shownCards.length === 0 ? (
    <Text style={themed($notes)} text={addUnavailable || translate("decks:deckView.noCards")} />
  ) : addUnavailable ? (
    <Text style={themed($notes)} text={addUnavailable} />
  ) : null
  const modeHeader = (
    <>
      <View style={themed($title)}>
        <Text text={name} preset="heading" size="xl" />
        <Text
          size="xs"
          tone="dim"
          text={joinParts([
            gameName(game),
            formatName(game, format),
            cardsUnavailable
              ? undefined
              : sideCount
                ? translate("decks:deckView.cardCountWithSide", {
                    main: mainCount,
                    side: sideCount,
                  })
                : cardCountLabel(mainCount),
          ])}
        />
        {building && version ? (
          <View style={$row}>
            <TextAction
              testID="deck-version-button"
              text={version.label}
              disabled={changes > 0 || busy || !onVersions}
              onPress={onVersions}
            />
            {version.latest ? null : (
              <Text
                size="sm"
                weight="medium"
                tone="dim"
                style={themed($notLatest)}
                tx="decks:deckView.notLatest"
              />
            )}
          </View>
        ) : null}
      </View>
      <DeckModeTabs mode={mode} onModeChange={onModeChange} game={game} />
    </>
  )
  return (
    <>
      <Header
        titleTx={guest ? "decks:deckView.guestTitle" : "decks:deckView.title"}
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
      {mode === "stats" ? (
        <View style={$statsColumn}>
          <DeckStats
            access={access}
            deckKey={deckKey ?? ""}
            deckName={name}
            game={game}
            format={format}
            header={modeHeader}
          />
        </View>
      ) : building ? (
        <DeckCardList
          header={
            <>
              {modeHeader}
              {deckKey && prereleaseBuild() ? (
                <BuiltDeckSwitch
                  deck={{ deckKey, name, game }}
                  cards={savedCards}
                  disabled={busy || cardsUnavailable}
                  onAddToCollection={
                    onAddToCollection && savedCards.length > 0
                      ? () => onAddToCollection("saved")
                      : undefined
                  }
                />
              ) : null}
            </>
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
          editing
          disabled={busy || cardsUnavailable || cardsCached || editingDisabled}
          commanderDisabled={busy || editingDisabled}
          canAdd={addsCards}
          addDisabled={busy}
          cardsUnavailable={cardsUnavailable}
          onFind={() => router.push({ pathname: "/cards", params: { deckId, game } })}
          onAdd={(card) => setAddError(search.onAdd(card))}
          onQueryChange={() => setAddError(undefined)}
          onChooseCommander={chooseCommander}
          onAddToCollection={onAddToCollection && (() => onAddToCollection("shown"))}
          onFocus={onFocus}
          onIncrement={onIncrement}
          onDecrement={onDecrement}
          onMove={onMove}
          onReplace={
            busy ||
            cardsUnavailable ||
            cardsCached ||
            editingDisabled ||
            !addsCards ||
            !search.onReplace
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
      ) : (
        <ScrollView style={$flex} contentContainerStyle={themed($deckListContent)}>
          {modeHeader}
          {play}
        </ScrollView>
      )}
      <BottomActionBar style={themed($bar)}>
        {error}
        {addError ? <Text size="xs" text={addError} style={themed($addError)} /> : null}
        {building
          ? commanderWarnings?.map((warning) => <Text key={warning} size="xs" text={warning} />)
          : null}
        {building && undo ? (
          <View style={$row}>
            <Text
              size="xs"
              style={$flex}
              tx="decks:deckView.removed"
              txOptions={{ card: undo.name }}
            />
            <TextAction tx="common:undo" style={$touch} onPress={undo.restore} />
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
        ) : !building ? (
          <View style={[themed($footer), $stretch]} testID="deck-play-bar">
            {tracked ? (
              <Button
                testID="add-match-result"
                tx="decks:deckView.addMatch"
                LeftAccessory={PlusAccessory}
                disabled={busy || !onAddMatch}
                style={[$flex, $barButton]}
                onPress={onAddMatch}
              />
            ) : null}
            <Button
              testID="start-game"
              tx="decks:play.startGame"
              preset="primary"
              disabled={busy || !onStartGame}
              style={[$flex, $barButton]}
              onPress={onStartGame}
            />
          </View>
        ) : (
          <View style={themed($footer)}>
            <Text
              size="xxs"
              tone="dim"
              style={$flex}
              text={
                saveStatus ??
                translate(guest ? "decks:deckView.savedOnDevice" : "decks:deckView.saved")
              }
            />
          </View>
        )}
      </BottomActionBar>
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
const $statsColumn: ViewStyle = { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" }
const $stretch: ViewStyle = { alignItems: "stretch" }
const $row: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $touch: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $noteInput: TextStyle = { minHeight: 120, textAlignVertical: "top" }
const $barButton: ViewStyle = { minHeight: 44 }
const $title: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
  paddingBottom: spacing.md,
})
const $notLatest: ThemedStyle<TextStyle> = ({ spacing }) => ({ marginStart: spacing.sm })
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
