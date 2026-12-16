import { useMemo, useState, type ReactNode } from "react"
import { Platform, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { router } from "expo-router"
import { SectionList } from "@legendapp/list/section-list"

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
import { formatName, gameName, localizedDeckSections } from "@/features/game/playSystems"
import { DeckStats } from "@/features/stats/DeckStats"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { matchKey } from "./cardNameMatch"
import { CardSearchScreen } from "./CardSearchScreen"
import { DeckAnalysisSheet, useDeckAnalysis } from "./DeckAnalysisPanel"
import { buildSections } from "./deckBuild"
import { DeckBuildTools } from "./DeckBuildTools"
import {
  DeckCardRow,
  CatalogResultRow,
  DeckCardSectionHeader,
  type CatalogRow,
} from "./DeckCardRow"
import { cardSection, printingKey, totalQuantity, type DeckCard } from "./deckCards"
import { cardCountLabel } from "./deckCopy"
import { isCommanderPick, moveTarget, sideboardSection } from "./deckDraft"
import { DeckIssues, useDeckIssues } from "./DeckIssues"
import { useHostDeckSearch, type DeckSearchHost } from "./deckSearchHost"
import { useCatalogSuggestions } from "./useCatalogSuggestions"
import { cardTypeSection } from "../../../convex/lib/games/deckSections"
import { identitySection, systemDefinition, tracksResults } from "../../../convex/lib/systems"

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
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [includeSideboard, setIncludeSideboard] = useState(false)
  const [printingPicks, setPrintingPicks] = useState<StorePicks>(NO_STORE_PICKS)
  const [discarding, setDiscarding] = useState(false)
  const [buildQuery, setBuildQuery] = useState("")
  const [addError, setAddError] = useState<string>()
  const [addConfirm, setAddConfirm] = useState(false)
  if (discarding && changes === 0) setDiscarding(false)
  const building = mode === "build"
  const analysis = useDeckAnalysis(game, format, building ? cards : savedCards)
  const tracked = tracksResults(game)
  const deckSections = localizedDeckSections(game, format)
  const chooseCommander = canChooseCommander ? () => setChoosingCommander(true) : undefined
  const { deckId, ...search } = cardSearch
  const addsCards = building && !cardsUnavailable && !editingDisabled && !addUnavailable
  useHostDeckSearch(deckId, addsCards ? { ...search, game, format, deckKey } : undefined)
  // why: matching folds case and accents, so "elesh" finds "Elesh Norn" and "jace" the Planeswalker.
  const queryKey = building && buildQuery.trim().length >= 2 ? matchKey(buildQuery) : ""
  const queriedCards = useMemo(
    () => (queryKey ? cards.filter((card) => matchKey(card.name).includes(queryKey)) : cards),
    [cards, queryKey],
  )
  const catalogSearch = useCatalogSuggestions(
    game,
    buildQuery,
    building && queryKey !== "" && queriedCards.length === 0 && addsCards,
  )
  const catalogOffers =
    queryKey !== "" && queriedCards.length === 0 && catalogSearch.suggestions.length > 0
  const sections = building
    ? buildSections(
        queriedCards,
        deckSections,
        analysis?.groupByType ? (card) => analysis.detailsFor(card)?.typeLine : undefined,
      )
    : []
  if (
    building &&
    !queryKey &&
    chooseCommander &&
    !sections.some((section) => section.board === "commander")
  ) {
    sections.unshift({
      board: "commander",
      label: translate("systems:section.commander"),
      data: [],
      quantity: 0,
    })
  }
  const listSections = catalogOffers
    ? [
        {
          board: "catalog",
          label: translate("decks:build.catalogResults"),
          data: catalogSearch.suggestions.map((printing): CatalogRow => ({
            game: printing.game,
            cardId: printing.cardId,
            providerCardId: printing.cardId,
            printingId: printing.printingId,
            name: printing.name,
            smallImageUrl: printing.smallImageUrl,
            imageUrl: printing.imageUrl,
            setCode: printing.setCode,
            collectorNumber: printing.collectorNumber,
            rarity: printing.rarity,
            quantity: 0,
          })),
          quantity: catalogSearch.suggestions.length,
        },
      ]
    : sections
  const addFromCatalog = (row: CatalogRow) => {
    setAddError(
      search.onAdd({
        name: row.name,
        quantity: 1,
        section: cardTypeSection(game, row) ?? "main",
        game,
        cardId: row.cardId,
        providerCardId: row.cardId,
        printingId: row.printingId,
        identityNamespace: systemDefinition(game)?.integration.identityNamespace ?? `${game}-card`,
        ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
        ...(row.smallImageUrl ? { smallImageUrl: row.smallImageUrl } : {}),
      }),
    )
  }
  const shownCards = building ? cards : savedCards
  const side = sideboardSection({ game, format })
  const sideCount = totalQuantity(shownCards.filter((card) => cardSection(card) === side?.id))
  const mainCount = totalQuantity(shownCards) - sideCount
  const commanderSideboard = identitySection(game, format)?.id === "commander"
  const ownershipCards = useMemo(
    () =>
      commanderSideboard && !includeSideboard
        ? shownCards.filter((card) => cardSection(card) !== side?.id)
        : shownCards,
    [commanderSideboard, includeSideboard, shownCards, side?.id],
  )
  const showOwnership = prereleaseBuild() && building && !cardsUnavailable && shownCards.length > 0
  const collectionRevision = useCollectionRevision(showOwnership)
  // why: the catalog pack (~20 MB JSON) is fetched, decoded and inserted on the JS thread, so starting it on the first Build tap stalls the frames the user is watching; starting it at deck open gets it out of the tap's way.
  const catalogSync = useCatalogSync(
    game,
    prereleaseBuild() && !cardsUnavailable && shownCards.length > 0,
  )
  const ownershipViews = useMemo(() => {
    void collectionRevision
    void catalogSync.version
    if (!showOwnership) return undefined
    // why: a Commander deck parked entirely in the sideboard has no main-deck cards to price, so fall back to the whole deck.
    const selected =
      commanderSideboard && !includeSideboard && ownershipCards.length > 0
        ? ownershipCards
        : shownCards
    return computeDeckOwnershipViews(game, shownCards, selected)
  }, [
    catalogSync.version,
    collectionRevision,
    commanderSideboard,
    game,
    includeSideboard,
    ownershipCards,
    showOwnership,
    shownCards,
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
    return resolveDeckCardRowMeta(game, shownCards, rowOwnership)
  }, [catalogSync.version, game, rowOwnership, shownCards])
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
  const issues = useDeckIssues(game, format, shownCards)
  const sectionLabel = (id: string) => deckSections.find((section) => section.id === id)?.label
  const cardsMessage = !building ? null : cardsUnavailable ? (
    <Text
      style={themed($notes)}
      tx={cardsLoading ? "decks:deckView.cardsLoading" : "decks:deckView.cardsUnavailable"}
    />
  ) : shownCards.length === 0 ? (
    <Text style={themed($notes)} text={addUnavailable || translate("decks:deckView.noCards")} />
  ) : addUnavailable ? (
    <Text style={themed($notes)} text={addUnavailable} />
  ) : null
  const rowsDisabled = busy || cardsUnavailable || cardsCached || editingDisabled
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
      ) : (
        <SectionList
          {...NATIVE_LIST_PROPS}
          style={$flex}
          contentContainerStyle={themed($content)}
          sections={listSections}
          keyExtractor={(card, index) => `${printingKey(card)}:${index}`}
          stickySectionHeadersEnabled={false}
          estimatedItemSize={DECK_ROW_HEIGHT}
          extraData={rowMeta}
          recycleItems
          ListHeaderComponent={
            <>
              {modeHeader}
              {building ? (
                <>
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
                  {ownership ? (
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
                      <View style={$row}>
                        {ownership.missingCards > 0 && onAddToCollection ? (
                          <TextAction
                            testID="deck-add-to-collection"
                            tx="decks:collection.addToCollection"
                            size="xs"
                            style={$touch}
                            onPress={() => setAddConfirm(true)}
                          />
                        ) : null}
                        {buyMissingCount > 0 && catalogReady ? (
                          <TextAction
                            testID="deck-buy-missing"
                            tx="decks:collection.buyMissing"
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
                              setCheckoutOpen(true)
                            }}
                          />
                        ) : null}
                      </View>
                    </View>
                  ) : null}
                  <DeckBuildTools
                    analysis={
                      cardsUnavailable || cards.length === 0 ? undefined : analysis?.analysis
                    }
                    findDisabled={busy || !addsCards}
                    query={buildQuery}
                    onQueryChange={(text) => {
                      setAddError(undefined)
                      setBuildQuery(text)
                    }}
                    onFind={() => router.push({ pathname: "/cards", params: { deckId, game } })}
                    onAnalysis={() => setAnalysisOpen(true)}
                  />
                  {queryKey !== "" && queriedCards.length === 0 && catalogSearch.ready ? (
                    <Text size="sm" tone="dim" tx="decks:build.noMatches" />
                  ) : null}
                </>
              ) : (
                play
              )}
              {cardsMessage}
              {building && !cardsUnavailable && shownCards.length > 0 ? (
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
              onChooseCommander={
                building && section.board === "commander" ? chooseCommander : undefined
              }
              disabled={busy || editingDisabled}
            />
          )}
          renderItem={({ item, section }) => {
            if (section.board === "catalog") {
              return (
                <CatalogResultRow
                  card={item as CatalogRow}
                  game={game}
                  disabled={busy}
                  onAdd={addFromCatalog}
                />
              )
            }
            const to = building && onMove ? moveTarget({ game, format }, item) : undefined
            const meta = rowMeta?.get(item)
            return (
              <DeckCardRow
                card={item}
                game={game}
                format={format}
                editing={building}
                subtitle={building ? analysis?.detailsFor(item)?.typeLine : undefined}
                priceCents={meta?.priceCents}
                owned={meta?.owned}
                needed={meta?.needed}
                disabled={rowsDisabled}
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
          ListFooterComponent={
            building ? (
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
            ) : null
          }
        />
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
      {ownership && ownership.missingCards > 0 ? (
        <ConfirmDialog
          visible={addConfirm}
          title={translate("decks:collection.addConfirmTitle")}
          message={translate("decks:collection.addConfirmBody", {
            count: ownership.missingCards,
          })}
          confirmText={translate("decks:collection.addToCollection")}
          cancelText={translate("common:cancel")}
          backdropAccessibilityLabel={translate("common:cancel")}
          busy={busy}
          dialogTestID="deck-add-collection-dialog"
          confirmTestID="deck-add-collection-confirm"
          cancelTestID="deck-add-collection-cancel"
          onClose={() => setAddConfirm(false)}
          onConfirm={() => {
            setAddConfirm(false)
            onAddToCollection?.("shown")
          }}
        />
      ) : null}
      {ownership ? (
        <StoreCheckoutSheet
          visible={checkoutOpen}
          game={game}
          items={ownership.items}
          picks={printingPicks}
          onPicksChange={setPrintingPicks}
          includeSideboard={commanderSideboard && sideCount > 0 ? includeSideboard : undefined}
          onIncludeSideboardChange={
            commanderSideboard && sideCount > 0 ? setIncludeSideboard : undefined
          }
          onOpenCard={onFocus}
          onClose={() => setCheckoutOpen(false)}
        />
      ) : null}
      {analysis ? (
        <DeckAnalysisSheet
          visible={analysisOpen}
          analysis={analysis.analysis}
          cards={shownCards}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisOpen(false)}
          onChooseCommander={chooseCommander}
        />
      ) : null}
    </>
  )
}
const DECK_ROW_HEIGHT = 76
const NATIVE_LIST_PROPS = Platform.select({
  native: { keyboardShouldPersistTaps: "handled" } as const,
})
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
// why: Legend List's web build styles a plain div, so RN-only keys like paddingHorizontal and alignSelf do nothing there.
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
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
const $ownershipStrip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingTop: spacing.xs,
})
const $footer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.sm,
  alignItems: "center",
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
