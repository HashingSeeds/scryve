import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import { Platform, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { List } from "@/components/List"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { resolveDeckCardRowMeta } from "@/features/collection/cardRowMeta"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { useCollectionRevision } from "@/features/collection/collectionStore"
import { computeDeckOwnershipViews } from "@/features/collection/deckOwnership"
import { NO_STORE_PICKS, type StorePicks } from "@/features/collection/storeCheckout"
import { StoreCheckoutSheet } from "@/features/collection/StoreCheckoutSheet"
import { supportsStoreCheckout } from "@/features/collection/systemCapabilities"
import { formatName, localizedDeckSections } from "@/features/game/playSystems"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { joinParts } from "@/i18n/format"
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
import { sideboardSection } from "./deckDraft"
import { DeckIssuesSheet, deckIssueLine, useDeckIssues } from "./DeckIssues"
import { searchCardEntry, type SearchCard } from "./searchCardEntry"
import { useCatalogSuggestions } from "./useCatalogSuggestions"
import { identitySection, systemDefinition } from "../../../convex/lib/systems"

type DeckListRow =
  | {
      kind: "header"
      key: string
      board: string
      label: string
      quantity: number
      cards: readonly DeckCard[]
    }
  | { kind: "catalog"; key: string; card: SearchCard }
  | { kind: "card"; key: string; card: DeckCard }

type DeckPageAction = {
  label: string
  testID: string
  onPress?: () => void
  disabled?: boolean
}

export function DeckCardList({
  header,
  actions,
  afterActions,
  notice,
  footer,
  game,
  format,
  cards,
  analysis,
  built,
  commanderDisabled,
  canAdd,
  addDisabled,
  cardsUnavailable,
  onFind,
  onAdd,
  onQueryChange,
  onChooseCommander,
  onMarkOwned,
  onFocus,
  onReplace,
  replaceCompleted = 0,
  selectedKeys,
  onStartSelection,
  onToggleCard,
  onToggleSection,
}: {
  /** why: hidden while the player searches, so results stay above the keyboard. */
  header: ReactNode
  actions?: { lead: DeckPageAction; trail?: DeckPageAction; hand?: boolean }
  afterActions?: ReactNode
  notice?: ReactNode
  footer?: ReactElement
  game: string
  format: string
  cards: DeckCard[]
  /** why: the owner's screen starts analysis at deck open, before this list mounts. */
  analysis: ReturnType<typeof useDeckAnalysis>
  built?: boolean
  commanderDisabled?: boolean
  /** why: also gates catalog results when a filter matches nothing in the deck. */
  canAdd: boolean
  /** why: rows can be locked (cached cards) while adding stays open, so filters and catalog adds only wait on a save in flight. */
  addDisabled?: boolean
  cardsUnavailable?: boolean
  onFind?: () => void
  onAdd?: (card: DeckCard) => void
  onQueryChange?: () => void
  onChooseCommander?: () => void
  onMarkOwned?: () => void
  onFocus: (card: DeckCard) => void
  onReplace?: (card: DeckCard, query: string | undefined) => void
  replaceCompleted?: number
  selectedKeys?: ReadonlySet<string>
  onStartSelection?: (card: DeckCard) => void
  onToggleCard?: (card: DeckCard) => void
  onToggleSection?: (cards: readonly DeckCard[]) => void
}) {
  const { themed } = useAppTheme()
  const selecting = selectedKeys !== undefined
  const [analysisSheet, setAnalysisSheet] = useState<"overview" | "hand">()
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const completedReplace = useRef(replaceCompleted)
  useEffect(() => {
    if (replaceCompleted === completedReplace.current) return
    completedReplace.current = replaceCompleted
    setCheckoutOpen(true)
  }, [replaceCompleted])
  const [includeSideboard, setIncludeSideboard] = useState(false)
  const [printingPicks, setPrintingPicks] = useState<StorePicks>(NO_STORE_PICKS)
  const [query, setQuery] = useState("")
  const [searchFocused, setSearchFocused] = useState(false)
  const [showingIssues, setShowingIssues] = useState(false)
  const [issuesOpen, setIssuesOpen] = useState(false)
  // why: the ownership chain is hundreds of sqlite reads, so it settles one commit after the list mounts; rows paint first and show placeholders until then.
  const [settled, setSettled] = useState(false)
  useEffect(() => setSettled(true), [])
  const deckSections = localizedDeckSections(game, format)
  const sectionLabel = useCallback(
    (id: string) => deckSections.find((section) => section.id === id)?.label ?? id,
    [deckSections],
  )
  const issues = useDeckIssues(game, format, cards)
  const issueLine = useMemo(
    () => deckIssueLine(issues, { section: sectionLabel, format: (id) => formatName(game, id) }),
    [game, issues, sectionLabel],
  )
  // why: matching folds case and accents, so "elesh" finds "Elesh Norn" and "jace" the Planeswalker.
  const queryKey = query.trim().length >= 2 ? matchKey(query) : ""
  const searching = searchFocused || queryKey !== ""
  useEffect(() => {
    if (searching || !issueLine?.cards.length) setShowingIssues(false)
    if (!issueLine?.hasHiddenDeckLevel) setIssuesOpen(false)
  }, [searching, issueLine?.cards.length, issueLine?.hasHiddenDeckLevel])
  const issueFilter = !searching && showingIssues && issueLine?.cards.length ? issueLine : undefined
  const queriedCards = useMemo(
    () =>
      cards.filter(
        (card) =>
          (!queryKey || matchKey(card.name).includes(queryKey)) &&
          (!issueFilter || issueFilter.reasons.has(card.name)),
      ),
    [cards, issueFilter, queryKey],
  )
  const catalogSearch = useCatalogSuggestions(
    game,
    query,
    queryKey !== "" && queriedCards.length === 0 && canAdd && !selecting,
  )
  const catalogOffers =
    !selecting &&
    queryKey !== "" &&
    queriedCards.length === 0 &&
    catalogSearch.suggestions.length > 0
  const sections = buildSections(
    queriedCards,
    deckSections,
    analysis?.groupByType ? (card) => analysis.detailsFor(card)?.typeLine : undefined,
  )
  if (
    !queryKey &&
    !issueFilter &&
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
  const listRows = useMemo<DeckListRow[]>(() => {
    if (catalogOffers) {
      return [
        {
          kind: "header",
          key: "header:catalog",
          board: "catalog",
          label: translate("decks:build.catalogResults"),
          quantity: catalogSearch.suggestions.length,
          cards: [],
        },
        ...catalogSearch.suggestions.map((card, index): DeckListRow => {
          const id = "scryfallId" in card ? card.scryfallId : card.cardId
          return { kind: "catalog", key: `catalog:${id}:${index}`, card }
        }),
      ]
    }
    const out: DeckListRow[] = []
    sections.forEach((section, sectionIndex) => {
      out.push({
        kind: "header",
        key: `header:${sectionIndex}:${section.board}:${section.label}`,
        board: section.board,
        label: section.label,
        quantity: section.quantity,
        cards: section.data,
      })
      section.data.forEach((card, itemIndex) => {
        out.push({
          kind: "card",
          key: `card:${sectionIndex}:${printingKey(card)}:${itemIndex}`,
          card,
        })
      })
    })
    return out
  }, [catalogOffers, catalogSearch.suggestions, sections])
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
  const ownershipEnabled = prereleaseBuild() && hasCards
  const showOwnership = ownershipEnabled && settled
  const collectionRevision = useCollectionRevision(showOwnership)
  const catalogSync = useCatalogSync(game, ownershipEnabled)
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
  const reserveMetaSpace =
    ownershipEnabled &&
    (onMarkOwned !== undefined
      ? !rowMeta
      : catalogSync.supported && (!rowMeta || catalogSync.syncing))
  const extraData = useMemo(
    () => ({ rowMeta, reserveMetaSpace, issueFilter, selectedKeys }),
    [rowMeta, reserveMetaSpace, issueFilter, selectedKeys],
  )
  const checkoutSupported = supportsStoreCheckout(game)
  const catalogReady = useMemo(() => {
    void catalogSync.version
    return (
      ownershipEnabled &&
      checkoutSupported &&
      catalogDb.hasPrintings(game) &&
      catalogDb.hasPrices(game)
    )
  }, [catalogSync.version, checkoutSupported, game, ownershipEnabled])
  const showBuyAction =
    ownershipEnabled && checkoutSupported && (catalogReady || catalogSync.syncing)
  const openCheckout = () => {
    if (
      commanderSideboard &&
      !includeSideboard &&
      ownership?.missingCards === 0 &&
      buyMissingCount > 0
    ) {
      setIncludeSideboard(true)
    }
    setCheckoutOpen(true)
  }
  const hand = Boolean(actions?.hand && analysis && hasCards)
  const actionRow = actions
    ? [
        { ...actions.lead, primary: true },
        ...(showBuyAction
          ? [
              {
                label:
                  ownership && buyMissingCount > 0
                    ? translate("decks:deckView.buyCount", { count: buyMissingCount })
                    : translate("decks:deckView.buy"),
                testID: "deck-buy-missing",
                disabled: !catalogReady || !ownership,
                onPress: catalogReady && ownership ? openCheckout : undefined,
              },
            ]
          : []),
        ...(hand
          ? [
              {
                label: translate("decks:deckView.hand"),
                testID: "deck-sample-hand",
                onPress: () => setAnalysisSheet("hand"),
              },
            ]
          : actions.trail
            ? [actions.trail]
            : []),
      ]
    : []
  return (
    <>
      <List
        key={searching ? "search" : "list"}
        // why: the keyboard would otherwise cover the last search results on iOS.
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        style={$flex}
        contentContainerStyle={themed($deckListContent)}
        data={listRows}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.kind}
        estimatedItemSize={ownershipEnabled ? DECK_ROW_HEIGHT_WITH_META : DECK_ROW_HEIGHT}
        extraData={extraData}
        ListHeaderComponent={
          <>
            {searching ? null : header}
            {!searching && actionRow.length > 0 ? (
              <View style={themed($actions)}>
                {actionRow.map((action) => (
                  <Button
                    key={action.testID}
                    testID={action.testID}
                    text={action.label}
                    preset={"primary" in action ? "primary" : undefined}
                    disabled={action.disabled || !action.onPress}
                    style={$action}
                    onPress={action.onPress}
                  />
                ))}
              </View>
            ) : null}
            {searching ? null : afterActions}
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
              onAnalysis={() => setAnalysisSheet("overview")}
            />
            {!searching && ownership ? (
              <View testID="deck-ownership-bar" style={themed($line)}>
                <Text
                  size="xs"
                  tone="dim"
                  style={$flex}
                  text={joinParts([
                    built
                      ? translate("decks:built.on")
                      : translate("decks:collection.ownedShort", {
                          owned: ownership.ownedCards,
                          total: ownership.totalCards,
                        }),
                    ownership.missingCards > 0
                      ? translate("decks:collection.missingCount", {
                          count: ownership.missingCards,
                        })
                      : undefined,
                  ])}
                />
                {ownership.missingCards > 0 && onMarkOwned ? (
                  <TextAction
                    testID="deck-add-to-collection"
                    tx="decks:collection.markOwned"
                    size="xs"
                    onPress={onMarkOwned}
                  />
                ) : null}
              </View>
            ) : !searching && ownershipEnabled ? (
              <View
                testID="deck-ownership-bar-placeholder"
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={themed($line)}
              />
            ) : null}
            {!searching && hasCards && issueLine ? (
              <View testID="deck-issues" style={themed($line)}>
                <Text size="xs" style={[$flex, themed($issueText)]} text={issueLine.text} />
                {issueLine.hasHiddenDeckLevel ? (
                  <TextAction
                    testID="deck-issues-view-all"
                    size="xs"
                    text={translate("decks:issues.viewAll", { count: issues.length })}
                    onPress={() => setIssuesOpen(true)}
                  />
                ) : null}
                {issueLine.cards.length > 0 ? (
                  <TextAction
                    testID="deck-issues-show"
                    tx={issueFilter ? "decks:issues.showAll" : "decks:issues.show"}
                    size="xs"
                    onPress={() => setShowingIssues(!issueFilter)}
                  />
                ) : null}
              </View>
            ) : null}
            {queryKey !== "" &&
            queriedCards.length === 0 &&
            catalogSearch.suggestions.length === 0 &&
            (catalogSearch.ready || !canAdd || selecting) ? (
              <Text size="sm" tone="dim" tx="decks:build.noMatches" />
            ) : null}
            {searching ? null : notice}
          </>
        }
        renderItem={({ item: row }) => {
          if (row.kind === "header") {
            const sectionCards = selecting && row.board !== "catalog" ? row.cards : []
            const canToggle = selecting && sectionCards.length > 0 && Boolean(onToggleSection)
            const selectedCount = canToggle
              ? sectionCards.filter((card) => selectedKeys.has(printingKey(card))).length
              : 0
            const selectionState = !canToggle
              ? undefined
              : selectedCount === 0
                ? "none"
                : selectedCount === sectionCards.length
                  ? "all"
                  : "some"
            return (
              <DeckCardSectionHeader
                label={row.label}
                quantity={row.quantity}
                onChooseCommander={
                  !selecting && row.board === "commander" ? onChooseCommander : undefined
                }
                disabled={commanderDisabled}
                selectionState={selectionState}
                onToggleSection={canToggle ? () => onToggleSection?.(sectionCards) : undefined}
                testID={canToggle ? `deck-section-header-${row.board}-${row.label}` : undefined}
              />
            )
          }
          if (row.kind === "catalog") {
            return (
              <CatalogResultRow
                card={row.card}
                game={game}
                disabled={addDisabled}
                onAdd={(card) => onAdd?.(searchCardEntry(game, card, "main"))}
              />
            )
          }
          const item = row.card
          const meta = rowMeta?.get(item)
          const tagsMissing = onMarkOwned !== undefined || (meta?.owned ?? 0) > 0
          return (
            <DeckCardRow
              card={item}
              game={game}
              format={format}
              editing={false}
              subtitle={analysis?.detailsFor(item)?.typeLine}
              issue={issueFilter?.reasons.get(item.name)}
              priceCents={meta?.priceCents}
              owned={tagsMissing ? meta?.owned : undefined}
              needed={tagsMissing ? meta?.needed : undefined}
              reserveMetaSpace={reserveMetaSpace}
              selected={selectedKeys ? selectedKeys.has(printingKey(item)) : undefined}
              onFocus={selecting ? (onToggleCard ?? onFocus) : onFocus}
              onLongPress={onStartSelection}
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
            ((card) =>
              onReplace(card, replacementQuery(game, analysis?.detailsFor(card)?.typeLine)))
          }
          onClose={() => setCheckoutOpen(false)}
        />
      ) : null}
      {analysis ? (
        <DeckAnalysisSheet
          visible={analysisSheet !== undefined}
          initialTab={analysisSheet}
          analysis={analysis.analysis}
          cards={cards}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisSheet(undefined)}
          onChooseCommander={onChooseCommander}
        />
      ) : null}
      <DeckIssuesSheet
        visible={issuesOpen}
        game={game}
        issues={issues}
        sectionLabel={sectionLabel}
        onClose={() => setIssuesOpen(false)}
      />
    </>
  )
}

function replacementQuery(game: string, typeLine: string | undefined) {
  if (!typeLine) return undefined
  const filter = systemDefinition(game)?.cardFilters?.find((entry) => entry.id === "type")
  const types = filter && "fallback" in filter ? filter.fallback : undefined
  const type = types?.find((entry) => typeLine.includes(entry))
  return type ? `t:${type.toLowerCase()}` : undefined
}

const DECK_ROW_HEIGHT = 73
const DECK_ROW_HEIGHT_WITH_META = 84
const $flex: ViewStyle = { flex: 1 }
const $action: ViewStyle = { flex: 1, minHeight: 44 }
// why: Legend List's web build styles a plain div, so RN-only keys like paddingHorizontal and alignSelf do nothing there.
const $deckListContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
  paddingTop: spacing.md,
})
const $line: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 32,
})
const $issueText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
