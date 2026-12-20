import { useEffect, useRef, useState, type ReactNode } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"
import { useAction, useMutation, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { DeckActionsSheet } from "@/components/DeckActionsSheet"
import { DeckListSkeleton } from "@/components/DeckLoadingState"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { LoadingProgress } from "@/components/LoadingProgress"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { loadCardDetails } from "@/features/decks/cardDetailsCache"
import { CardSearchScreen } from "@/features/decks/CardSearchScreen"
import { useDeckAnalysis } from "@/features/decks/DeckAnalysisPanel"
import { DeckCardList } from "@/features/decks/DeckCardList"
import {
  cardDetailsKey,
  cardSection,
  deckCardFields,
  printingKey,
  type DeckCard,
} from "@/features/decks/deckCards"
import { cardsChanged, moveTarget, type DeckEdit, type DeckEdits } from "@/features/decks/deckDraft"
import { DeckPageHeader } from "@/features/decks/DeckPageHeader"
import { useSaveNewDeck } from "@/features/decks/localDeckSync"
import { SaveDestination, useSaveDestination } from "@/features/decks/SaveDestination"
import {
  keepSharedDeck,
  sharedDeckPayload,
  type SharedDeckView,
} from "@/features/decks/sharedDecks"
import { useDeckEditor } from "@/features/decks/useDeckEditor"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { LocalGameRepository } from "@/features/game/localPersistence"
import type { PreviousGame } from "@/features/game/localSession"
import { localizedDeckSections } from "@/features/game/playSystems"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage, convexErrorCode } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import { suggestionCardIdentity } from "../../convex/lib/deckFingerprint"
import { SCRYFALL_COLLECTION_SIZE } from "../../convex/lib/policy"

type SharedDeckScreenProps = {
  token: string
  shared?: SharedDeckView
  access?: CloudAccess
  onBack: () => void
  /** why: called once any local game in play has been settled. */
  onPlay: (deckKey: string, previous?: PreviousGame) => void
  onSaved: (deckId: string) => void
  onOwned?: (deckId: string) => void
}

