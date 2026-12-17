import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react"
import { Platform, View } from "react-native"
import type { ViewStyle } from "react-native"
import { SectionList } from "@legendapp/list/section-list"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { resolveDeckCardRowMeta } from "@/features/collection/cardRowMeta"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { useCollectionRevision } from "@/features/collection/collectionStore"
import { computeDeckOwnershipViews } from "@/features/collection/deckOwnership"
import {
  NO_STORE_PICKS,
  STORES,
  planStoreCheckout,
  usePreferredCheckoutCondition,
  usePreferredCheckoutStore,
  type StorePicks,
} from "@/features/collection/storeCheckout"
import { StoreCheckoutSheet } from "@/features/collection/StoreCheckoutSheet"
import { supportsStoreCheckout } from "@/features/collection/systemCapabilities"
import { gameName, localizedDeckSections } from "@/features/game/playSystems"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatCurrency } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { matchKey } from "./cardNameMatch"
import { DeckAnalysisSheet, type useDeckAnalysis } from "./DeckAnalysisPanel"
import { buildSections } from "./deckBuild"
import { DeckBuildTools } from "./DeckBuildTools"
import { CatalogResultRow, DeckCardRow, DeckCardSectionHeader } from "./DeckCardRow"
import { cardSection, printingKey, totalQuantity, type DeckCard } from "./deckCards"
import { moveTarget, sideboardSection } from "./deckDraft"
import { DeckIssues, useDeckIssues } from "./DeckIssues"
import { searchCardEntry, type SearchCard } from "./searchCardEntry"
import { useCatalogSuggestions } from "./useCatalogSuggestions"
import { identitySection, systemDefinition } from "../../../convex/lib/systems"

