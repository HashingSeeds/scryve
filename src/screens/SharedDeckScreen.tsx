import { useEffect, useState, type ReactNode } from "react"
import { SectionList, View } from "react-native"
import type { ViewStyle } from "react-native"
import { useQuery } from "convex/react"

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
import { DeckAnalysisSheet, useDeckAnalysis } from "@/features/decks/DeckAnalysisPanel"
import { buildSections } from "@/features/decks/deckBuild"
import { DeckCardRow, DeckCardSectionHeader } from "@/features/decks/DeckCardRow"
import {
  cardDetailsKey,
  printingKey,
  totalQuantity,
  type DeckCard,
} from "@/features/decks/deckCards"
import { cardCountLabel } from "@/features/decks/deckCopy"
import { useSaveNewDeck } from "@/features/decks/localDeckSync"
import { SaveDestination, useSaveDestination } from "@/features/decks/SaveDestination"
import {
  keepSharedDeck,
  sharedDeckPayload,
  type SharedDeckView,
} from "@/features/decks/sharedDecks"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import type { PreviousGame } from "@/features/game/localSession"
import { formatName, gameName, localizedDeckSections } from "@/features/game/playSystems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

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
  const sections = buildSections(cards, localizedDeckSections(game, format))
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const analysis = useDeckAnalysis(game, format, cards)
  const signIn = access && !access.ready && !access.loading ? access : undefined
  const busy = saving || Boolean(access?.loading)
  const finishCurrent = useFinishCurrentGame({ ownerId: access?.ownerId, gamesOnly: true })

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
                cardCountLabel(totalQuantity(cards)),
              ])}
            />
            {analysis ? (
              <TextAction
                testID="shared-deck-analysis"
                tx="decks:build.analysis"
                onPress={() => setAnalysisOpen(true)}
              />
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <DeckCardSectionHeader label={section.label} quantity={section.quantity} />
        )}
        renderItem={({ item, section }) => (
          <DeckCardRow
            card={item}
            game={game}
            format={format}
            editing={false}
            onFocus={(card) => setFocused({ ...card, boardLabel: section.label })}
            onIncrement={() => {}}
            onDecrement={() => {}}
          />
        )}
      />
      <BottomActionBar style={themed($bar)}>
        {error ? <AlertNote text={error} /> : null}
        {signIn ? (
          <Button
            testID="shared-deck-sign-in"
            preset="primary"
            text={signIn.actionLabel ?? signIn.message}
            onPress={signIn.request}
          />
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
          cards={cards}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisOpen(false)}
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