export function SharedDeckScreen(props: SharedDeckScreenProps) {
  if (props.shared) {
    return <SharedDeckList shared={props.shared} {...props} />
  }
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

function SharedDeckHeader({ onBack, onMore }: { onBack: () => void; onMore?: () => void }) {
  const { theme } = useAppTheme()
  return (
    <Header
      title=""
      backgroundColor={theme.colors.surface}
      LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      RightActionComponent={
        <HeaderIcon
          icon="more"
          label={translate("decks:deckView.details")}
          testID="shared-deck-more"
          disabled={!onMore}
          onPress={onMore}
        />
      }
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
  const [focusedKey, setFocusedKey] = useState<string>()
  const { name, game, format, cards } = shared
  const deckSections = localizedDeckSections(game, format)
  const submitSuggestion = useMutation(api.deckSuggestions.submit)
  const lookUpMagicCards = useAction(api.cards.byIds)
  const lookUpCatalogCard = useAction(api.cards.byCatalogId)
  const editor = useDeckEditor<DeckEdits | undefined>(() => undefined)
  const draft = editor.draft
  const suggesting = draft !== undefined
  const [editError, setEditError] = useState<string>()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const playAfterMenu = useRef(false)
  const [editedFrom, setEditedFrom] = useState(shared.fingerprint)
  const listCards = suggesting ? draft.cards : cards
  const analysis = useDeckAnalysis(game, format, listCards)
  const changed = suggesting ? cardsChanged(draft.cards, shared.suggestedCards ?? cards) : false
  const canSuggest = shared.mode === "suggest" && Boolean(access?.ready)
  const signIn = access && !access.ready && !access.loading ? access : undefined
  const busy = saving || Boolean(access?.loading)
  const focus = useSheetPresence(focusedKey)
  const focusedCard = listCards.find((card) => printingKey(card) === focus.shown)
  useEffect(() => {
    if (focus.shown && !focusedCard) {
      setFocusedKey(undefined)
      focus.reset()
    }
  }, [focus, focus.shown, focusedCard])
  const sectionLabel = (id: string) =>
    deckSections.find((section) => section.id === id)?.label ?? id
  const focusedTarget =
    suggesting && focusedCard ? moveTarget({ game, format }, focusedCard) : undefined
  const finishCurrent = useFinishCurrentGame({ ownerId: access?.ownerId, gamesOnly: true })

  function applyEdit(action: DeckEdit): string | undefined {
    const fail = editor.edit(action, { game, format })
    setEditError(fail)
    return fail
  }

  const addCard = (card: DeckCard) => applyEdit({ type: "add", card })
  const removeCard = (card: DeckCard) => applyEdit({ type: "remove", card })
  const moveCard = (card: DeckCard) => applyEdit({ type: "move", card })

  function startSuggesting() {
    setSent(false)
    setEditError(undefined)
    setEditedFrom(shared.fingerprint)
    editor.setDraft({ cards: shared.suggestedCards ?? cards })
  }

  function stopSuggesting() {
    editor.setDraft(undefined)
    setEditError(undefined)
    setSearchOpen(false)
  }

  async function loadAddedCards(suggested: DeckCard[]) {
    const known = new Set(cards.map(suggestionCardIdentity))
    const added = suggested.filter((card) => !known.has(suggestionCardIdentity(card)))
    const deviceId = new LocalGameRepository().getDeviceId()
    const scryfallIds = added.flatMap((card) => (card.scryfallId ? [card.scryfallId] : []))
    for (let start = 0; start < scryfallIds.length; start += SCRYFALL_COLLECTION_SIZE)
      await lookUpMagicCards({
        scryfallIds: scryfallIds.slice(start, start + SCRYFALL_COLLECTION_SIZE),
        deviceId,
      })
    await Promise.all(
      added.flatMap((card) =>
        !card.scryfallId && card.cardId
          ? [lookUpCatalogCard({ game, cardId: card.cardId, deviceId })]
          : [],
      ),
    )
  }

  async function send() {
    if (!draft) return
    setSending(true)
    setSearchOpen(false)
    try {
      await loadAddedCards(draft.cards)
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
      <SharedDeckHeader
        onBack={onBack}
        onMore={signIn || suggesting ? undefined : () => setMenuOpen(true)}
      />
      <DeckCardList
        header={<DeckPageHeader name={name} game={game} format={format} cards={listCards} />}
        actions={
          !suggesting && !signIn && !access?.loading
            ? {
                lead: {
                  label: translate(saving ? "decks:saving" : "decks:shared.copyDeck"),
                  testID: "shared-deck-save",
                  disabled: busy,
                  onPress: () => void save(),
                },
                trail: canSuggest
                  ? {
                      label: translate(
                        shared.suggestedCards
                          ? "decks:shared.editSuggestion"
                          : "decks:shared.suggest",
                      ),
                      testID: "shared-deck-suggest",
                      onPress: startSuggesting,
                    }
                  : undefined,
              }
            : undefined
        }
        afterActions={
          !suggesting && !signIn && !access?.loading ? (
            <View style={themed($destination)}>
              <SaveDestination destination={destination} />
            </View>
          ) : null
        }
        game={game}
        format={format}
        cards={listCards}
        analysis={analysis}
        canAdd={suggesting}
        addDisabled={sending}
        onFind={suggesting ? () => setSearchOpen(true) : undefined}
        onAdd={addCard}
        onFocus={(card) => {
          if (!sending) setFocusedKey(printingKey(card))
        }}
      />
      {error || editError || sent || suggesting || signIn || access?.loading ? (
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
            <View testID="shared-deck-bar-reserved" style={$reservedAction} />
          ) : null}
        </BottomActionBar>
      ) : null}
      <DeckActionsSheet
        visible={menuOpen}
        actions={[
          {
            id: "play",
            label: translate("decks:shared.play"),
            blocked: busy ? translate("decks:detail.loading") : undefined,
            onPress: () => {
              playAfterMenu.current = true
              setMenuOpen(false)
            },
          },
        ]}
        onClose={() => setMenuOpen(false)}
        onDismissed={() => {
          // why: iOS won't present the finish-game sheet while this one is still leaving.
          if (!playAfterMenu.current) return
          playAfterMenu.current = false
          play()
        }}
      />
      {focusedCard ? (
        <CardFocusDialog
          visible={focus.visible}
          onDismissed={focus.onDismissed}
          onClose={() => setFocusedKey(undefined)}
          card={{
            ...focusedCard,
            boardLabel: sectionLabel(cardSection(focusedCard)),
            game,
            cardId:
              focusedCard.scryfallId ??
              focusedCard.cardId ??
              focusedCard.printingId ??
              focusedCard.providerCardId,
          }}
          details={loadCardDetails()[cardDetailsKey(focusedCard, game)]}
          {...(suggesting
            ? {
                onIncrement: sending ? undefined : () => addCard(focusedCard),
                onDecrement: sending
                  ? undefined
                  : () => {
                      if (focusedCard.quantity <= 1) setFocusedKey(undefined)
                      removeCard(focusedCard)
                    },
                move:
                  !sending && focusedTarget
                    ? {
                        label: translate("decks:cardFocus.moveTo", {
                          section: sectionLabel(focusedTarget),
                        }),
                        onPress: () => {
                          moveCard(focusedCard)
                          setFocusedKey(undefined)
                        },
                      }
                    : undefined,
              }
            : { showQuantity: false })}
        />
      ) : null}
      {searchOpen ? (
        <CardSearchScreen
          game={game}
          format={format}
          commanderCards={listCards}
          onClose={() => setSearchOpen(false)}
          onRemove={removeCard}
          onAdd={addCard}
        />
      ) : null}
      {finishCurrent.sheet}
    </Screen>
  )
}

// why: mirrors Button's own minimum height, so the reserved strip equals the action that replaces it.
const $reservedAction: ViewStyle = { minHeight: 56 }
const $screen: ViewStyle = { flex: 1, width: "100%" }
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
const $destination: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingTop: spacing.sm })
const $bar: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.surface })