/** why: the owner's Build tab and a shared deck draw one list, so a viewer sees the same analysis, filter, ownership and issues; each screen brings its own header and actions. */
export function DeckCardList({
  header,
  notice,
  footer,
  game,
  format,
  cards,
  analysis,
  editing,
  disabled,
  commanderDisabled,
  canAdd,
  addDisabled,
  cardsUnavailable,
  onFind,
  onAdd,
  onQueryChange,
  onChooseCommander,
  onAddToCollection,
  onFocus,
  onIncrement,
  onDecrement,
  onMove,
  onReplace,
}: {
  /** why: hidden while the player searches, so results stay above the keyboard. */
  header: ReactNode
  notice?: ReactNode
  footer?: ReactElement
  game: string
  format: string
  cards: DeckCard[]
  /** why: the owner's screen starts analysis at deck open, before this list mounts. */
  analysis: ReturnType<typeof useDeckAnalysis>
  editing: boolean
  disabled?: boolean
  commanderDisabled?: boolean
  /** why: also gates catalog results when a filter matches nothing in the deck. */
  canAdd: boolean
  /** why: rows can be locked (cached cards) while adding stays open, so Browse and catalog adds only wait on a save in flight. */
  addDisabled?: boolean
  cardsUnavailable?: boolean
  onFind?: () => void
  onAdd?: (card: DeckCard) => void
  onQueryChange?: () => void
  onChooseCommander?: () => void
  onAddToCollection?: () => void
  onFocus: (card: DeckCard) => void
  onIncrement: (card: DeckCard) => void
  onDecrement: (card: DeckCard) => void
  onMove?: (card: DeckCard) => void
  /** why: Buy's Change card searches for a card to swap in; `query` starts the search on the card's type. */
  onReplace?: (card: DeckCard, query: string | undefined) => void
}) {
  const { themed } = useAppTheme()
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  // why: Buy reopens with a refreshed cart once search has swapped out a copy of the card it sent there.
  const replacing = useRef<{ key: string; quantity: number }>(undefined)
  useEffect(() => {
    const sent = replacing.current
    if (!sent) return
    const left = cards.find((card) => printingKey(card) === sent.key)?.quantity ?? 0
    if (left >= sent.quantity) return
    replacing.current = undefined
    setCheckoutOpen(true)
  }, [cards])
  const [includeSideboard, setIncludeSideboard] = useState(false)
  const [printingPicks, setPrintingPicks] = useState<StorePicks>(NO_STORE_PICKS)
  const [query, setQuery] = useState("")
  const [searchFocused, setSearchFocused] = useState(false)
  // why: the ownership chain is hundreds of sqlite reads, so it settles one commit after the list mounts; rows paint first and show placeholders until then.
  const [settled, setSettled] = useState(false)
  useEffect(() => setSettled(true), [])
  const deckSections = localizedDeckSections(game, format)
  // why: matching folds case and accents, so "elesh" finds "Elesh Norn" and "jace" the Planeswalker.
  const queryKey = query.trim().length >= 2 ? matchKey(query) : ""
  const queriedCards = useMemo(
    () => (queryKey ? cards.filter((card) => matchKey(card.name).includes(queryKey)) : cards),
    [cards, queryKey],
  )
  const catalogSearch = useCatalogSuggestions(
    game,
    query,
    queryKey !== "" && queriedCards.length === 0 && canAdd,
  )
  const catalogOffers =
    queryKey !== "" && queriedCards.length === 0 && catalogSearch.suggestions.length > 0
  const searching = searchFocused || queryKey !== ""
  const sections = buildSections(
    queriedCards,
    deckSections,
    analysis?.groupByType ? (card) => analysis.detailsFor(card)?.typeLine : undefined,
  )
  if (
    !queryKey &&
    onChooseCommander &&
    !sections.some((section) => section.board === "commander")
  ) {
    sections.unshift({
      board: "commander",
      label: translate("systems:section.commander"),
      data: [],
      quantity: 0,
    })
  }
  const listSections: {
    board: string
    label: string
    data: readonly (DeckCard | SearchCard)[]
    quantity: number
  }[] = catalogOffers
    ? [
        {
          board: "catalog",
          label: translate("decks:build.catalogResults"),
          data: catalogSearch.suggestions,
          quantity: catalogSearch.suggestions.length,
        },
      ]
    : sections
  const side = sideboardSection({ game, format })
  const sideCount = totalQuantity(cards.filter((card) => cardSection(card) === side?.id))
  const commanderSideboard = identitySection(game, format)?.id === "commander"
  const ownershipCards = useMemo(
    () =>
      commanderSideboard && !includeSideboard
        ? cards.filter((card) => cardSection(card) !== side?.id)
        : cards,
    [commanderSideboard, includeSideboard, cards, side?.id],
  )
  const hasCards = !cardsUnavailable && cards.length > 0
  const showOwnership = prereleaseBuild() && settled && hasCards
  const collectionRevision = useCollectionRevision(showOwnership)
  const catalogSync = useCatalogSync(game, prereleaseBuild() && hasCards)
  const ownershipViews = useMemo(() => {
    void collectionRevision
    void catalogSync.version
    if (!showOwnership) return undefined
    // why: a Commander deck parked entirely in the sideboard has no main-deck cards to price, so fall back to the whole deck.
    const selected =
      commanderSideboard && !includeSideboard && ownershipCards.length > 0 ? ownershipCards : cards
    return computeDeckOwnershipViews(game, cards, selected)
  }, [
    catalogSync.version,
    collectionRevision,
    commanderSideboard,
    game,
    includeSideboard,
    ownershipCards,
    showOwnership,
    cards,
  ])
  const ownership = ownershipViews?.selected
  const rowOwnership = ownershipViews?.full
  const buyMissingCount =
    ownership && ownership.missingCards > 0
      ? ownership.missingCards
      : (rowOwnership?.missingCards ?? 0)
  const rowMeta = useMemo(() => {
    void catalogSync.version
    if (!rowOwnership) return undefined
    return resolveDeckCardRowMeta(game, cards, rowOwnership)
  }, [catalogSync.version, game, rowOwnership, cards])
  const checkoutSupported = supportsStoreCheckout(game)
  const catalogReady = useMemo(() => {
    void catalogSync.version
    return (
      showOwnership &&
      checkoutSupported &&
      catalogDb.hasPrintings(game) &&
      catalogDb.hasPrices(game)
    )
  }, [catalogSync.version, checkoutSupported, game, showOwnership])
  const preferredStore = usePreferredCheckoutStore(game)
  const preferredCondition = usePreferredCheckoutCondition()
  // why: the bar shows what the Buy missing sheet charges at the player's chosen store and condition, so the two totals agree.
  const checkoutPlan = useMemo(
    () =>
      checkoutSupported && ownership && ownership.missingCards > 0
        ? planStoreCheckout(
            game,
            ownership.items,
            preferredStore,
            printingPicks[preferredStore],
            preferredCondition,
          )
        : undefined,
    [checkoutSupported, game, ownership, preferredStore, printingPicks, preferredCondition],
  )
  const missingCents = checkoutPlan?.totalCents ?? 0
  // why: the total only covers copies with a usable price; excluded or unpriced copies must not read as included.
  const pricedMissingCopies =
    checkoutPlan?.lines.reduce(
      (sum, line) => sum + (line.unitCents !== undefined ? line.item.missing : 0),
      0,
    ) ?? 0
  const missingLine =
    !ownership || ownership.missingCards === 0
      ? undefined
      : pricedMissingCopies > 0 && missingCents > 0 && pricedMissingCopies < ownership.missingCards
        ? translate("decks:collection.ownershipMissingPartial", {
            missing: ownership.missingCards,
            cost: formatCurrency(missingCents, "USD"),
            priced: pricedMissingCopies,
            store: STORES[preferredStore],
          })
        : missingCents > 0 && pricedMissingCopies >= ownership.missingCards
          ? translate("decks:collection.ownershipMissing", {
              missing: ownership.missingCards,
              cost: formatCurrency(missingCents, "USD"),
            })
          : translate("decks:collection.ownershipMissingNoPrice", {
              missing: ownership.missingCards,
            })
  const issues = useDeckIssues(game, format, cards)
  const sectionLabel = (id: string) => deckSections.find((section) => section.id === id)?.label
  return (
    <>
      <SectionList
        key={searching ? "search" : "list"}
        {...NATIVE_LIST_PROPS}
        style={$flex}
        contentContainerStyle={themed($deckListContent)}
        sections={listSections}
        keyExtractor={(card, index) =>
          `${"quantity" in card ? printingKey(card) : card.name}:${index}`
        }
        stickySectionHeadersEnabled={false}
        estimatedItemSize={DECK_ROW_HEIGHT}
        extraData={rowMeta}
        recycleItems
        ListHeaderComponent={
          <>
            {searching ? null : header}
            {!searching && ownership ? (
              <View testID="deck-ownership-bar" style={themed($ownershipStrip)}>
                <View style={$flex}>
                  <Text
                    size="xs"
                    weight="medium"
                    text={translate("decks:collection.ownershipSummary", {
                      owned: ownership.ownedCards,
                      total: ownership.totalCards,
                    })}
                  />
                  <Text
                    size="xs"
                    tone="dim"
                    text={
                      ownership.missingCards === 0
                        ? translate("decks:collection.ownershipComplete")
                        : (missingLine ?? "")
                    }
                  />
                  {ownership.missingCards > 0 && !checkoutSupported ? (
                    <Text
                      testID="deck-checkout-unavailable"
                      size="xs"
                      tone="dim"
                      tx="decks:collection.checkoutUnavailable"
                      txOptions={{ game: gameName(game) }}
                    />
                  ) : null}
                </View>
                <View style={themed($stripActions)}>
                  {ownership.missingCards > 0 && onAddToCollection ? (
                    <TextAction
                      testID="deck-add-to-collection"
                      tx="decks:collection.addToCollection"
                      size="xs"
                      style={$touch}
                      onPress={onAddToCollection}
                    />
                  ) : null}
                  {catalogReady ? (
                    <TextAction
                      testID="deck-buy-missing"
                      tx={
                        buyMissingCount > 0
                          ? "decks:collection.buyMissing"
                          : "decks:collection.buyDeck"
                      }
                      size="xs"
                      style={$touch}
                      onPress={() => {
                        if (
                          commanderSideboard &&
                          !includeSideboard &&
                          ownership.missingCards === 0 &&
                          buyMissingCount > 0
                        ) {
                          setIncludeSideboard(true)
                        }
                        replacing.current = undefined
                        setCheckoutOpen(true)
                      }}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}
            <DeckBuildTools
              analysis={hasCards ? analysis?.analysis : undefined}
              findDisabled={addDisabled || !canAdd}
              query={query}
              onQueryChange={(text) => {
                onQueryChange?.()
                setQuery(text)
              }}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              searching={searching}
              onExitSearch={() => {
                setQuery("")
                setSearchFocused(false)
              }}
              onFind={onFind}
              onAnalysis={() => setAnalysisOpen(true)}
            />
            {queryKey !== "" &&
            queriedCards.length === 0 &&
            catalogSearch.suggestions.length === 0 &&
            (catalogSearch.ready || !canAdd) ? (
              <Text size="sm" tone="dim" tx="decks:build.noMatches" />
            ) : null}
            {searching ? null : notice}
            {!searching && hasCards ? (
              <DeckIssues
                game={game}
                issues={issues}
                sectionLabel={(id) => sectionLabel(id) ?? id}
              />
            ) : null}
          </>
        }
        renderSectionHeader={({ section }) => (
          <DeckCardSectionHeader
            label={section.label}
            quantity={section.quantity}
            onChooseCommander={section.board === "commander" ? onChooseCommander : undefined}
            disabled={commanderDisabled}
          />
        )}
        renderItem={({ item }) => {
          // why: deck rows carry a quantity; catalog suggestions are search results, which don't.
          if (!("quantity" in item)) {
            return (
              <CatalogResultRow
                card={item}
                game={game}
                disabled={addDisabled}
                onAdd={(card) => onAdd?.(searchCardEntry(game, card, "main"))}
              />
            )
          }
          const to = editing && onMove ? moveTarget({ game, format }, item) : undefined
          const meta = rowMeta?.get(item)
          return (
            <DeckCardRow
              card={item}
              game={game}
              format={format}
              editing={editing}
              subtitle={analysis?.detailsFor(item)?.typeLine}
              priceCents={meta?.priceCents}
              owned={meta?.owned}
              needed={meta?.needed}
              disabled={disabled}
              onFocus={onFocus}
              onIncrement={onIncrement}
              onDecrement={onDecrement}
              move={
                to && onMove
                  ? {
                      label: translate("decks:cardRow.move", {
                        card: item.name,
                        section: sectionLabel(to) ?? to,
                      }),
                      onPress: () => onMove(item),
                    }
                  : undefined
              }
            />
          )
        }}
        ListFooterComponent={footer}
      />
      {ownership ? (
        <StoreCheckoutSheet
          visible={checkoutOpen}
          game={game}
          items={ownership.items}
          titleTx={buyMissingCount > 0 ? "decks:collection.buyMissing" : "decks:collection.buyDeck"}
          picks={printingPicks}
          onPicksChange={setPrintingPicks}
          includeSideboard={commanderSideboard && sideCount > 0 ? includeSideboard : undefined}
          onIncludeSideboardChange={
            commanderSideboard && sideCount > 0 ? setIncludeSideboard : undefined
          }
          onChangeCard={
            onReplace &&
            ((card) => {
              replacing.current = { key: printingKey(card), quantity: card.quantity }
              onReplace(card, replacementQuery(game, analysis?.detailsFor(card)?.typeLine))
            })
          }
          onClose={() => setCheckoutOpen(false)}
        />
      ) : null}
      {analysis ? (
        <DeckAnalysisSheet
          visible={analysisOpen}
          analysis={analysis.analysis}
          cards={cards}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisOpen(false)}
          onChooseCommander={onChooseCommander}
        />
      ) : null}
    </>
  )
}

// why: a game whose search has a Type filter starts Change card's search on the card's type, the first of the filter's listed types the card has.
function replacementQuery(game: string, typeLine: string | undefined) {
  if (!typeLine) return undefined
  const filter = systemDefinition(game)?.cardFilters?.find((entry) => entry.id === "type")
  const types = filter && "fallback" in filter ? filter.fallback : undefined
  const type = types?.find((entry) => typeLine.includes(entry))
  return type ? `t:${type.toLowerCase()}` : undefined
}

const DECK_ROW_HEIGHT = 76
const NATIVE_LIST_PROPS = Platform.select({
  native: { keyboardShouldPersistTaps: "handled" } as const,
  // why: the keyboard would otherwise cover the last search results on iOS.
  ios: {
    keyboardShouldPersistTaps: "handled",
    automaticallyAdjustKeyboardInsets: true,
  } as const,
})
const $flex: ViewStyle = { flex: 1 }
const $touch: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
// why: Legend List's web build styles a plain div, so RN-only keys like paddingHorizontal and alignSelf do nothing there.
export const $deckListContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $ownershipStrip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingTop: spacing.xs,
})
const $stripActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
