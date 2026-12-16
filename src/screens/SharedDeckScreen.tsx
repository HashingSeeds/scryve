import { useEffect, useState, type ReactNode } from "react"
import { SectionList, View } from "react-native"
import type { ViewStyle } from "react-native"
import { useMutation, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { DeckListSkeleton } from "@/components/DeckLoadingState"
import { Header, HeaderBack } from "@/components/Header"
import { LoadingProgress } from "@/components/LoadingProgress"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { useSheetPresence } from "@/components/useSheetPresence"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { loadCardDetails } from "@/features/decks/cardDetailsCache"
import { CardSearchScreen } from "@/features/decks/CardSearchScreen"
import { DeckAnalysisSheet, useDeckAnalysis } from "@/features/decks/DeckAnalysisPanel"
import { buildSections } from "@/features/decks/deckBuild"
import { DeckBuildTools } from "@/features/decks/DeckBuildTools"
import { DeckCardRow, DeckCardSectionHeader } from "@/features/decks/DeckCardRow"
import {
  cardDetailsKey,
  deckCardFields,
  printingKey,
  totalQuantity,
  type DeckCard,
} from "@/features/decks/deckCards"
import { cardCountLabel } from "@/features/decks/deckCopy"
import { cardsChanged, moveTarget, type DeckEdit, type DeckEdits } from "@/features/decks/deckDraft"
import { useSaveNewDeck } from "@/features/decks/localDeckSync"
import { SaveDestination, useSaveDestination } from "@/features/decks/SaveDestination"
import {
  keepSharedDeck,
  sharedDeckPayload,
  type SharedDeckView,
} from "@/features/decks/sharedDecks"
import { useDeckEditor } from "@/features/decks/useDeckEditor"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import type { PreviousGame } from "@/features/game/localSession"
import { formatName, gameName, localizedDeckSections } from "@/features/game/playSystems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage, convexErrorCode } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"

type SharedDeckScreenProps = {
  token: string
  access?: CloudAccess
  onBack: () => void
  /** why: called once any local game in play has been settled. */
  onPlay: (deckKey: string, previous?: PreviousGame) => void
  onSaved: (deckId: string) => void
  onOwned?: (deckId: string) => void
}

export function SharedDeckScreen(props: SharedDeckScreenProps) {
  return (
    <ConvexQueryBoundary
      resetKey={props.token}
      fallback={({ retry }) => (
        <SharedDeckFrame onBack={props.onBack} status="unavailable">
          <Text tone="dim" tx="decks:detail.loadFailed" />
          <Button tx="common:retry" onPress={retry} />
        </SharedDeckFrame>
      )}
    >
      <SharedDeckQuery {...props} />
    </ConvexQueryBoundary>
  )
}

function SharedDeckQuery(props: SharedDeckScreenProps) {
  const shared = useQuery(api.decks.shared, { token: props.token })
  if (shared === undefined) return <SharedDeckFrame onBack={props.onBack} status="loading" />
  if (shared === null)
    return (
      <SharedDeckFrame onBack={props.onBack} status="unavailable">
        <Text testID="shared-deck-unavailable" tone="dim" tx="decks:shared.unavailable" />
      </SharedDeckFrame>
    )
  return <SharedDeckList shared={shared} {...props} />
}

function SharedDeckFrame({
  onBack,
  status,
  children,
}: {
  onBack: () => void
  status: "loading" | "unavailable"
  children?: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <SharedDeckHeader onBack={onBack} />
      <LoadingProgress
        state={status}
        edge="bottom"
        accessibilityText={translate(
          status === "loading" ? "decks:detail.loading" : "decks:detail.unavailable",
        )}
      />
      <View style={themed($message)}>
        {status === "loading" ? (
          <>
            <View style={themed($titleSkeleton)}>
              <View style={themed($nameLine)} />
              <View style={themed($metaLine)} />
            </View>
            <DeckListSkeleton sections={[]} />
          </>
        ) : null}
        {children}
      </View>
      {status === "loading" ? (
        // why: the loaded deck brings its action bar, so loading holds the same strip at the bottom.
        <BottomActionBar style={themed($bar)}>
          <View testID="shared-deck-bar-reserved" style={$reservedAction} />
        </BottomActionBar>
      ) : null}
    </Screen>
  )
}

function SharedDeckHeader({ onBack }: { onBack: () => void }) {
  const { theme } = useAppTheme()
  return (
    <Header
      titleTx="decks:shared.title"
      backgroundColor={theme.colors.surface}
      LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
    />
  )
}

function SharedDeckList({
  shared,
  token,
  access,
  onBack,
  onPlay,
  onSaved,
  onOwned,
}: SharedDeckScreenProps & { shared: SharedDeckView }) {
  const { themed, theme } = useAppTheme()
  useEffect(() => {
    if (shared.ownedDeckId) onOwned?.(shared.ownedDeckId)
  }, [onOwned, shared.ownedDeckId])
  const destination = useSaveDestination(access)
  const saveNewDeck = useSaveNewDeck(destination.access?.ownerId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [focused, setFocused] = useState<DeckCard & { boardLabel: string }>()
  const focus = useSheetPresence(focused)
  const { name, game, format, cards } = shared
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const deckSections = localizedDeckSections(game, format)
  const submitSuggestion = useMutation(api.deckSuggestions.submit)
  const editor = useDeckEditor<DeckEdits | undefined>(() => undefined)
  const draft = editor.draft
  const suggesting = draft !== undefined
  const [editError, setEditError] = useState<string>()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [editedFrom, setEditedFrom] = useState(shared.fingerprint)
  const listCards = suggesting ? draft.cards : cards
  const analysis = useDeckAnalysis(game, format, listCards)
  const sections = buildSections(listCards, deckSections)
  const changed = suggesting ? cardsChanged(draft.cards, cards) : false
  const canSuggest = shared.mode === "suggest" && Boolean(access?.ready)
  const signIn = access && !access.ready && !access.loading ? access : undefined
  const busy = saving || Boolean(access?.loading)
  const finishCurrent = useFinishCurrentGame({ ownerId: access?.ownerId, gamesOnly: true })

  function applyEdit(action: DeckEdit): string | undefined {
    const fail = editor.edit(action, { game, format })
    setEditError(fail)
    return fail
  }

  function startSuggesting() {
    setSent(false)
    setEditError(undefined)
    setEditedFrom(shared.fingerprint)
    editor.setDraft({ cards })
  }

  function stopSuggesting() {
    editor.setDraft(undefined)
    setEditError(undefined)
    setSearchOpen(false)
  }

  async function send() {
    if (!draft) return
    setSending(true)
    setSearchOpen(false)
    try {
      await submitSuggestion({
        token,
        fingerprint: editedFrom,
        cards: draft.cards.map(deckCardFields),
      })
      stopSuggesting()
      setSent(true)
    } catch (cause) {
      const closed = convexErrorCode(cause) === "shared_deck_not_found"
      setEditError(
        convexErrorMessage(
          cause,
          translate(closed ? "decks:shared.suggestClosed" : "decks:shared.sendFailed"),
        ),
      )
    } finally {
      setSending(false)
    }
  }

  // why: the deck is cached only once the player settles, so Keep playing never evicts an older cached deck.
  function play() {
    finishCurrent.finishCurrentThen((previous) => {
      if (!keepSharedDeck(shared, token))
        return setError(translate("decks:guestStorage.saveFailed"))
      onPlay(shared.deckKey, previous)
    })
  }

  async function save() {
    setSaving(true)
    setError(undefined)
    try {
      onSaved(await saveNewDeck(sharedDeckPayload(shared), destination.value))
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:detail.saveFailed")))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <SharedDeckHeader onBack={onBack} />
      <SectionList
        testID="shared-deck"
        style={$flex}
        contentContainerStyle={themed($content)}
        sections={sections}
        keyExtractor={(card, index) => `${printingKey(card)}:${index}`}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={themed($title)}>
            <Text testID="shared-deck-name" preset="heading" size="xl" text={name} />
            <Text
              size="xs"
              tone="dim"
              text={joinParts([
                gameName(game),
                formatName(game, format),
                cardCountLabel(totalQuantity(listCards)),
              ])}
            />
            {suggesting ? (
              <DeckBuildTools
                analysis={analysis?.analysis}
                onFind={() => !sending && setSearchOpen(true)}
                onAnalysis={() => setAnalysisOpen(true)}
              />
            ) : (
              <>
                {analysis ? (
                  <TextAction
                    testID="shared-deck-analysis"
                    tx="decks:build.analysis"
                    onPress={() => setAnalysisOpen(true)}
                  />
                ) : null}
                {canSuggest ? (
                  <TextAction
                    testID="shared-deck-suggest"
                    tx="decks:shared.suggest"
                    onPress={startSuggesting}
                  />
                ) : null}
              </>
            )}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <DeckCardSectionHeader label={section.label} quantity={section.quantity} />
        )}
        renderItem={({ item, section }) => {
          const to = suggesting ? moveTarget({ game, format }, item) : undefined
          return (
            <DeckCardRow
              card={item}
              game={game}
              format={format}
              editing={suggesting}
              disabled={sending}
              onFocus={(card) => setFocused({ ...card, boardLabel: section.label })}
              onIncrement={suggesting ? (card) => applyEdit({ type: "add", card }) : () => {}}
              onDecrement={suggesting ? (card) => applyEdit({ type: "remove", card }) : () => {}}
              move={
                to
                  ? {
                      label: translate("decks:cardRow.move", {
                        card: item.name,
                        section: deckSections.find((option) => option.id === to)?.label ?? to,
                      }),
                      onPress: () => applyEdit({ type: "move", card: item }),
                    }
                  : undefined
              }
            />
          )
        }}
      />
      <BottomActionBar style={themed($bar)}>
        {error ? <AlertNote text={error} /> : null}
        {editError ? <AlertNote text={editError} /> : null}
        {sent ? <AlertNote tone="info" text={translate("decks:shared.suggestionSent")} /> : null}
        {suggesting ? (
          <>
            <Button
              testID="shared-deck-send"
              preset="primary"
              tx={sending ? "decks:saving" : "decks:shared.sendSuggestion"}
              disabled={sending || !changed}
              onPress={() => void send()}
            />
            <Button
              testID="shared-deck-suggest-cancel"
              tx="common:cancel"
              disabled={sending}
              onPress={stopSuggesting}
            />
          </>
        ) : signIn ? (
          <>
            {shared.mode === "suggest" ? (
              <Text size="xs" tone="dim" tx="decks:shared.signinToSuggest" />
            ) : null}
            <Button
              testID="shared-deck-sign-in"
              preset="primary"
              text={signIn.actionLabel ?? signIn.message}
              onPress={signIn.request}
            />
          </>
        ) : access?.loading ? (
          // why: reserves the action's height so it resolving cannot shift the list.
          <View testID="shared-deck-bar-reserved" style={$reservedAction} />
        ) : (
          <>
            <Button
              testID="shared-deck-play"
              preset="primary"
              tx="decks:shared.play"
              disabled={busy}
              onPress={play}
            />
            <SaveDestination destination={destination} />
            <Button
              testID="shared-deck-save"
              tx={saving ? "decks:saving" : "decks:shared.addToMine"}
              disabled={busy}
              onPress={() => void save()}
            />
          </>
        )}
      </BottomActionBar>
      {focus.shown ? (
        <CardFocusDialog
          visible={focus.visible}
          onDismissed={focus.onDismissed}
          onClose={() => setFocused(undefined)}
          card={{
            ...focus.shown,
            game,
            cardId:
              focus.shown.scryfallId ??
              focus.shown.cardId ??
              focus.shown.printingId ??
              focus.shown.providerCardId,
          }}
          details={loadCardDetails()[cardDetailsKey(focus.shown, game)]}
        />
      ) : null}
      {analysis ? (
        <DeckAnalysisSheet
          visible={analysisOpen}
          analysis={analysis.analysis}
          cards={listCards}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisOpen(false)}
        />
      ) : null}
      {searchOpen ? (
        <CardSearchScreen
          game={game}
          format={format}
          commanderCards={listCards}
          onClose={() => setSearchOpen(false)}
          onRemove={(card) => applyEdit({ type: "remove", card })}
          onAdd={(card) => applyEdit({ type: "add", card })}
        />
      ) : null}
      {finishCurrent.sheet}
    </Screen>
  )
}

const $flex: ViewStyle = { flex: 1 }
// why: mirrors Button's own minimum height, so the reserved strip equals the action that replaces it.
const $reservedAction: ViewStyle = { minHeight: 56 }
const $screen: ViewStyle = { flex: 1, width: "100%" }
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
const $title: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
// why: the fixed Screen bottom-aligns its content, so the frame fills the screen to stay at the top.
const $message: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.sm,
  padding: spacing.md,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
const $titleSkeleton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
const $nameLine: ThemedStyle<ViewStyle> = ({ colors }) => ({
  height: 24,
  width: "55%",
  backgroundColor: colors.separator,
})
const $metaLine: ThemedStyle<ViewStyle> = ({ colors }) => ({
  height: 12,
  width: "45%",
  backgroundColor: colors.separator,
})
const $bar: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.surface })
