import {
  Children,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { LegendList } from "@legendapp/list/react-native"
import { useConvex } from "convex/react"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"
import { useMMKVBoolean } from "react-native-mmkv"

import { Button } from "@/components/Button"
import type { BuyPrinting, FocusedCardDetails } from "@/components/CardFocusDialog"
import { CardFocusDialog, cardColorIdentityLabel, colorLabel } from "@/components/CardFocusDialog"
import { CardImage } from "@/components/CardImage"
import type { DeckAction } from "@/components/DeckActionsSheet"
import { DialogCard, $dialogActions, $dialogButton } from "@/components/DialogCard"
import { FilterButton, FilterPill, FilterGroup } from "@/components/FilterPill"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { Icon, PressableIcon } from "@/components/Icon"
import { SectionHeader } from "@/components/NumberLane"
import { RetryableError } from "@/components/RetryableError"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { SelectField } from "@/components/SelectField"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import {
  catalogSetIndex,
  normalizePrintingName,
  type ValuedCollectionEntry,
} from "@/features/collection/cardPricing"
import { resolveCardRowMeta, type CardMetaTarget } from "@/features/collection/cardRowMeta"
import { catalogPrintingsAsOf, useCatalogSync } from "@/features/collection/catalogSync"
import { COLLECTION_GAMES, collectionGameLabel } from "@/features/collection/collectionGames"
import {
  currentCollectionScope,
  deckPlace,
  listCollectionEntries,
  useCollectionRevision,
} from "@/features/collection/collectionStore"
import {
  addScannedCopy,
  changeScannedCopy,
  type RemovedScannedCopy,
  removeScannedCopy,
  restoreScannedCopy,
} from "@/features/collection/scannedCopies"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import {
  supportsDeckScanning,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useLastingOffline } from "@/features/connected/useLastingOffline"
import { LocalGameRepository } from "@/features/game/localPersistence"
import {
  cardFilterLabel,
  cardFilterOptionLabel,
  localizedDeckSections,
  playSystemId,
  playSystemShortLabel,
} from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import type { BackAction } from "@/features/game/useBackToBoard"
import { findLocalCardByName, useLocalCatalogSearch } from "@/features/rules/localCards"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatRatio, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage, convexRetryAfterMs } from "@/utils/convexError"
import { storage } from "@/utils/storage"
import { useStableCallbacks } from "@/utils/useStableCallbacks"

import {
  completeCardDetails,
  datasetLegalityFreshSince,
  loadCardDetails,
  partialMagicDetails,
  readCardDetail,
  saveCardDetails,
  staleCardDetails,
} from "./cardDetailsCache"
import { CardFilterGroup } from "./CardFilterGroup"
import {
  cardOptions,
  filterGroups,
  matchesCardFilters,
  filterTerms,
  pickedCount,
  type CardFilterState,
} from "./cardFilters"
import { CardMetaStrip, withCardMetaLabel } from "./CardMetaStrip"
import { searchCardNames } from "./cardNameMatch"
import {
  formatCardQuery,
  identityTerm,
  parseCardQuery,
  querySections,
  querySpans,
  querySuggestions,
  type CardQuery,
} from "./cardQuery"
import {
  CardScanner,
  type CardScan,
  type ScannedCardAdd,
  type ScannedPrintingOverride,
  type ScannedPrintingUpdate,
  type ScanReplaceTarget,
} from "./CardScanner"
import { cardSource, SCRYFALL_SOURCE } from "./cardSources"
import {
  COLOR_MATCHES,
  COMMANDER_COLORS,
  matchesColors,
  SEARCH_COLORS,
  toggleColor,
  type ColorMatch,
} from "./colorMatch"
import { isBackground, isEligibleCommander, choosesBackground } from "./commanderSelection"
import { correctedListEntry } from "./correctedList"
import {
  cardDetailsKey,
  cardSection,
  printingKey,
  type CommanderColor,
  type DeckCard,
} from "./deckCards"
import { isCommanderPick, sideboardSection } from "./deckDraft"
import {
  appendUnresolvedLostCards,
  loadUnresolvedLostCards,
  lostCardsStorageKey,
  saveUnresolvedLostCards,
  type LostCardsLoadResult,
} from "./deckScanLostCards"
import { deckScanSlot, matchesScan, type DeckScanSlot } from "./deckScanSlot"
import type { KnownCardEntry } from "./deckVersionsCache"
import type { GuestDeckPayload } from "./guestDeck"
import {
  localMagicSearch,
  NAME_MATCHES,
  oracleExcerpt,
  readsOnDevice,
  SCRYFALL_SYNTAX,
  splitSetTerm,
  type MagicCards,
} from "./localMagicSearch"
import { searchCardEntry, type PrintingCard, type SearchCard } from "./searchCardEntry"
import { useCapabilityReleases } from "./useCapabilityReleased"
import { useCardDetails } from "./useCardDetails"
import { useCardNameIndex } from "./useCardNameIndex"
import { useCardSearchAnalytics } from "./useCardSearchAnalytics"
import { cardHasUncommonPrinting } from "./useDeckEditor"
import { useMagicCards } from "./useMagicCards"
import { api } from "../../../convex/_generated/api"
import type { CatalogCard } from "../../../convex/lib/games/cards"
import { cardTypeSection, type SectionCard } from "../../../convex/lib/games/deckSections"
import { isLocalCardGame, localCardToCatalogCard } from "../../../convex/lib/localCards"
import {
  isSystemId,
  MAGIC_CARD_FILTERS,
  picksCommander,
  systemDefinition,
  type CardFilterDefinition,
} from "../../../convex/lib/systems"
import { canReadCardText } from "../../../modules/card-text-reader"

type PreviewCard = DeckCard & Pick<BuyPrinting, "setCode" | "collectorNumber">
type OwnedCard = ValuedCollectionEntry<StoredCollectionEntry>
type ListEntry = GuestDeckPayload["cards"][number]
/** why: Wrong card must undo both the owned copy and any list add, which no longer match one to one. */
type DeckScan = {
  copyId: string
  slot: DeckScanSlot
  card: SearchCard
  entry?: ListEntry
  replacedCard?: ListEntry
  replacedCardLost?: true
  lostCards?: ListEntry[]
  persistedLostCards?: ListEntry[]
}

export function clearUnresolvedLostCards(
  _deckKey: string | undefined,
  deckVersionKey: string | undefined,
): void {
  saveUnresolvedLostCards(deckVersionKey, [])
}

export type CardSearchCollection = {
  actions?: ReactNode
  headerTitle?: string
  headerTitleActions?: readonly DeckAction[]
  ownedOnlySearch?: boolean
  hideGameFilters?: boolean
  /** why: System and Sort live in the filter dialog with the filter rules, per the page design. */
  filterExtras?: ReactNode
  /** why: non-default collection filter choices (such as Sort) count on the Filters chip and clear with Clear all. */
  extraFilterCount?: number
  onClearFilters?: () => void
  /** why: bumping this clears active search state (e.g. entering Places) without unmounting the tabs. */
  searchReset?: number
  /** why: the Catalog and Places landing tabs render above the search row. */
  tabs?: ReactNode
  /** why: the To buy tab is a plain list, so it shows no query bar and no catalog results. */
  hideSearch?: boolean
  summary: ReactNode
  entries: readonly OwnedCard[]
  entriesOnSearch?: boolean
  /** why: the list keeps drawn rows until its data or this changes, so select mode left the steppers up. */
  rowState?: unknown
  renderEntry: (owned: OwnedCard) => ReactElement
  catalogDetail: (card: SearchCard) => string | undefined
  catalogAction: (card: SearchCard) => ReactNode
  /** why: the collection's To buy tab adds the printing the player is looking at, with its price. */
  onBuy?: (card: DeckCard, printing: BuyPrinting) => void
  toBuyCount?: (card: DeckCard, printing: BuyPrinting) => number
  /** why: the collection's value sort, which catalog results follow when Scryfall can order them. */
  priceOrder?: PriceOrder
}
type PriceOrder = "asc" | "desc"
type ResultItem = SearchCard | { kind: "owned"; owned: OwnedCard } | { kind: "catalog" }

const SCRYFALL = "Scryfall"
const CAN_READ_CARDS = Platform.OS !== "web" && canReadCardText
/** why: color identity sits beside the mana a card costs, so its section shows just above that group. */
const COLORS_BEFORE = "cost"
/** why: Text's 24pt line puts the extra room above typed text on iOS, so the bar's parts keep Rubik's own 16pt line, as its placeholder does. */
const QUERY_LINE_HEIGHT = 19
/** why: a result row's usual height, which the list uses to place rows before it measures them. */
const RESULT_HEIGHT = 84
/** why: a grid tile's height on a phone, which the list uses the same way. */
const TILE_HEIGHT = 240
/** why: a filter's search field has its row of matches under it, which the keyboard must leave in view. */
const SUGGESTIONS_BELOW_FIELD = 56
const NO_RESULTS = [] as const
const NO_OPTIONS: readonly string[] = []
// why: LegendList's web build copies unknown props onto its <div>, so native-only props would warn.
const NATIVE_RESULTS_PROPS = Platform.select({
  native: { keyboardShouldPersistTaps: "handled", keyboardDismissMode: "on-drag" } as const,
})
const NO_CARD_FILTERS: readonly CardFilterDefinition[] = []
const COMMANDER_REFRESH_BATCH_SIZE = 75

const PRINTING_SET_SYNTAX =
  /(^|[\s(])-?(s|set|e|edition|b|block|a|art|artist|frame|border|stamp|watermark|wm):/i
const PRINTING_VALUE_SYNTAX = /(^|[\s(])-?(cn|number|r|rarity|usd|eur|tix|year|date)\s*[:<>=]/i
const PRINTING_IS_SYNTAX =
  /(^|[\s(])-?is:(foil|nonfoil|etched|full|fullart|borderless|extended|extendedart|showcase|retro|promo|new)\b/i
const PRINTING_CHEAPEST_SYNTAX = /(^|[\s(])-?cheapest\b/i
const PRINTING_NEW_SYNTAX = /(^|[\s(])-?new\s*[:<>=]/i

/** why: a set, printing, price, or finish term scopes a search to printings, so an owned row matches only its printing; other terms match by card. */
function isPrintingScopedSyntax(queryText: string): boolean {
  return (
    PRINTING_SET_SYNTAX.test(queryText) ||
    PRINTING_VALUE_SYNTAX.test(queryText) ||
    PRINTING_IS_SYNTAX.test(queryText) ||
    PRINTING_CHEAPEST_SYNTAX.test(queryText) ||
    PRINTING_NEW_SYNTAX.test(queryText)
  )
}

/** why: the same printing reaches the catalog as a Scryfall id or, from local set search, as its set and number. */
function printingMatchesCatalogCard(
  card: SearchCard,
  entry: Pick<StoredCollectionEntry, "name" | "printingId" | "setCode" | "collectorNumber">,
): boolean {
  if ("scryfallId" in card && card.scryfallId && card.scryfallId === entry.printingId) return true
  if ("printingId" in card && card.printingId && card.printingId === entry.printingId) return true
  const setCode = "setCode" in card ? card.setCode : undefined
  const collectorNumber = "collectorNumber" in card ? card.collectorNumber : undefined
  if (!setCode || !collectorNumber || !entry.setCode || !entry.collectorNumber) return false
  return (
    card.name.toLowerCase() === entry.name.toLowerCase() &&
    setCode.toLowerCase() === entry.setCode.toLowerCase() &&
    collectorNumber.toLowerCase() === entry.collectorNumber.toLowerCase()
  )
}

/** why: a `cards` filter lists what the card file holds, and its fallback until the file loads. */
function filterOptions(
  magicCards: MagicCards | undefined,
  filters: readonly CardFilterDefinition[],
  id: string,
  formats: readonly string[] = [],
): readonly string[] {
  if (magicCards) {
    const known = formats.filter((format) => magicCards.knownFormats.has(format))
    return cardOptions(SCRYFALL_SOURCE, magicCards.cards, id, known)
  }
  const filter = filters.find((candidate) => candidate.id === id)
  return (filter && "fallback" in filter && filter.fallback) || NO_OPTIONS
}
const NO_PICKS: CardFilterState = {}
const NO_COLORS: readonly string[] = []

export function scryfallQuery({
  text,
  commander,
  commanderFormat = "commander",
  colors,
  colorMatch,
  filters,
  priceOrder,
}: {
  text: string
  commander: boolean
  commanderFormat?: string
  colors: readonly string[]
  colorMatch: ColorMatch
  filters: CardFilterState
  priceOrder?: PriceOrder
}) {
  const identity = identityTerm(colors, colorMatch)
  const pauperCommander = commander && commanderFormat === "paupercommander"
  const terms = [
    ...new Set([
      pauperCommander ? "is:paupercommander" : commander ? "is:commander" : "",
      // why: PDH commanders are uncommon, so the rarity default holds unless the player picked one.
      pauperCommander && !filters.rarity?.length ? "r:uncommon" : "",
      commander && !pauperCommander ? "f:commander" : "",
      commander && !pauperCommander && identity && !colors.includes("C")
        ? `(${identity} or o:"choose a color")`
        : identity,
      ...filterTerms(SCRYFALL_SOURCE, MAGIC_CARD_FILTERS, filters),
      priceOrder ? `order:usd direction:${priceOrder}` : "",
    ]),
  ].filter(Boolean)
  if (!terms.length) return text
  const words = commander ? text.slice(0, 80).replace(/[()"]/g, " ").trim() : text
  return [words.length >= 2 ? `(${words})` : "", ...terms].filter(Boolean).join(" ")
}

function printingCard(game: CollectionGame, printing: CatalogPrinting): PrintingCard {
  const identityNamespace = systemDefinition(game)?.integration.identityNamespace ?? `${game}-card`
  const local = game === "onepiece" ? catalogDb.getLocalCard(game, printing.cardId) : undefined
  return {
    game,
    identityNamespace,
    cardId: printing.cardId,
    providerCardId: printing.cardId,
    printingId: printing.printingId,
    name: printing.name,
    setCode: printing.setCode,
    collectorNumber: printing.collectorNumber,
    ...(local?.category ? { category: local.category } : {}),
    rarity: printing.rarity,
    imageUrl: printing.imageUrl,
    smallImageUrl: printing.smallImageUrl,
    facets: [],
    faces: [
      {
        index: 0,
        name: printing.name,
        ...(printing.imageUrl ? { imageUrl: printing.imageUrl } : {}),
        ...(printing.smallImageUrl ? { smallImageUrl: printing.smallImageUrl } : {}),
      },
    ],
  }
}

type AddCard = (card: GuestDeckPayload["cards"][number]) => string | undefined

type CardSearchProps = {
  game: string
  format: string
  onAdd?: AddCard
  onRecoverCard?: AddCard
  onRemove?: (card: GuestDeckPayload["cards"][number]) => void
  onReplace?: (
    previous: GuestDeckPayload["cards"][number],
    next: GuestDeckPayload["cards"][number],
  ) => string | undefined
  onClose: () => void
  /**
   * The account's fully-cached cards to search while offline. Offline adds draw from
   * this index only — never the catalog and never a name-only candidate.
   */
  offlineCandidates?: KnownCardEntry[]
  initialSection?: string
  initialQuery?: string
  commanderCards?: DeckCard[]
  deckCards?: DeckCard[]
  presentation?: "modal" | "screen"
  onGameChange?: (game: CollectionGame) => void
  back?: BackAction
  headerUtility?: ReactNode
  collection?: CardSearchCollection
  deckKey?: string
  deckVersionKey?: string
}

const GAME_OPTIONS = VISIBLE_SYSTEM_IDS.map((id) => ({ id, label: playSystemShortLabel(id) }))

// why: DeckView and ImportBuild type their search props from this component and always add cards.
export function CardSearchScreen(props: CardSearchProps & { onAdd: AddCard }) {
  return <CardSearch {...props} />
}

function withoutCardImages(card: CatalogCard): CatalogCard {
  const { imageUrl: _imageUrl, smallImageUrl: _smallImageUrl, ...rest } = card
  return {
    ...rest,
    faces: card.faces.map((face) => {
      const { imageUrl: _faceImage, smallImageUrl: _faceSmallImage, ...faceRest } = face
      return faceRest
    }),
  }
}

export function CardSearch({
  game,
  format,
  onAdd,
  onRecoverCard,
  onRemove,
  onReplace,
  onClose,
  offlineCandidates,
  initialSection,
  initialQuery = "",
  commanderCards,
  deckCards,
  presentation = "modal",
  onGameChange,
  back,
  headerUtility,
  collection,
  deckKey,
  deckVersionKey,
}: CardSearchProps) {
  const convex = useConvex()
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const online = useConvexOnline()
  const lastingOffline = useLastingOffline(online)
  const { themed, theme } = useAppTheme()
  const sections = localizedDeckSections(game, format)
  const [section, setSection] = useState(
    initialSection ?? sections.find((item) => item.id === "main")?.id ?? sections[0]?.id ?? "main",
  )
  const choosingCommander = section === "commander" && picksCommander(game, format)
  const lookup = !onAdd
  const directAdd = onRecoverCard ?? onAdd
  const side = deckCards ? sideboardSection({ game, format }) : undefined
  const picksSection =
    !deckCards ||
    sections.some(
      (item) =>
        item.id !== "main" &&
        item.id !== side?.id &&
        !(item.id === "commander" && picksCommander(game, format)),
    )
  const source = collection?.hideGameFilters
    ? undefined
    : cardSource(systemDefinition(game)?.integration.capabilities.cardCatalog.provider)
  const filtersCards = source !== undefined
  const showsColors = source === SCRYFALL_SOURCE
  const imageCredit = systemDefinition(game)?.integration.rights.imageCredit
  const [candidate, setCandidate] = useState<PreviewCard>()
  const candidateSheet = useSheetPresence(candidate)
  const tilePickRef = useRef<{ card: SearchCard; index: number }>(undefined)
  const [showsImages, setShowsImages] = useMMKVBoolean("cardSearch.grid", storage)
  const shownCandidate = candidateSheet.shown
  const [candidateError, setCandidateError] = useState<string>()
  const candidateDetails = useCardDetails(
    shownCandidate
      ? {
          ...shownCandidate,
          detailKey: cardDetailsKey(shownCandidate, game),
          game,
          catalogCardId:
            shownCandidate.cardId ?? shownCandidate.printingId ?? shownCandidate.providerCardId,
        }
      : undefined,
    choosingCommander,
  )
  const [scanning, setScanning] = useState(false)
  const scanCapabilities = systemCommerceCapabilities(game)
  // why: a deck-only scan system has no printings pack, so a scan adds the card by its name alone and never touches a collection.
  const scansByName = !scanCapabilities.scanning && Boolean(scanCapabilities.deckNameScanning)
  const scannedEntries = useRef(new Map<string, ListEntry>())
  const scannedEntriesById = useRef(new Map<number, ListEntry>())
  const removedScannedEntries = useRef(new Map<number, ListEntry>())
  // why: the deck is a place only once it is built; the extras choice lasts for one scan session.
  const [scanDeck, setScanDeck] = useState<{ place: string; extra: string | undefined }>()
  const deckScans = useRef(new Map<number, DeckScan>())
  const unresolvedLostCards = useRef<ListEntry[]>([])
  const removedDeckScans = useRef(
    new Map<
      number,
      {
        copy: RemovedScannedCopy
        slot: DeckScanSlot
        card: SearchCard
        entry?: ListEntry
        replacedCard?: ListEntry
        replacedCardRemoved?: true
        lostCards?: ListEntry[]
      }
    >(),
  )
  const magicCards = useMagicCards(game)
  const { width: windowWidth } = useWindowDimensions()
  const gridContentWidth = Math.min(windowWidth, 720) - theme.spacing.md * 2
  const gridTileWidth = Math.max(80, Math.floor((gridContentWidth - theme.spacing.sm) / 2))
  const showCardMeta = prereleaseBuild() && !collection
  const collectionRevision = useCollectionRevision(showCardMeta)
  const catalogSync = useCatalogSync(
    game,
    showCardMeta || (choosingCommander && format === "paupercommander"),
  )
  const reserveCardMetaSpace = showCardMeta && catalogSync.syncing
  const [results, setResults] = useState<SearchCard[]>()
  const [nameResults, setNameResults] = useState<SearchCard[]>()
  const [textExcerpts, setTextExcerpts] = useState<ReadonlyMap<string, string>>()
  const [resultsQuery, setResultsQuery] = useState<string>()
  const [resultsRemoteQuery, setResultsRemoteQuery] = useState<string>()
  const [offlineResults, setOfflineResults] = useState<KnownCardEntry[]>()
  const [busy, setBusy] = useState(false)
  // why: only a locally answered set query carries the printing catalog's staleness, so its hint shows there and never over a fresh Scryfall answer.
  const [answeredBySets, setAnsweredBySets] = useState(false)
  const [answeredOffline, setAnsweredOffline] = useState(false)
  const [message, setMessage] = useState<string>()
  const [searchError, setSearchError] = useState<{ message: string; retryAfterMs?: number }>()
  const [searchAttempt, setSearchAttempt] = useState(0)

  const offline = !online
  const [cachedRules, setCachedRules] = useState(() => loadCardDetails())
  const [startingFilters] = useState<{ colors: string[]; colorMatch: ColorMatch }>(() => {
    const identities = (commanderCards ?? [])
      .filter((card) => cardSection(card) === "commander")
      .map((card) => {
        const details = cachedRules[cardDetailsKey(card, game)]
        return details?.colorIdentity !== undefined &&
          details.commanderEligibility === "color-choice"
          ? details.colorIdentity + (card.commanderColor ?? "")
          : details?.colorIdentity
      })
    if (
      !filtersCards ||
      choosingCommander ||
      !identities.length ||
      identities.some((identity) => identity === undefined)
    )
      return { colors: [], colorMatch: "exact" }
    const colors = COMMANDER_COLORS.filter((color) => identities.join("").includes(color))
    return { colors: colors.length ? colors : ["C"], colorMatch: "within" }
  })
  const cardFilters = (filtersCards && systemDefinition(game)?.cardFilters) || NO_CARD_FILTERS
  // why: a deck's search starts on cards its format allows; looking up rules searches every card, and Scryfall's `f:paupercommander` matches commons for the 99 rather than uncommon commanders.
  const [startingPicked] = useState<CardFilterState>(() => ({
    format:
      !lookup &&
      !(choosingCommander && format === "paupercommander") &&
      cardFilters.some(
        (filter) =>
          filter.id === "format" &&
          Array.isArray(filter.options) &&
          filter.options.includes(format),
      )
        ? [format]
        : [],
  }))
  const [colorMatchPick, setColorMatchPick] = useState(startingFilters.colorMatch)
  const [startingQuery] = useState(() =>
    source
      ? formatCardQuery(
          source,
          { rest: "", filters: startingPicked, colors: startingFilters.colors },
          startingFilters.colorMatch,
          cardFilters,
        )
      : "",
  )
  const [savedQuery, setQuery] = useState(() =>
    source && initialQuery
      ? formatCardQuery(
          source,
          { rest: initialQuery, filters: startingPicked, colors: startingFilters.colors },
          startingFilters.colorMatch,
          cardFilters,
        )
      : startingQuery || initialQuery,
  )
  const query = collection?.hideSearch ? startingQuery : savedQuery
  const parsed = useMemo<CardQuery>(
    () =>
      source
        ? parseCardQuery(source, query, cardFilters, (id) =>
            filterOptions(magicCards, cardFilters, id),
          )
        : { rest: query, filters: NO_PICKS, colors: NO_COLORS },
    [query, source, cardFilters, magicCards],
  )
  const picked = parsed.filters
  // why: a price filter already sends the search to Scryfall, so it can order by price for free; other searches stay on the device, by name.
  const priceOrder = picked.price?.length ? collection?.priceOrder : undefined
  const colorFilters = parsed.colors
  const colorMatch = parsed.colorMatch ?? colorMatchPick
  const text = parsed.rest.trim()
  const { text: localText, setCode } = splitSetTerm(text)
  const { setIndex, setComplete } = useMemo(() => {
    void catalogSync.version
    if (!setCode || !magicCards) return { setIndex: undefined, setComplete: false }
    const index = catalogSetIndex(game, setCode)
    if (!index) return { setIndex: undefined, setComplete: false }
    // why: cards.json syncs weekly and drops Un-set, playtest, and meld-result cards, so online searches for sets missing more than a few meld results fall back to Scryfall.
    let missing = 0
    for (const name of index.keys()) {
      if (!magicCards.byName.has(name) && ++missing > 3)
        return { setIndex: index, setComplete: false }
    }
    return { setIndex: index, setComplete: true }
  }, [game, setCode, magicCards, catalogSync.version])
  // why: suggestions follow the bar's unfinished last word, not its focus, since clicking one on web blurs the bar first.
  const suggestions = source
    ? querySuggestions(source, query, cardFilters, (id) =>
        filterOptions(magicCards, cardFilters, id, picked.format),
      )
    : []
  const nameIndex = useCardNameIndex(game, deviceId, scanning || (text.length > 0 && !scansByName))
  /** why: the sheet edits the search bar's text, which holds every filter. */
  function changeQuery(change: Partial<CardQuery>, match = colorMatch) {
    if (!source) return
    setColorMatchPick(match)
    setQuery(formatCardQuery(source, { ...parsed, ...change }, match, cardFilters))
  }
  const pickedFilters = pickedCount(cardFilters, picked)
  const changedFilters = cardFilters.some(({ id }) => {
    const options = picked[id] ?? []
    const starting = startingPicked[id] ?? []
    return options.length !== starting.length || options.some((o) => !starting.includes(o))
  })
  const needsKeywords = (picked.keyword?.length ?? 0) > 0
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filterActionsHeight, setFilterActionsHeight] = useState(0)
  // why: the sheet's groups skip renders their picks didn't change, so their handlers keep one identity.
  const stable = useStableCallbacks()
  // why: iOS keeps a multiline field's height when its text changes from outside, so the bar is rebuilt after the sheet edits it or it is cleared.
  const [bar, setBar] = useState({ build: 0, focused: !choosingCommander && !back })
  const [lastReset, setLastReset] = useState(collection?.searchReset)
  if (collection?.searchReset !== lastReset) {
    setLastReset(collection?.searchReset)
    if (savedQuery !== startingQuery) {
      setQuery(startingQuery)
      if (Platform.OS !== "web") setBar(({ build }) => ({ build: build + 1, focused: false }))
    }
    setColorMatchPick(startingFilters.colorMatch)
    setResults(undefined)
    setNameResults(undefined)
    setTextExcerpts(undefined)
    setResultsQuery(undefined)
    setOfflineResults(undefined)
    setAnsweredBySets(false)
    setAnsweredOffline(false)
    setBusy(false)
    setMessage(undefined)
    setSearchError(undefined)
    setFiltersOpen(false)
    setCandidate(undefined)
    setCandidateError(undefined)
  }
  function closeFilters() {
    setFiltersOpen(false)
    setBar(({ build }) => ({ build: build + 1, focused: false }))
  }
  const pickedColors =
    colorFilters.length > 0 &&
    (colorFilters.length !== startingFilters.colors.length ||
      colorFilters.some((color) => !startingFilters.colors.includes(color)))
  // why: a word still being finished, such as `kw:fl`, isn't a search yet, and Scryfall rejects it.
  const finishing =
    suggestions.length > 0 &&
    !suggestions.some((suggestion) => query.toLowerCase().endsWith(suggestion.term))
  const filterSections = querySections(cardFilters)
  const spans = source
    ? querySpans(
        source,
        query,
        cardFilters,
        (id) => filterOptions(magicCards, cardFilters, id),
        finishing,
      )
    : [{ text: query }]
  /** why: `syntax` is a term the sheet has no section for, which still reads apart from the name. */
  function sectionColor(section: string | undefined) {
    if (section === "syntax") return theme.colors.brandText
    const index = section === undefined ? -1 : filterSections.indexOf(section)
    return index < 0
      ? undefined
      : theme.colors.searchSections[index % theme.colors.searchSections.length]
  }
  const colorSection = showsColors ? (
    <View key="colors" style={$filterSection}>
      <FilterGroup
        heading={translate("decks:cardSearch.colorIdentity")}
        headingColor={sectionColor("colors")}
      >
        {SEARCH_COLORS.map((color) => (
          <FilterPill
            key={color}
            testID={`card-color-${color}`}
            label={colorLabel(color)}
            selected={colorFilters.includes(color)}
            color={colorFilters.includes(color) ? sectionColor("colors") : undefined}
            onPress={() => changeQuery({ colors: toggleColor(colorFilters, color) })}
          />
        ))}
      </FilterGroup>
      <SegmentedControl
        testID="card-color-match"
        accessibilityLabel={translate("decks:cardSearch.colorMatch")}
        segments={COLOR_MATCHES.map(({ id, tx }) => ({ id, label: translate(tx) }))}
        selectedId={colorMatch}
        onSelect={(id) => {
          const match = COLOR_MATCHES.find((option) => option.id === id)
          if (match) changeQuery({}, match.id)
        }}
      />
    </View>
  ) : null
  const activeFilterCount =
    (filtersCards ? pickedFilters + colorFilters.length : 0) + (collection?.extraFilterCount ?? 0)
  const filterSectionGroups = filterGroups(cardFilters)
  const searchRequested =
    !collection?.ownedOnlySearch &&
    !finishing &&
    (text.length >= 2 || (filtersCards && (pickedColors || (changedFilters && pickedFilters > 0))))
  const [checkingDeck, setCheckingDeck] = useState(false)
  const [rulesAttempt, setRulesAttempt] = useState(0)
  const [rulesError, setRulesError] = useState<string>()
  const [rulesRetryAfterMs, setRulesRetryAfterMs] = useState<number>()

  const pauperCommander = format === "paupercommander"
  // why: Choose a Background commanders unlock Background pairing in both Commander and Pauper Commander (uncommon only in PDH).
  const backgroundPairing = (commanderCards ?? []).some(
    (card) =>
      cardSection(card) === "commander" &&
      choosesBackground(cachedRules[cardDetailsKey(card, game)]),
  )

  function hasUncommonCandidatePrinting(
    card?: {
      name: string
      oracleId?: string
      cardId?: string
    },
    details?: FocusedCardDetails,
  ) {
    return Boolean(
      pauperCommander && card && cardHasUncommonPrinting(game, card, details, magicCards),
    )
  }

  function eligible(
    details?: FocusedCardDetails,
    card?: { name: string; oracleId?: string; cardId?: string },
  ) {
    return isEligibleCommander(details, format, {
      allowBackground: backgroundPairing,
      hasUncommonPrinting: hasUncommonCandidatePrinting(card, details),
    })
  }

  /** why: cached and fetched details lack mana value, toughness and legality, so the card file answers for them when it has the card. */
  function matchesFilters(
    name: string,
    details?: FocusedCardDetails,
    applyPdhRarityDefault = true,
  ) {
    const known = magicCards?.byName.get(name)
    const knowsFormats =
      known?.legalFormats !== undefined &&
      (picked.format ?? []).every((id) => magicCards?.knownFormats.has(id))
    // why: a card whose legality the device doesn't know stays in; Scryfall checked it, or the card file predates that format.
    const checked = knowsFormats ? picked : { ...picked, format: [] }
    // why: the file holds one printing's rarity; the card in hand may be another printing, whose rarity decides PDH eligibility.
    const card = known ? { ...known, rarity: details?.rarity ?? known.rarity } : (details ?? {})
    const activeFilters = applyPdhRarityDefault ? pdhCommanderFilters(checked) : checked
    if (!matchesCardFilters(SCRYFALL_SOURCE, card, cardFilters, activeFilters)) return false
    return matchesPickedColors(details)
  }

  /** why: PDH commanders are any uncommon creature, so a card's common reprint must not shadow its uncommon printing, which Scryfall's query returns and a name match would hide. */
  function pdhCommanderFilters<T extends { rarity?: readonly string[] }>(filters: T) {
    return choosingCommander && pauperCommander && !filters.rarity?.length
      ? { ...filters, rarity: ["uncommon"] as string[] }
      : filters
  }

  function matchesPickedColors(details?: FocusedCardDetails) {
    const canChooseColor = choosingCommander && details?.commanderEligibility === "color-choice"
    return matchesColors(details?.colorIdentity, colorFilters, colorMatch, canChooseColor)
  }

  function preview(card: PreviewCard) {
    setCandidateError(undefined)
    setCandidate(card)
  }

  function inDeck(card: { name: string; oracleId?: string }) {
    return commanderCards?.some((entry) =>
      entry.oracleId && card.oracleId ? entry.oracleId === card.oracleId : entry.name === card.name,
    )
  }

  useEffect(() => {
    const cardsToCheck = commanderCards ?? []
    const client = convex
    if (!choosingCommander || !cardsToCheck?.length || offline || !client || rulesRetryAfterMs)
      return
    let active = true
    async function checkDeck() {
      setCheckingDeck(true)
      setRulesError(undefined)
      const cached = loadCardDetails()
      function hasCurrentRules(details?: FocusedCardDetails) {
        return Boolean(
          details?.commanderEligibility &&
          details.commanderLegality &&
          (!pauperCommander || details.pauperCommanderLegality !== undefined) &&
          details.colorIdentity !== undefined &&
          (!pauperCommander || details.rarity !== undefined) &&
          Date.parse(details.commanderRulesUpdatedAt ?? "") >= Date.now() - 86_400_000 &&
          (!needsKeywords || details.keywords !== undefined),
        )
      }
      function mayLead(details?: FocusedCardDetails) {
        if (details?.typeLine === undefined) return true
        if (pauperCommander) {
          const front = details.typeLine.split(" // ")[0]
          return /\b(Creature|Vehicle|Spacecraft|Background)\b/.test(front)
        }
        return details.typeLine.includes("Legendary")
      }
      const missing = cardsToCheck.filter((card) => {
        const details = cached[cardDetailsKey(card, game)]
        return !hasCurrentRules(details) && mayLead(details)
      })
      try {
        const items = missing.flatMap((card) =>
          card.scryfallId ? [{ key: cardDetailsKey(card, game), scryfallId: card.scryfallId }] : [],
        )
        if (items.length) {
          const found = await client.query(api.cards.detailsBatch, { game, items })
          if (!active) return
          for (const entry of found) cached[entry.key] = entry.details
          saveCardDetails(cached)
          setCachedRules({ ...cached })
        }
        const stale = [
          ...new Map(
            missing.flatMap((card) => {
              const key = cardDetailsKey(card, game)
              if (hasCurrentRules(cached[key]) || !mayLead(cached[key])) return []
              const scryfallId =
                card.scryfallId ??
                [card.printingId, card.providerCardId].find(
                  (value) => value && /^[0-9a-f-]{36}$/i.test(value),
                )
              return scryfallId ? [[key, { key, scryfallId }] as const] : []
            }),
          ).values(),
        ]
        for (let index = 0; index < stale.length; index += COMMANDER_REFRESH_BATCH_SIZE) {
          const batch = stale.slice(index, index + COMMANDER_REFRESH_BATCH_SIZE)
          const scryfallIds = [...new Set(batch.map((entry) => entry.scryfallId))]
          const refreshed = await client.action(api.cards.byIds, { scryfallIds, deviceId })
          if (!active) return
          const byId = new Map(
            refreshed.map((entry) => [entry.scryfallId.toLowerCase(), entry.details]),
          )
          const updates: Record<string, FocusedCardDetails> = {}
          for (const entry of batch) {
            const details = byId.get(entry.scryfallId.toLowerCase())
            if (!details) continue
            cached[entry.key] = details
            updates[entry.key] = details
          }
          if (Object.keys(updates).length > 0) {
            saveCardDetails(updates)
            setCachedRules({ ...cached })
          }
        }
      } catch (cause) {
        if (active) {
          setRulesError(convexErrorMessage(cause, translate("decks:cardSearch.checkFailed")))
          setRulesRetryAfterMs(convexRetryAfterMs(cause))
        }
      } finally {
        if (active) setCheckingDeck(false)
      }
    }
    void checkDeck()
    return () => {
      active = false
    }
  }, [
    convex,
    game,
    pauperCommander,
    commanderCards,
    choosingCommander,
    offline,
    rulesAttempt,
    needsKeywords,
    rulesRetryAfterMs,
    deviceId,
  ])

  const remoteQuery = scryfallQuery({
    text,
    commander: choosingCommander,
    commanderFormat: format,
    colors: colorFilters,
    colorMatch,
    filters: picked,
    priceOrder,
  })

  const capabilityReleased = useCapabilityReleases()
  const catalogReleased = capabilityReleased(game, "cardCatalog")
  const imagesReleased = capabilityReleased(game, "images")
  const localCatalog = useLocalCatalogSearch(game, searchRequested ? text : "", 25)

  useEffect(() => {
    const answeredByLocalCatalog = Boolean(
      searchRequested &&
      catalogReleased &&
      localCatalog.ready &&
      (offline || localCatalog.cards.length > 0 || text.length < 2),
    )
    // why: looking up rules never adds a card, so offline it can search the card file, which lacks the full details an add needs.
    const local =
      !answeredByLocalCatalog &&
      searchRequested &&
      (!offline || lookup) &&
      (!setCode || (setIndex && (offline || setComplete)))
        ? localMagicSearch(magicCards, nameIndex, {
            text: localText,
            commander: choosingCommander,
            commanderFormat: format,
            colors: colorFilters,
            colorMatch,
            filters: picked,
            names: setIndex,
          })
        : undefined
    const answered =
      local &&
      (offline ||
        local.named.length ||
        local.found.length ||
        local.text.length ||
        remoteQuery.length < 2)
        ? local
        : undefined
    if (searchError?.retryAfterMs && !offline && !answered && !answeredByLocalCatalog) return
    let active = true
    setSearchError(undefined)
    setMessage(undefined)
    setAnsweredBySets(false)
    setAnsweredOffline(false)
    setBusy(searchRequested && !offline && !answeredByLocalCatalog)
    if (!searchRequested || offline) {
      setResults(undefined)
      setResultsRemoteQuery(undefined)
      setNameResults(undefined)
      setOfflineResults(undefined)
    }
    if (!searchRequested) return
    if (game === "gundam") {
      const names = nameIndex ? searchCardNames(nameIndex, text, 25) : []
      const cards = new Map<string, PrintingCard>()
      for (const name of names) {
        for (const printing of catalogDb.findPrintingsByName(game, normalizePrintingName(name))) {
          if (!cards.has(printing.cardId)) cards.set(printing.cardId, printingCard(game, printing))
        }
      }
      setResultsQuery(text)
      setResultsRemoteQuery(remoteQuery)
      setNameResults(undefined)
      setResults([...cards.values()])
      setBusy(false)
      return
    }
    if (answeredByLocalCatalog) {
      const localCards = imagesReleased
        ? localCatalog.cards
        : localCatalog.cards.map(withoutCardImages)
      const localPrintings = new Set(
        localCards.map((card) => card.printingId ?? card.providerCardId ?? card.cardId),
      )
      const wanted = text.toLowerCase()
      const extraCached =
        offline && offlineCandidates?.length
          ? offlineCandidates.filter((entry) => {
              const printing =
                entry.card.printingId ?? entry.card.providerCardId ?? entry.card.cardId
              return (
                entry.card.name.toLowerCase().includes(wanted) &&
                (!printing || !localPrintings.has(printing))
              )
            })
          : []
      setOfflineResults(extraCached.length ? extraCached : undefined)
      setTextExcerpts(undefined)
      setNameResults([])
      setResultsQuery(text)
      setResultsRemoteQuery(remoteQuery)
      setResults(localCards)
      setBusy(false)
      setAnsweredOffline(Boolean(offline))
      return
    }
    if (offline && !answered) {
      const wanted = (
        choosingCommander ? text.slice(0, 80).replace(/[()"]/g, " ").trim() : text
      ).toLowerCase()
      const cached = loadCardDetails()
      setCachedRules(cached)
      setOfflineResults(
        (offlineCandidates ?? []).filter((entry) => {
          const rules = cached[cardDetailsKey(entry.card, game)]
          return (
            entry.card.name.toLowerCase().includes(wanted) &&
            (!choosingCommander ||
              isEligibleCommander(rules, format, {
                allowBackground: backgroundPairing,
                hasUncommonPrinting:
                  pauperCommander && cardHasUncommonPrinting(game, entry.card, rules, magicCards),
              }))
          )
        }),
      )
      return
    }
    setOfflineResults(undefined)
    const cachedDetails = answered?.text.length ? loadCardDetails() : undefined
    setTextExcerpts(
      answered &&
        new Map(
          answered.text.map(({ card, phrase, excerpt }) => {
            const oracle =
              cachedDetails?.[cardDetailsKey({ ...card, quantity: 1 }, game)]?.oracleText
            return [card.name, (oracle && oracleExcerpt(oracle, phrase)) || excerpt] as const
          }),
        ),
    )
    if (answered) {
      const withSetPrinting = (cards: readonly SearchCard[]): SearchCard[] =>
        setIndex
          ? cards.map((card) => {
              const printing = setIndex.get(card.name)
              if (!printing || !("scryfallId" in card)) return card
              return {
                ...card,
                ...(printing.printingId === card.scryfallId ? {} : { faceDetails: undefined }),
                scryfallId: printing.printingId,
                setName: printing.setName,
                setCode: printing.setCode,
                collectorNumber: printing.collectorNumber,
                rarity: printing.rarity,
                imageUrl: printing.imageUrl,
                smallImageUrl: printing.smallImageUrl,
              }
            })
          : [...cards]
      setNameResults(withSetPrinting(answered.named))
      setResultsQuery(text)
      setResultsRemoteQuery(remoteQuery)
      setResults(withSetPrinting([...answered.found, ...answered.text.map(({ card }) => card)]))
      setBusy(false)
      setAnsweredBySets(Boolean(setIndex))
      setAnsweredOffline(Boolean(offline))
      return
    }
    const timer = setTimeout(async () => {
      try {
        if (!convex) throw new Error("Card search unavailable")
        // why: a price search shows only Scryfall's results, so a name lookup would be thrown away.
        const names =
          nameIndex && !scansByName && !SCRYFALL_SYNTAX.test(text) && !picked.price?.length
            ? searchCardNames(
                nameIndex,
                choosingCommander ? text.slice(0, 80).replace(/[()"]/g, " ") : text,
                NAME_MATCHES,
              )
            : []
        const [found, named] = await Promise.all([
          convex.action(api.cards.search, {
            game,
            deviceId,
            query: remoteQuery,
          }),
          names.length
            ? convex.action(api.cards.byNames, { names, deviceId }).then(
                ({ cards }) => cards,
                () => [],
              )
            : [],
        ])
        if (!active) return
        const byName = new Map(named.map((card) => [card.name, card]))
        setNameResults(names.flatMap((name) => byName.get(name) ?? []))
        setResultsQuery(text)
        setResultsRemoteQuery(remoteQuery)
        // why: Scryfall's is:paupercommander checks every printing, so non-Background results are proven to have an uncommon printing even when the returned printing is a common reprint.
        const provesUncommonPrinting =
          choosingCommander &&
          pauperCommander &&
          /(?:^|\s)is:paupercommander(?:\s|$)/.test(remoteQuery)
        const taggedFound = provesUncommonPrinting
          ? found.map((card) =>
              "scryfallId" in card && !isBackground(card)
                ? { ...card, hasUncommonPrinting: "true" as const }
                : card,
            )
          : found
        setResults(taggedFound)
      } catch (cause) {
        if (!active) return
        setResults(undefined)
        setNameResults(undefined)
        setSearchError({
          message: convexErrorMessage(cause, translate("decks:cardSearch.searchFailed")),
          retryAfterMs: convexRetryAfterMs(cause),
        })
      } finally {
        if (active) setBusy(false)
      }
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [
    convex,
    game,
    format,
    pauperCommander,
    backgroundPairing,
    text,
    localText,
    setIndex,
    setComplete,
    setCode,
    remoteQuery,
    offline,
    offlineCandidates,
    choosingCommander,
    colorFilters,
    colorMatch,
    picked,
    searchRequested,
    searchAttempt,
    searchError?.retryAfterMs,
    deviceId,
    priceOrder,
    nameIndex,
    scansByName,
    magicCards,
    catalogReleased,
    imagesReleased,
    localCatalog.ready,
    localCatalog.cards,
    lookup,
  ])

  function landingSection(card: SectionCard, to: string) {
    return (to === "main" && cardTypeSection(game, card)) || to
  }

  function searchEntry(card: SearchCard, to = section) {
    return searchCardEntry(game, card, to)
  }

  function remember(card: SearchCard) {
    if (!("scryfallId" in card)) {
      const key = cardDetailsKey(searchEntry(card), game)
      const previous = readCardDetail(key)
      const keywords = card.facets
        ?.find((candidate) => candidate.key === "keywords")
        ?.value.split(", ")
        .join("\n")
      const details: FocusedCardDetails = {
        ...previous,
        ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
        ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
        ...(card.typeLabel ? { typeLine: card.typeLabel } : {}),
        ...(card.text ? { oracleText: card.text } : {}),
        ...(card.setCode ? { setName: card.setCode } : {}),
        ...(card.rarity ? { rarity: card.rarity } : {}),
        ...(card.collectorNumber ? { collectorNumber: card.collectorNumber } : {}),
        ...(keywords ? { keywords } : {}),
        ...(card.facets?.length ? { facets: JSON.stringify(card.facets) } : {}),
      }
      saveCardDetails({ [key]: details })
      setCachedRules((current) => ({ ...current, [key]: details }))
      return
    }
    const cached = readCardDetail(card.scryfallId)
    const cachedAt = cached ? Date.parse(cached.commanderRulesUpdatedAt ?? "") : Number.NaN
    const datasetVersionMs = magicCards?.versionMs
    const deviceFileNewer =
      datasetVersionMs !== undefined &&
      Number.isFinite(datasetVersionMs) &&
      (!Number.isFinite(cachedAt) || datasetVersionMs > cachedAt)
    const details =
      partialMagicDetails(card) && cached && !partialMagicDetails(cached)
        ? deviceFileNewer && staleCardDetails(game, cached, format, section, card.name)
          ? {
              ...cached,
              ...(card.commanderLegality !== undefined
                ? { commanderLegality: card.commanderLegality }
                : {}),
              ...(card.commanderEligibility !== undefined
                ? { commanderEligibility: card.commanderEligibility }
                : {}),
            }
          : cached
        : card
    if (details !== cached) saveCardDetails({ [card.scryfallId]: details })
    setCachedRules((current) => ({ ...current, [card.scryfallId]: details }))
  }

  /** why: a card from the device's Magic file has no rules text, so the deck's analysis and card view need its full details. */
  function completeDetails(scryfallId: string, minUpdatedAt?: number) {
    if (!convex) return
    completeCardDetails(scryfallId, () =>
      convex.action(api.cards.byId, {
        scryfallId,
        deviceId,
        ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
      }),
    ).then(
      (details) => setCachedRules((current) => ({ ...current, [scryfallId]: details })),
      () => {},
    )
  }

  function add(card: SearchCard, to = section) {
    const previous = "scryfallId" in card ? (readCardDetail(card.scryfallId) ?? card) : undefined
    const needsRefresh =
      previous !== undefined && staleCardDetails(game, previous, format, to, card.name)
    const minUpdatedAt =
      previous !== undefined
        ? datasetLegalityFreshSince(game, card.name, previous, format, to)
        : undefined
    remember(card)
    if (choosingCommander || !onAdd) {
      preview({
        ...searchEntry(card),
        setCode: card.setCode,
        collectorNumber: card.collectorNumber,
      })
      return undefined
    }
    const error = onAdd(searchEntry(card, to))
    if (!error && "scryfallId" in card && needsRefresh)
      completeDetails(card.scryfallId, minUpdatedAt)
    setMessage(error ?? translate("decks:cardSearch.added", { card: card.name }))
    return error
  }

  function applyPrintingOverride(
    card: SearchCard,
    override?: Pick<ScannedPrintingOverride, "printingId" | "imageUrl" | "smallImageUrl">,
  ): SearchCard {
    if (!override?.printingId) return card
    const printing = catalogDb.getPrinting(game, override.printingId)
    if ("scryfallId" in card) {
      return {
        ...card,
        scryfallId: override.printingId,
        imageUrl: printing?.imageUrl ?? override.imageUrl ?? card.imageUrl,
        smallImageUrl:
          printing?.smallImageUrl ??
          override.smallImageUrl ??
          override.imageUrl ??
          card.smallImageUrl,
      }
    }
    const category =
      game === "onepiece" && printing?.cardId
        ? catalogDb.getLocalCard(game, printing.cardId)?.category
        : card.category
    return {
      ...card,
      cardId: printing?.cardId ?? card.cardId,
      printingId: override.printingId,
      providerCardId: printing?.cardId ?? card.providerCardId,
      setCode: printing?.setCode ?? card.setCode,
      collectorNumber: printing?.collectorNumber ?? card.collectorNumber,
      category,
      imageUrl: printing?.imageUrl ?? override.imageUrl ?? card.imageUrl,
      smallImageUrl:
        printing?.smallImageUrl ??
        override.smallImageUrl ??
        override.imageUrl ??
        card.smallImageUrl,
    }
  }

  function copiesInPlace(place: string, name: string, cardId?: string) {
    return listCollectionEntries({ game, binderId: place })
      .filter((entry) => matchesScan(entry, name, cardId))
      .reduce((total, entry) => total + entry.quantity, 0)
  }

  /** why: a scan into a built deck fills an open slot without touching the list; only an extra sent to a section adds to it. */
  function addScanned(
    name: string,
    card: SearchCard,
    override: ScannedPrintingOverride | undefined,
  ): ScannedCardAdd {
    const chosen = applyPrintingOverride(card, override)
    const imageUrl = chosen.smallImageUrl ?? chosen.imageUrl
    const scanId = override?.scanId
    const cardId = game === "onepiece" && "cardId" in chosen ? chosen.cardId : undefined
    const slot =
      scanDeck && scanId !== undefined
        ? deckScanSlot({
            cards: deckCards ?? [],
            sections: sections.map((item) => item.id),
            name,
            cardId,
            inPlace: copiesInPlace(scanDeck.place, name, cardId),
            extra: scanDeck.extra,
          })
        : undefined
    const to = slot ? (slot.kind === "extra" ? slot.section : undefined) : section
    if (to !== undefined) {
      const error = add(chosen, to)
      // why: a deck refuses uncached cards while offline; a retry adds them once it reconnects.
      if (error) return { error, retryable: offline }
    }
    const entry = to === undefined ? undefined : searchEntry(chosen, to)
    if (scanDeck && slot && scanId !== undefined && override) {
      const copyId = addScannedCopy(game, { ...override, name, imageUrl }, scanDeck.place)
      deckScans.current.set(scanId, { copyId, slot, card: chosen, entry })
      return { imageUrl, slot }
    }
    if (entry) {
      scannedEntries.current.set(name, entry)
      if (scanId !== undefined) scannedEntriesById.current.set(scanId, entry)
    }
    return { imageUrl }
  }

  function restoreLostCards(cards: readonly ListEntry[] | undefined) {
    if (!cards?.length)
      return {
        restored: [] as ListEntry[],
        remaining: [] as ListEntry[],
        error: undefined as string | undefined,
      }
    if (!directAdd) {
      return {
        restored: [] as ListEntry[],
        remaining: [...cards],
        error: translate("decks:cardScan.addFailed"),
      }
    }
    const restored: ListEntry[] = []
    const remaining: ListEntry[] = []
    let firstError: string | undefined
    for (const card of cards) {
      const err = directAdd(card)
      if (err) {
        remaining.push(card)
        if (!firstError) firstError = err
      } else {
        restored.push(card)
      }
    }
    return { restored, remaining, error: firstError }
  }

  function removeRestoredFromPendingLostCards(restored: readonly ListEntry[]) {
    if (restored.length === 0) return
    const pending = readPendingLostCards()
    if (!pending.ok || pending.cards.length === 0) return
    const nextPending = [...pending.cards]
    let removedAny = false
    for (const entry of restored) {
      const target = JSON.stringify(entry)
      const index = nextPending.findIndex((candidate) => JSON.stringify(candidate) === target)
      if (index !== -1) {
        nextPending.splice(index, 1)
        removedAny = true
      }
    }
    if (removedAny) persistUnresolvedLostCards(nextPending)
  }

  function restoreScanLostCards(scan: DeckScan) {
    const memory = restoreLostCards(scan.lostCards)
    const persisted = restoreLostCards(scan.persistedLostCards)
    if (persisted.restored.length > 0) {
      removeRestoredFromPendingLostCards(persisted.restored)
    }
    const error =
      memory.error && persisted.error
        ? joinParts([memory.error, persisted.error])
        : (memory.error ?? persisted.error)
    return {
      remainingLost: memory.remaining.length ? memory.remaining : undefined,
      remainingPersisted: persisted.remaining.length ? persisted.remaining : undefined,
      error,
    }
  }

  function swapDeckEntry(
    previous: ListEntry,
    next: ListEntry,
  ): { error: string; lostPrevious?: true } | undefined {
    if (onReplace) {
      const error = onReplace(previous, next)
      return error ? { error } : undefined
    }
    if (!directAdd || !onRemove) return { error: translate("decks:cardScan.addFailed") }
    onRemove(previous)
    const error = directAdd(next)
    if (error) {
      const restoreError = directAdd(previous)
      if (restoreError) {
        return {
          error: joinParts([error, `${previous.name}: ${restoreError}`]),
          lostPrevious: true,
        }
      }
      return { error }
    }
    return undefined
  }

  function moveExtra(scanId: number, next: string | undefined) {
    const scan = deckScans.current.get(scanId)
    if (!scan || scan.slot.kind !== "extra" || !directAdd) return undefined
    const replacedSlot = scan.slot.replaced
    const withoutEntrySlot = (): DeckScanSlot => ({
      kind: "extra",
      section: undefined,
      ...(replacedSlot ? { replaced: replacedSlot } : {}),
    })
    if (next === undefined) {
      if (scan.replacedCard && scan.entry) {
        const swap = swapDeckEntry(scan.entry, scan.replacedCard)
        if (swap) {
          if (swap.lostPrevious) {
            const nextSlot = withoutEntrySlot()
            deckScans.current.set(scanId, {
              ...scan,
              slot: nextSlot,
              entry: undefined,
              replacedCardLost: true,
            })
            return { error: swap.error, slot: nextSlot }
          }
          return { error: swap.error }
        }
      } else if (scan.replacedCard) {
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) return { error: restoreError }
      } else if (scan.entry) {
        onRemove?.(scan.entry)
      }
      if (scan.lostCards?.length || scan.persistedLostCards?.length) {
        const lost = restoreScanLostCards(scan)
        if (lost.error) {
          const nextSlot: DeckScanSlot = { kind: "extra", section: undefined }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            replacedCard: undefined,
            replacedCardLost: undefined,
            lostCards: lost.remainingLost,
            persistedLostCards: lost.remainingPersisted,
          })
          return { error: lost.error, slot: nextSlot }
        }
      }
      const slot: DeckScanSlot = { kind: "extra", section: undefined }
      deckScans.current.set(scanId, {
        ...scan,
        slot,
        entry: undefined,
        replacedCard: undefined,
        replacedCardLost: undefined,
        lostCards: undefined,
        persistedLostCards: undefined,
      })
      return slot
    }
    const entry =
      scan.entry && scan.entry.section === next ? scan.entry : searchEntry(scan.card, next)
    if (entry === scan.entry) {
      if (scan.replacedCard) {
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) return { error: restoreError }
      }
    } else if (scan.entry) {
      const swap = swapDeckEntry(scan.entry, entry)
      if (swap) {
        if (swap.lostPrevious) {
          const nextSlot = withoutEntrySlot()
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            ...(scan.replacedCard ? { replacedCardLost: true as const } : {}),
          })
          return { error: swap.error, slot: nextSlot }
        }
        return { error: swap.error }
      }
      if (scan.replacedCard) {
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) {
          const rollback = swapDeckEntry(entry, scan.entry)
          if (rollback?.lostPrevious) {
            const nextSlot = withoutEntrySlot()
            deckScans.current.set(scanId, {
              ...scan,
              slot: nextSlot,
              entry: undefined,
              replacedCardLost: true,
            })
            return { error: joinParts([restoreError, rollback.error]), slot: nextSlot }
          }
          if (rollback) {
            const nextSlot: DeckScanSlot = {
              kind: "extra",
              section: next,
              ...(scan.slot.replaced ? { replaced: scan.slot.replaced } : {}),
            }
            deckScans.current.set(scanId, {
              ...scan,
              slot: nextSlot,
              entry,
            })
            return { error: joinParts([restoreError, rollback.error]), slot: nextSlot }
          }
          return { error: restoreError }
        }
      }
    } else {
      if (scan.replacedCard) {
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) return { error: restoreError }
      }
      const error = directAdd(entry)
      if (error) {
        if (scan.replacedCard) onRemove?.(scan.replacedCard)
        return { error }
      }
    }
    const slot: DeckScanSlot = { kind: "extra", section: next }
    deckScans.current.set(scanId, {
      ...scan,
      slot,
      entry,
      replacedCard: undefined,
      replacedCardLost: undefined,
    })
    return slot
  }

  function deckReplaceTargetId(card: DeckCard) {
    return `${cardSection(card)}:${printingKey(card)}`
  }

  function deckReplaceTargets(cardName: string): ScanReplaceTarget[] {
    if (!scanDeck || !deckCards?.length) return []
    const needleName = cardName.toLowerCase()
    const commanderLocked = picksCommander(game, format)
    const placeEntries = listCollectionEntries({ game, binderId: scanDeck.place })
    const activeAddedByTarget = new Map<string, number>()
    for (const scan of deckScans.current.values()) {
      if (!scan.entry) continue
      const key = `${cardSection(scan.entry)}:${printingKey(scan.entry)}`
      activeAddedByTarget.set(key, (activeAddedByTarget.get(key) ?? 0) + scan.entry.quantity)
    }
    const sectionRank = new Map(sections.map((item, idx) => [item.id, idx]))
    const orderedDeckCards = [...deckCards].sort(
      (a, b) =>
        (sectionRank.get(cardSection(a)) ?? Number.MAX_SAFE_INTEGER) -
        (sectionRank.get(cardSection(b)) ?? Number.MAX_SAFE_INTEGER),
    )
    const remainingByCard = new Map<string, number>()
    const allocatedByTarget = new Map<string, number>()
    for (const card of orderedDeckCards) {
      const cardId = game === "onepiece" ? card.cardId : undefined
      const poolKey = cardId
        ? `id:${cardId.toLowerCase()}`
        : `name:${normalizePrintingName(card.name)}`
      let remaining = remainingByCard.get(poolKey)
      if (remaining === undefined) {
        remaining = placeEntries.reduce(
          (total, entry) => total + (matchesScan(entry, card.name, cardId) ? entry.quantity : 0),
          0,
        )
      }
      const allocated = Math.min(remaining, card.quantity)
      remainingByCard.set(poolKey, remaining - allocated)
      allocatedByTarget.set(deckReplaceTargetId(card), allocated)
    }
    const eligible = deckCards
      .filter((card) => {
        if (commanderLocked && cardSection(card) === "commander") return false
        if (card.name.toLowerCase() === needleName) return false
        const addedByScans = activeAddedByTarget.get(deckReplaceTargetId(card)) ?? 0
        return card.quantity - addedByScans > 0
      })
      .map((card) => {
        const allocated = allocatedByTarget.get(deckReplaceTargetId(card)) ?? 0
        const missing = Math.max(0, card.quantity - allocated)
        const sec = cardSection(card)
        return {
          missing,
          target: {
            id: deckReplaceTargetId(card),
            name: card.name,
            detail: joinParts([sectionLabel(sec), formatRatio(allocated, card.quantity)]),
            imageUrl: card.smallImageUrl ?? card.imageUrl,
          } satisfies ScanReplaceTarget,
        }
      })
    eligible.sort((a, b) => {
      if (a.missing > 0 !== b.missing > 0) return a.missing > 0 ? -1 : 1
      return a.target.name.localeCompare(b.target.name)
    })
    return eligible.map((entry) => entry.target)
  }

  function replaceExtra(scanId: number, targetId: string | undefined) {
    const scan = deckScans.current.get(scanId)
    if (!scan || scan.slot.kind !== "extra" || !directAdd || !onRemove) return undefined
    if (targetId === undefined) {
      if (scan.replacedCard) {
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) return { error: restoreError }
      }
      if (scan.lostCards?.length || scan.persistedLostCards?.length) {
        const lost = restoreScanLostCards(scan)
        if (lost.error) {
          const nextSlot: DeckScanSlot = { kind: "extra", section: scan.slot.section }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            replacedCard: undefined,
            replacedCardLost: undefined,
            lostCards: lost.remainingLost,
            persistedLostCards: lost.remainingPersisted,
          })
          return { error: lost.error, slot: nextSlot }
        }
      }
      const slot: DeckScanSlot = { kind: "extra", section: scan.slot.section }
      deckScans.current.set(scanId, {
        ...scan,
        slot,
        replacedCard: undefined,
        replacedCardLost: undefined,
        lostCards: undefined,
        persistedLostCards: undefined,
      })
      return slot
    }
    const targetCard = (deckCards ?? []).find((card) => deckReplaceTargetId(card) === targetId)
    if (!targetCard) return undefined
    const targetSection = cardSection(targetCard)
    const nextReplaced: ListEntry = { ...targetCard, quantity: 1 }
    const entry =
      scan.entry && scan.entry.section === targetSection
        ? scan.entry
        : searchEntry(scan.card, targetSection)
    if (scan.replacedCard && scan.entry && entry !== scan.entry) {
      const swapOldSection = swapDeckEntry(scan.entry, scan.replacedCard)
      if (swapOldSection) {
        if (swapOldSection.lostPrevious) {
          const nextSlot: DeckScanSlot = {
            kind: "extra",
            section: undefined,
            ...(scan.slot.replaced ? { replaced: scan.slot.replaced } : {}),
          }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            replacedCardLost: true,
          })
          return { error: swapOldSection.error, slot: nextSlot }
        }
        return { error: swapOldSection.error }
      }
      const swapTargetSection = swapDeckEntry(nextReplaced, entry)
      if (swapTargetSection) {
        const rollback = swapDeckEntry(scan.replacedCard, scan.entry)
        if (!rollback) {
          if (swapTargetSection.lostPrevious) {
            deckScans.current.set(scanId, {
              ...scan,
              lostCards: [...(scan.lostCards ?? []), nextReplaced],
            })
          }
          return { error: swapTargetSection.error }
        }
        let nextSlot: DeckScanSlot
        if (rollback.lostPrevious) {
          nextSlot = {
            kind: "extra",
            section: undefined,
            ...(scan.slot.replaced ? { replaced: scan.slot.replaced } : {}),
          }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            replacedCardLost: true,
            ...(swapTargetSection.lostPrevious
              ? { lostCards: [...(scan.lostCards ?? []), nextReplaced] }
              : {}),
          })
        } else if (swapTargetSection.lostPrevious) {
          nextSlot = {
            kind: "extra",
            section: undefined,
            replaced: { name: targetCard.name, section: targetSection },
          }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            replacedCard: nextReplaced,
            replacedCardLost: true,
          })
        } else {
          nextSlot = { kind: "extra", section: undefined }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            entry: undefined,
            replacedCard: undefined,
            replacedCardLost: undefined,
          })
        }
        return { error: joinParts([swapTargetSection.error, rollback.error]), slot: nextSlot }
      }
    } else if (scan.replacedCard) {
      if (entry !== scan.entry) {
        const swapTargetSection = swapDeckEntry(nextReplaced, entry)
        if (swapTargetSection) {
          if (swapTargetSection.lostPrevious) {
            deckScans.current.set(scanId, {
              ...scan,
              lostCards: [...(scan.lostCards ?? []), nextReplaced],
            })
          }
          return { error: swapTargetSection.error }
        }
        const restoreOldError = directAdd(scan.replacedCard)
        if (restoreOldError) {
          const rollback = swapDeckEntry(entry, nextReplaced)
          if (rollback?.lostPrevious) {
            deckScans.current.set(scanId, {
              ...scan,
              lostCards: [...(scan.lostCards ?? []), nextReplaced],
            })
          } else if (rollback) {
            appendPendingLostCards([scan.replacedCard])
            const nextSlot: DeckScanSlot = {
              kind: "extra",
              section: targetSection,
              replaced: { name: targetCard.name, section: targetSection },
            }
            deckScans.current.set(scanId, {
              ...scan,
              slot: nextSlot,
              entry,
              replacedCard: nextReplaced,
              replacedCardLost: undefined,
              persistedLostCards: [...(scan.persistedLostCards ?? []), scan.replacedCard],
            })
            return {
              error: joinParts([restoreOldError, rollback.error]),
              slot: nextSlot,
            }
          }
          return {
            error: rollback ? joinParts([restoreOldError, rollback.error]) : restoreOldError,
          }
        }
      } else {
        const swapOld = swapDeckEntry(nextReplaced, scan.replacedCard)
        if (swapOld) {
          if (swapOld.lostPrevious) {
            deckScans.current.set(scanId, {
              ...scan,
              lostCards: [...(scan.lostCards ?? []), nextReplaced],
            })
          }
          return { error: swapOld.error }
        }
      }
    } else if (entry !== scan.entry) {
      const swap = swapDeckEntry(nextReplaced, entry)
      if (swap) {
        if (swap.lostPrevious) {
          const nextSlot: DeckScanSlot = {
            kind: "extra",
            section: scan.slot.section,
            replaced: { name: targetCard.name, section: targetSection },
          }
          deckScans.current.set(scanId, {
            ...scan,
            slot: nextSlot,
            replacedCard: nextReplaced,
            replacedCardLost: true,
          })
          return { error: swap.error, slot: nextSlot }
        }
        return { error: swap.error }
      }
      if (scan.entry) onRemove(scan.entry)
    } else {
      onRemove(nextReplaced)
    }
    const slot: DeckScanSlot = {
      kind: "extra",
      section: targetSection,
      replaced: { name: targetCard.name, section: targetSection },
    }
    deckScans.current.set(scanId, {
      ...scan,
      slot,
      entry,
      replacedCard: nextReplaced,
      replacedCardLost: undefined,
    })
    return slot
  }

  async function addScannedCards(
    names: string[],
    overrides?: readonly (ScannedPrintingOverride | undefined)[],
  ): Promise<ScannedCardAdd[]> {
    if (scansByName && isLocalCardGame(game)) {
      return names.map((name) => {
        const local = findLocalCardByName(game, name)
        if (!local) return { error: translate("decks:cardScan.notFound", { card: name }) }
        // why: a name scan reads no set or number, so the card goes in without a guessed printing.
        const card: CatalogCard = {
          ...localCardToCatalogCard(game, local),
          printingId: undefined,
          setCode: undefined,
          collectorNumber: undefined,
          rarity: undefined,
        }
        try {
          return addScanned(name, imagesReleased ? card : withoutCardImages(card), undefined)
        } catch (cause) {
          return {
            error: convexErrorMessage(cause, translate("decks:cardScan.addFailed")),
            retryable: false,
          }
        }
      })
    }

    const resolved: (ScannedCardAdd | undefined)[] = new Array(names.length)
    const missingIndexes: number[] = []
    const missingNames: string[] = []

    if (!filtersCards) {
      const system = playSystemId(game)
      return names.map((name, index) => {
        const override = overrides?.[index]
        const printing =
          (override?.printingId ? catalogDb.getPrinting(game, override.printingId) : undefined) ??
          catalogDb.findPrintingsByName(game, normalizePrintingName(name))[0]
        if (!printing) {
          return { error: translate("decks:cardScan.notFound", { card: name }) }
        }
        const catalogCard = printingCard(system, printing)
        try {
          return addScanned(name, catalogCard, override)
        } catch (cause) {
          return {
            error: convexErrorMessage(cause, translate("decks:cardScan.addFailed")),
            retryable: false,
          }
        }
      })
    }

    names.forEach((name, index) => {
      const localCard = magicCards?.byName.get(name)
      if (!localCard) {
        missingIndexes.push(index)
        missingNames.push(name)
        return
      }
      try {
        resolved[index] = addScanned(name, localCard, overrides?.[index])
        if (__DEV__) console.log(`SCANADD ${JSON.stringify({ added: name, local: true })}`)
      } catch (cause) {
        resolved[index] = {
          error: convexErrorMessage(cause, translate("decks:cardScan.addFailed")),
          retryable: false,
        }
      }
    })

    if (missingNames.length === 0) {
      return resolved.map((item) => item ?? { error: translate("decks:cardScan.addFailed") })
    }

    const startedScope = currentCollectionScope()
    try {
      if (!convex) throw new Error("Card search unavailable")
      const { cards, lookupFailed } = await convex.action(api.cards.byNames, {
        names: missingNames,
        deviceId,
      })
      if (currentCollectionScope() !== startedScope) {
        return resolved.map(
          (item) => item ?? { error: translate("decks:cardScan.addFailed"), retryable: false },
        )
      }
      const byName = new Map(cards.map((card) => [card.name, card]))
      missingIndexes.forEach((slot, idx) => {
        const name = missingNames[idx]
        const card = byName.get(name)
        if (!card) {
          resolved[slot] = lookupFailed
            ? { error: translate("decks:cardScan.addFailed"), retryable: true }
            : { error: translate("decks:cardScan.notFound", { card: name }) }
          return
        }
        try {
          resolved[slot] = addScanned(name, card, overrides?.[slot])
          if (__DEV__) console.log(`SCANADD ${JSON.stringify({ added: name })}`)
        } catch (cause) {
          resolved[slot] = {
            error: convexErrorMessage(cause, translate("decks:cardScan.addFailed")),
            retryable: false,
          }
        }
      })
      return resolved.map((item) => item ?? { error: translate("decks:cardScan.addFailed") })
    } catch (cause) {
      const error = convexErrorMessage(cause, translate("decks:cardScan.addFailed"))
      const retryAfterMs = convexRetryAfterMs(cause)
      missingIndexes.forEach((slot) => {
        if (resolved[slot] === undefined) {
          resolved[slot] = { error, retryable: true, retryAfterMs }
        }
      })
      return resolved.map((item) => item ?? { error, retryable: true, retryAfterMs })
    }
  }

  function reprintListed(previous: ListEntry, update: ScannedPrintingUpdate) {
    if (
      !update.printingId ||
      previous.scryfallId === update.printingId ||
      previous.printingId === update.printingId
    ) {
      return previous
    }
    const printing = catalogDb.getPrinting(game, update.printingId)
    const corrected = correctedListEntry({
      previous,
      update: {
        printingId: update.printingId,
        setCode: update.setCode ?? printing?.setCode ?? "",
        collectorNumber: update.collectorNumber ?? printing?.collectorNumber ?? "",
        imageUrl: update.imageUrl,
        smallImageUrl: update.smallImageUrl,
      },
      game,
      cardId: printing?.cardId ?? previous.cardId,
      localCategory:
        game === "onepiece" && printing?.cardId
          ? catalogDb.getLocalCard(game, printing.cardId)?.category
          : previous.category,
      landingSection: (card, to) => landingSection(card, to),
    })
    if (!corrected) return previous
    const error = onReplace ? onReplace(previous, corrected) : directAdd?.(corrected)
    if (error) return undefined
    if (!onReplace) onRemove?.(previous)
    return corrected
  }

  function updateScannedPrinting(id: number, update: ScannedPrintingUpdate): boolean {
    if (!directAdd) return false
    const scan = deckScans.current.get(id)
    if (scan) {
      const entry = scan.entry && reprintListed(scan.entry, update)
      if (scan.entry && !entry) return false
      const copyId = changeScannedCopy(game, scan.copyId, update)
      if (!copyId) return false
      const card = applyPrintingOverride(scan.card, update)
      deckScans.current.set(id, { ...scan, copyId, card, entry })
      return true
    }
    const previous = scannedEntriesById.current.get(id)
    const updated = previous && reprintListed(previous, update)
    if (!updated) return false
    scannedEntries.current.set(update.name, updated)
    scannedEntriesById.current.set(id, updated)
    return true
  }

  function removeScannedCard(name: string, scanId?: number): { error: string } | void {
    const scan = scanId === undefined ? undefined : deckScans.current.get(scanId)
    if (scan && scanId !== undefined) {
      if (scan.replacedCard && scan.entry) {
        const swap = swapDeckEntry(scan.entry, scan.replacedCard)
        if (swap) {
          if (swap.lostPrevious) {
            deckScans.current.set(scanId, {
              ...scan,
              slot: {
                kind: "extra",
                section: undefined,
                ...(scan.slot.kind === "extra" && scan.slot.replaced
                  ? { replaced: scan.slot.replaced }
                  : {}),
              },
              entry: undefined,
              replacedCardLost: true,
            })
          }
          return { error: swap.error }
        }
      } else if (scan.replacedCard) {
        if (!directAdd) return { error: translate("decks:cardScan.addFailed") }
        const restoreError = directAdd(scan.replacedCard)
        if (restoreError) return { error: restoreError }
      } else if (scan.entry) {
        onRemove?.(scan.entry)
      }
      if (scan.lostCards?.length || scan.persistedLostCards?.length) {
        const lost = restoreScanLostCards(scan)
        if (lost.error) {
          deckScans.current.set(scanId, {
            ...scan,
            slot: { kind: "extra", section: undefined },
            entry: undefined,
            replacedCard: undefined,
            replacedCardLost: undefined,
            lostCards: lost.remainingLost,
            persistedLostCards: lost.remainingPersisted,
          })
          return { error: lost.error }
        }
      }
      const copy = removeScannedCopy(scan.copyId)
      deckScans.current.delete(scanId)
      if (copy) {
        removedDeckScans.current.set(scanId, {
          copy,
          slot: scan.slot,
          card: scan.card,
          entry: scan.entry,
          replacedCard: scan.replacedCard,
        })
      }
      return
    }
    const entry =
      (scanId !== undefined ? scannedEntriesById.current.get(scanId) : undefined) ??
      scannedEntries.current.get(name)
    if (!entry || !onRemove) return
    onRemove(entry)
    if (scanId !== undefined) {
      scannedEntriesById.current.delete(scanId)
      removedScannedEntries.current.set(scanId, entry)
    }
    // why: a name scan sends no scan ID, so every copy of a name shares one entry and each Wrong card removes one copy.
    if (!scansByName && scannedEntries.current.get(name) === entry)
      scannedEntries.current.delete(name)
    if (__DEV__) console.log(`SCANREMOVE ${JSON.stringify({ removed: name })}`)
  }

  function restoreScannedCard(scanId: number) {
    const removedDeck = removedDeckScans.current.get(scanId)
    if (removedDeck) {
      if (removedDeck.entry && removedDeck.replacedCard) {
        if (removedDeck.replacedCardRemoved) {
          if (!directAdd) return false
          const error = directAdd(removedDeck.entry)
          if (error) return false
        } else {
          const swap = swapDeckEntry(removedDeck.replacedCard, removedDeck.entry)
          if (swap) {
            if (swap.lostPrevious) {
              removedDeckScans.current.set(scanId, {
                ...removedDeck,
                replacedCardRemoved: true,
              })
            }
            return false
          }
        }
      } else if (removedDeck.entry) {
        if (!directAdd) return false
        const error = directAdd(removedDeck.entry)
        if (error) return false
      }
      const keepReplacement = Boolean(removedDeck.entry && removedDeck.replacedCard)
      const restoredSlot: DeckScanSlot =
        !keepReplacement && removedDeck.slot.kind === "extra"
          ? { kind: "extra", section: removedDeck.slot.section }
          : removedDeck.slot
      removedDeckScans.current.delete(scanId)
      const copyId = restoreScannedCopy(removedDeck.copy)
      deckScans.current.set(scanId, {
        copyId,
        slot: restoredSlot,
        card: removedDeck.card,
        entry: removedDeck.entry,
        replacedCard: keepReplacement ? removedDeck.replacedCard : undefined,
        ...(removedDeck.lostCards?.length ? { lostCards: removedDeck.lostCards } : {}),
      })
      return true
    }
    const removedEntry = removedScannedEntries.current.get(scanId)
    if (!removedEntry || !directAdd) return false
    const error = directAdd(removedEntry)
    if (error) return false
    removedScannedEntries.current.delete(scanId)
    scannedEntriesById.current.set(scanId, removedEntry)
    scannedEntries.current.set(removedEntry.name, removedEntry)
    return true
  }

  function readPendingLostCards(): LostCardsLoadResult {
    const key = deckKey ? lostCardsStorageKey(deckVersionKey) : undefined
    if (!key) return { ok: true, cards: unresolvedLostCards.current }
    return loadUnresolvedLostCards(deckVersionKey)
  }

  function persistUnresolvedLostCards(cards: ListEntry[]) {
    unresolvedLostCards.current = cards
    if (!deckKey) return
    saveUnresolvedLostCards(deckVersionKey, cards)
  }

  function appendPendingLostCards(extraCards: ListEntry[]) {
    if (extraCards.length === 0) return
    if (!deckKey) {
      unresolvedLostCards.current = [...unresolvedLostCards.current, ...extraCards]
      return
    }
    appendUnresolvedLostCards(deckVersionKey, extraCards)
  }

  const restorePendingLostRef = useRef<() => void>(() => {})
  restorePendingLostRef.current = () => {
    const pending = readPendingLostCards()
    if (!pending.ok || pending.cards.length === 0) return
    const result = restoreLostCards(pending.cards)
    persistUnresolvedLostCards(result.remaining)
  }

  useEffect(() => {
    if (scanning) return
    restorePendingLostRef.current()
  }, [deckKey, deckVersionKey, deckCards, scanning])

  function startScanning() {
    restorePendingLostRef.current()
    const place = deckKey && !scansByName ? deckPlace(deckKey)?.id : undefined
    // why: scanning into a deck with no cards yet builds its list, so extras go to the main deck.
    const extra = deckCards?.length
      ? undefined
      : (sections.find((item) => item.id === "main")?.id ?? sections[0]?.id)
    setScanDeck(place ? { place, extra } : undefined)
    setScanning(true)
  }

  function recordScanRead(scan: CardScan, match: string | undefined) {
    console.log(`SCANREAD ${JSON.stringify({ photo: scan.photo, framing: scan.framing, match })}`)
  }

  function addOffline(entry: KnownCardEntry, to = section) {
    if (choosingCommander || !onAdd) {
      preview(entry.card)
      return
    }
    const error = onAdd({ ...entry.card, quantity: 1, section: landingSection(entry.card, to) })
    setMessage(error ?? translate("decks:cardSearch.added", { card: entry.card.name }))
  }

  function addCopy(card: DeckCard) {
    const error = onAdd?.({ ...card, quantity: 1 })
    setMessage(error ?? translate("decks:cardSearch.added", { card: card.name }))
  }

  function setCommander(commanderColor?: CommanderColor) {
    if (!candidate || !onAdd) return
    const error = onAdd({
      ...candidate,
      quantity: 1,
      section: "commander",
      board: "commander",
      commanderColor,
    })
    if (error) {
      setCandidateError(error)
      return
    }
    setCandidate(undefined)
  }

  // why: name matches skip the Scryfall query, so a card whose legality the device can't confirm stays out; Scryfall lists it if it is legal. Only Scryfall knows a catalog price, so a price search shows its results alone, in its order.
  const knowsPickedFormats =
    !picked.format?.length ||
    (magicCards !== undefined && picked.format.every((id) => magicCards.knownFormats.has(id)))
  const rankedResults = (picked.price?.length ? [] : (nameResults ?? [])).filter(
    (card) =>
      "scryfallId" in card &&
      (!picked.format?.length ||
        (knowsPickedFormats && magicCards?.byName.get(card.name)?.legalFormats !== undefined)) &&
      matchesFilters(card.name, card),
  )
  const rankedNames = new Set(rankedResults.map((card) => card.name))
  const catalogResults = results
    ? [...rankedResults, ...results.filter((card) => !rankedNames.has(card.name))].filter(
        (card) =>
          !choosingCommander ||
          ("scryfallId" in card &&
            eligible(card, card) &&
            matchesPickedColors(card) &&
            !inDeck(card)),
      )
    : undefined
  // why: only a locally answered set query rides on the printing catalog, so its age warns when newer printings may be missing.
  const catalogStaleDays = useMemo(() => {
    void catalogSync.version
    if (!answeredBySets) return undefined
    const asOf = catalogPrintingsAsOf(game)
    return asOf === undefined ? undefined : Math.floor((Date.now() - asOf) / 86_400_000)
  }, [answeredBySets, game, catalogSync.version])
  const needle = text.toLocaleLowerCase()
  const collectionEntries = collection?.entries
  const filtersOwned = pickedFilters > 0 || colorFilters.length > 0
  // why: parseCardQuery moves `r:` into `picked.rarity`, while the card file only holds one printing's rarity; online, rarity searches follow the resolved printings instead.
  const syntaxSearch = Boolean(
    collection &&
    !collection.ownedOnlySearch &&
    (SCRYFALL_SYNTAX.test(text) || (!offline && picked.rarity?.length)),
  )
  const printingScoped =
    syntaxSearch && (isPrintingScopedSyntax(query) || Boolean(picked.rarity?.length))
  const freshCatalogResults = resultsRemoteQuery === remoteQuery ? catalogResults : undefined
  const ownedItems = useMemo(() => {
    if (syntaxSearch) {
      // why: syntax never matches an owned name, and results lag behind an in-flight edit, so owned rows follow only resolved results for the current query.
      if (!freshCatalogResults) return []
      const names = new Set(freshCatalogResults.map((card) => card.name.toLowerCase()))
      const ownedPicked =
        printingScoped && picked.rarity?.length ? { ...picked, rarity: [] } : picked
      const matches = collectionEntries?.filter(({ entry, retailCents }) => {
        if (printingScoped) {
          if (!freshCatalogResults.some((card) => printingMatchesCatalogCard(card, entry)))
            return false
        } else if (!names.has(entry.name.toLowerCase())) return false
        if (!filtersOwned) return true
        const known = magicCards?.byName.get(entry.name)
        return (
          matchesCardFilters(
            SCRYFALL_SOURCE,
            // why: an owned card is priced by its own printing and finish; one without a price matches no price filter.
            { ...known, usd: retailCents ? retailCents / 100 : undefined },
            cardFilters,
            ownedPicked,
          ) && matchesColors(known?.colorIdentity, colorFilters, colorMatch)
        )
      })
      return matches?.map((owned) => ({ kind: "owned" as const, owned }))
    }
    const matches =
      needle || filtersOwned
        ? collectionEntries?.filter(({ entry, retailCents }) => {
            if (!entry.name.toLocaleLowerCase().includes(needle)) return false
            if (!filtersOwned) return true
            const known = magicCards?.byName.get(entry.name)
            return (
              matchesCardFilters(
                SCRYFALL_SOURCE,
                // why: an owned card is priced by its own printing and finish; one without a price matches no price filter.
                { ...known, usd: retailCents ? retailCents / 100 : undefined },
                cardFilters,
                picked,
              ) && matchesColors(known?.colorIdentity, colorFilters, colorMatch)
            )
          })
        : collection?.entriesOnSearch
          ? undefined
          : collectionEntries
    return matches?.map((owned) => ({ kind: "owned" as const, owned }))
  }, [
    collectionEntries,
    collection?.entriesOnSearch,
    needle,
    filtersOwned,
    magicCards,
    cardFilters,
    picked,
    colorFilters,
    colorMatch,
    syntaxSearch,
    printingScoped,
    freshCatalogResults,
  ])
  // why: an owned row stands in for the card's catalog row only while it matches; an owned $20 printing doesn't hide a $3 one under `usd<=5`.
  const catalogKey = (card: { name: string; cardId?: string }) =>
    game === "gundam" ? card.cardId : card.name
  const ownedKeys = new Set(ownedItems?.map(({ owned }) => catalogKey(owned.entry)))
  const shownCards = collection
    ? collection.hideSearch || collection.ownedOnlySearch
      ? undefined
      : catalogResults?.filter((card) =>
          printingScoped
            ? !ownedItems?.some(({ owned }) => printingMatchesCatalogCard(card, owned.entry))
            : !ownedKeys.has(catalogKey(card)),
        )
    : catalogResults
  const listData: readonly ResultItem[] = collection
    ? [
        ...(ownedItems ?? []),
        ...(shownCards?.length ? [{ kind: "catalog" as const }, ...shownCards] : []),
      ]
    : (shownCards ?? NO_RESULTS)
  const cardsStart = listData.length - (shownCards?.length ?? 0)
  const searchPicked = useCardSearchAnalytics(
    game,
    resultsQuery !== undefined && !busy && shownCards
      ? { query: resultsQuery, results: shownCards.map((card) => card.name) }
      : undefined,
    { midGame: false, searchSurface: "cards" },
  )
  function pick(card: SearchCard, index: number, to = section) {
    searchPicked(index + 1, card.name)
    return add(card, to)
  }
  const eligibleCommanders = useMemo(() => {
    if (!choosingCommander) return undefined
    void catalogSync.version
    return commanderCards?.filter((card) => {
      const cached = cachedRules[cardDetailsKey(card, game)]
      return eligible(cached, card) && matchesFilters(card.name, cached, false)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: the filter helpers are re-created each render, so their reactive inputs are listed instead.
  }, [
    backgroundPairing,
    cachedRules,
    cardFilters,
    catalogSync.version,
    choosingCommander,
    colorFilters,
    colorMatch,
    commanderCards,
    filtersCards,
    format,
    game,
    magicCards,
    pauperCommander,
    picked,
  ])

  const cachedCandidates = useMemo(() => {
    if (!offlineResults) return undefined
    return offlineResults.filter(
      (entry) =>
        (!choosingCommander || !inDeck(entry.card)) &&
        (!filtersCards ||
          matchesFilters(entry.card.name, cachedRules[cardDetailsKey(entry.card, game)], false)),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: the filter helpers are re-created each render, so their reactive inputs are listed instead.
  }, [
    backgroundPairing,
    cachedRules,
    cardFilters,
    choosingCommander,
    colorFilters,
    colorMatch,
    commanderCards,
    filtersCards,
    format,
    game,
    magicCards,
    offlineResults,
    pauperCommander,
    picked,
  ])
  const inDeckMatches = useMemo(() => {
    if (!needle || !deckCards?.length) return undefined
    const matches = deckCards.filter((card) => card.name.toLocaleLowerCase().includes(needle))
    return matches.length > 0 ? matches : undefined
  }, [deckCards, needle])
  const grid = !collection && Boolean(showsImages)
  // why: a result already in the deck shows its count inline, so the section above lists only deck matches the results don't show; the commander flow's rows exclude in-deck cards, so they all stay here.
  const deckIndex = useMemo(() => {
    if (!deckCards?.length || choosingCommander) return undefined
    const index = new Map<string, DeckCard[]>()
    for (const card of deckCards) {
      const key = card.name.toLowerCase()
      const entries = index.get(key)
      if (entries) entries.push(card)
      else index.set(key, [card])
    }
    return index
  }, [choosingCommander, deckCards])
  const inDeckCounts = (name: string) => {
    const entries = deckIndex?.get(name.toLowerCase())
    if (!entries?.length) return undefined
    // why: one entry per section reads as one line; copies split across sections each get their own count.
    const bySection = new Map<string, number>()
    for (const entry of entries) {
      const section = cardSection(entry)
      bySection.set(section, (bySection.get(section) ?? 0) + entry.quantity)
    }
    return [...bySection].map(([section, count]) => ({ section, count }))
  }
  // why: grid tiles can't show the count, so in grid mode no result row stands in for its deck matches.
  const shownNames =
    grid || choosingCommander
      ? new Set<string>()
      : new Set(
          [...(shownCards ?? []), ...(cachedCandidates?.map((entry) => entry.card) ?? [])].map(
            (card) => card.name.toLowerCase(),
          ),
        )
  const strayDeckMatches = inDeckMatches?.filter((card) => !shownNames.has(card.name.toLowerCase()))

  const resultsMeta = useMemo(() => {
    void collectionRevision
    void catalogSync.version
    if (!showCardMeta) return undefined
    const targets: SearchCard[] = [...(results ?? []), ...(nameResults ?? [])]
    if (targets.length === 0) return undefined
    return resolveCardRowMeta(game, targets)
  }, [catalogSync.version, collectionRevision, game, nameResults, results, showCardMeta])

  const headerCards = useMemo(() => {
    if (!showCardMeta) return undefined
    const targets: CardMetaTarget[] = [
      ...(deckCards ?? []),
      ...(eligibleCommanders ?? []),
      ...(cachedCandidates?.map((entry) => entry.card) ?? []),
    ]
    return targets.length > 0 ? targets : undefined
  }, [cachedCandidates, deckCards, eligibleCommanders, showCardMeta])

  const deckMeta = useMemo(() => {
    void collectionRevision
    void catalogSync.version
    if (!headerCards) return undefined
    return resolveCardRowMeta(game, headerCards)
  }, [catalogSync.version, collectionRevision, game, headerCards])
  const sectionLabel = (id: string) => sections.find((item) => item.id === id)?.label ?? id
  const sideAction = (card: { name: string }, addTo: (section: string) => void) =>
    side ? (
      <TextAction
        style={$add}
        accessibilityLabel={translate("decks:cardSearch.addToSection", {
          card: card.name,
          section: sectionLabel(side.id),
        })}
        tx="decks:cardSearch.side"
        onPress={() => addTo(side.id)}
      />
    ) : null

  // why: a search the device can't answer, such as rules text or a format an older card file lacks, needs Scryfall.
  const offlineSyntax =
    offline &&
    filtersCards &&
    !answeredOffline &&
    (SCRYFALL_SYNTAX.test(text) ||
      (lookup &&
        magicCards !== undefined &&
        !readsOnDevice(magicCards, {
          text,
          filters: picked,
          commander: choosingCommander,
          commanderFormat: format,
        })))
  const showOfflineNotice =
    !collection?.hideSearch &&
    ((offlineSyntax && searchRequested) || (lastingOffline && (!collection || searchRequested)))
  const scans =
    CAN_READ_CARDS &&
    prereleaseBuild() &&
    supportsDeckScanning(game) &&
    (!scansByName || (!collection && catalogReleased && localCatalog.ready)) &&
    !choosingCommander &&
    !lookup

  const tapsRows = choosingCommander || lookup
  const ResultRow = tapsRows ? TouchableOpacity : View
  const tilePick = tapsRows ? undefined : tilePickRef.current
  function openTile(card: SearchCard, index: number) {
    if (tapsRows) {
      pick(card, index)
      return
    }
    remember(card)
    tilePickRef.current = { card, index }
    preview(searchEntry(card))
  }
  const rowLabel = (card: { name: string }) =>
    choosingCommander
      ? translate("decks:cardSearch.preview", { card: card.name })
      : lookup
        ? translate("decks:cardSearch.showCard", { card: card.name })
        : undefined

  function clearQuery() {
    setColorMatchPick(startingFilters.colorMatch)
    setQuery(startingQuery)
    setBar(({ build }) => ({ build: build + 1, focused: true }))
  }

  const queryField = (
    <TextField
      key={bar.build}
      testID="card-search-input"
      accessibilityLabel={translate("decks:cardSearch.searchLabel")}
      placeholderTx={collection ? "decks:collection.searchCards" : "decks:cardSearch.placeholder"}
      // why: React Native styles the parts of a field's text only through children, which web ignores.
      value={Platform.OS === "web" ? query : undefined}
      maxLength={filtersCards ? 400 : 120}
      autoCorrect={false}
      autoFocus={bar.focused}
      returnKeyType="search"
      // why: a query with filter terms wraps onto more lines instead of scrolling out of sight.
      multiline
      submitBehavior="blurAndSubmit"
      onChangeText={(value) => setQuery(value.replace(/\n/g, " "))}
      clearable={query.trim() !== startingQuery.trim() ? clearQuery : false}
      inputWrapperStyle={$queryWrapper}
      style={$queryInput}
      textAlignVertical="center"
    >
      {Platform.OS === "web"
        ? undefined
        : spans.map((span, index) => (
            <Text
              key={index}
              style={{
                lineHeight: QUERY_LINE_HEIGHT,
                color:
                  sectionColor(span.section) ??
                  (span.joiner ? theme.colors.textDim : theme.colors.text),
              }}
              text={span.text}
            />
          ))}
    </TextField>
  )

  const headerTitleActions = choosingCommander
    ? undefined
    : (collection?.headerTitleActions ??
      (onGameChange
        ? (collection ? COLLECTION_GAMES : VISIBLE_SYSTEM_IDS).map((id) => ({
            id: `system-${id}`,
            label: collectionGameLabel(id),
            selected: id === game,
            onPress: () => {
              if (id !== game) onGameChange(id)
            },
          }))
        : undefined))
  const switchesGame = Boolean(headerTitleActions?.length)
  const headerTitle = choosingCommander
    ? translate("systems:section.commander")
    : collection?.headerTitle
      ? collection.headerTitle
      : switchesGame
        ? collectionGameLabel(game)
        : translate(lookup ? "decks:cardSearch.lookupTitle" : "decks:cardSearch.title")

  const content = (
    <>
      <Screen
        preset="fixed"
        safeAreaEdges={back ? [] : ["bottom"]}
        backgroundColor={theme.colors.surface}
        contentContainerStyle={$screen}
      >
        <Header
          title={headerTitle}
          titleAccessory={
            busy ? (
              <ActivityIndicator
                color={theme.colors.textDim}
                accessibilityLabel={translate("decks:cardSearch.searching")}
              />
            ) : switchesGame ? (
              <Icon icon="chevronDown" size={16} color={theme.colors.textDim} />
            ) : undefined
          }
          titleMenu={
            headerTitleActions?.length
              ? {
                  actions: headerTitleActions,
                  testID: "card-search-system-button",
                  menuTestID: "card-search-system-menu",
                }
              : undefined
          }
          LeftActionComponent={
            back ? (
              <HeaderBack testID="card-search-back" {...back} />
            ) : (
              <HeaderIcon
                testID="card-search-close"
                icon="x"
                label={translate("common:close")}
                onPress={onClose}
              />
            )
          }
          RightActionComponent={
            <View style={$headerActions}>
              {collection?.actions}
              {scans ? (
                <HeaderIcon
                  testID="card-scan-button"
                  icon="camera"
                  label={translate("decks:cardSearch.scanLabel")}
                  onPress={startScanning}
                />
              ) : null}
              {filtersCards && !collection ? (
                <HeaderIcon
                  testID="card-filters-button"
                  icon="sliders"
                  label={translate("decks:filters.label")}
                  onPress={() => setFiltersOpen(true)}
                />
              ) : null}
              {headerUtility}
            </View>
          }
          backgroundColor={theme.colors.surface}
        />
        <View style={[themed($search), choosingCommander ? $searchHeader : undefined]}>
          {collection ? collection.tabs : null}
          {!collection?.hideSearch ? (
            <View style={themed($queryRow)}>
              <View style={$name}>{queryField}</View>
              {collection ? (
                <FilterButton
                  testID="collection-filter-button"
                  count={activeFilterCount}
                  onPress={() => setFiltersOpen(true)}
                />
              ) : (
                <PressableIcon
                  testID="card-view-button"
                  icon={grid ? "list" : "grid"}
                  size={24}
                  color={theme.colors.tint}
                  accessibilityRole="button"
                  accessibilityLabel={translate(
                    grid ? "decks:cardSearch.showList" : "decks:cardSearch.showImages",
                  )}
                  containerStyle={$viewToggle}
                  onPress={() => setShowsImages(!grid)}
                />
              )}
            </View>
          ) : null}
          {suggestions.length ? (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={themed($suggestions)}
            >
              {suggestions.map((suggestion) => (
                <FilterPill
                  key={suggestion.term}
                  testID={`card-search-suggestion-${suggestion.term}`}
                  label={cardFilterOptionLabel(game, suggestion.filter.id, suggestion.option)}
                  color={sectionColor(suggestion.filter.group?.id ?? suggestion.filter.id)}
                  onPress={() => setQuery(suggestion.text)}
                />
              ))}
            </ScrollView>
          ) : null}
          {onGameChange && !collection ? (
            <SelectField
              testID="card-search-game"
              label={translate("decks:shelf.system")}
              field="system"
              options={GAME_OPTIONS}
              value={game}
              onSelect={(value) => {
                if (isSystemId(value)) onGameChange(value)
              }}
            />
          ) : null}
          {initialSection !== "commander" && !lookup && picksSection ? (
            <SelectField
              testID="card-search-section"
              label={translate("decks:cardSearch.addTo")}
              field="addTo"
              options={sections}
              value={section}
              onSelect={(value) => {
                if (value) setSection(value)
              }}
            />
          ) : null}
        </View>
        <LegendList
          {...NATIVE_RESULTS_PROPS}
          recycleItems
          key={grid ? "grid" : "list"}
          numColumns={grid ? 2 : 1}
          style={$results}
          contentContainerStyle={[
            themed($listContent),
            $resultsContent,
            choosingCommander ? $searchResults : undefined,
            collection ? $collectionResults : undefined,
          ]}
          columnWrapperStyle={collection ? undefined : themed($resultGap)}
          data={listData}
          // why: the list places its rows in effects, which a hidden tab doesn't run, so the first tap on Cards draws them; each row past the screen made that tap slower.
          drawDistance={collection ? 0 : undefined}
          keyExtractor={(item, index) =>
            "kind" in item
              ? item.kind === "owned"
                ? item.owned.entry.id
                : item.kind
              : `${index}:${item.name}`
          }
          getItemType={(item) => ("kind" in item ? item.kind : "card")}
          estimatedItemSize={grid ? TILE_HEIGHT : RESULT_HEIGHT}
          ListHeaderComponent={
            <ResultSlot edge="above">
              {collection && ((!needle && !filtersOwned) || collection.hideSearch)
                ? collection.summary
                : null}
              {strayDeckMatches?.length ? (
                <SectionHeader
                  label={translate("decks:cardSearch.inDeck")}
                  count={strayDeckMatches.length}
                />
              ) : null}
              {strayDeckMatches?.map((card) => {
                const meta = deckMeta?.get(card)
                return (
                  <View key={printingKey(card)} style={themed($result)}>
                    <CardImage
                      game={game}
                      source={card.smallImageUrl ?? card.imageUrl}
                      compact
                      style={$image}
                      accessibilityLabel={card.name}
                    />
                    <View style={$name}>
                      <Text weight="medium" text={card.name} />
                      <Text
                        size="meta"
                        tone="dim"
                        tx="decks:cardSearch.inSection"
                        txOptions={{
                          count: card.quantity,
                          section: sectionLabel(cardSection(card)),
                        }}
                      />
                      <CardMetaStrip
                        priceCents={meta?.priceCents}
                        owned={meta?.owned}
                        reserveSpace={reserveCardMetaSpace}
                      />
                    </View>
                    {isCommanderPick({ game, format }, card) ? null : (
                      <TextAction
                        style={$add}
                        accessibilityLabel={translate("decks:cardSearch.addAnother", {
                          card: card.name,
                        })}
                        tx="decks:cardSearch.add"
                        onPress={() => addCopy(card)}
                      />
                    )}
                  </View>
                )
              })}
              {choosingCommander ? (
                <SectionHeader
                  label={translate("decks:cardSearch.inDeck")}
                  count={checkingDeck ? undefined : eligibleCommanders?.length}
                />
              ) : null}
              {checkingDeck ? <Text size="sm" tx="decks:cardSearch.checking" /> : null}
              {rulesError ? (
                <RetryableError
                  message={rulesError}
                  retryAfterMs={rulesRetryAfterMs}
                  testID="retry-commander-eligibility"
                  onRetry={() => {
                    setRulesRetryAfterMs(undefined)
                    setRulesAttempt((current) => current + 1)
                  }}
                />
              ) : null}
              {eligibleCommanders?.map((card) => {
                const meta = deckMeta?.get(card)
                return (
                  <TouchableOpacity
                    key={printingKey(card)}
                    accessibilityRole="button"
                    accessibilityLabel={withCardMetaLabel(
                      translate("decks:cardSearch.preview", { card: card.name }),
                      meta ?? {},
                    )}
                    style={themed($result)}
                    onPress={() => preview(card)}
                  >
                    <CardImage
                      game={game}
                      source={card.smallImageUrl ?? card.imageUrl}
                      compact
                      style={$image}
                      accessibilityLabel={card.name}
                    />
                    <View style={$name}>
                      <Text weight="medium" text={card.name} />
                      <Text
                        size="meta"
                        tone="dim"
                        text={cardColorIdentityLabel(
                          cachedRules[cardDetailsKey(card, game)],
                          card.name,
                        )}
                      />
                      <CardMetaStrip
                        priceCents={meta?.priceCents}
                        owned={meta?.owned}
                        reserveSpace={reserveCardMetaSpace}
                      />
                    </View>
                  </TouchableOpacity>
                )
              })}
              {choosingCommander && !checkingDeck && !eligibleCommanders?.length ? (
                <Text size="sm" tx="decks:cardSearch.noEligible" />
              ) : null}
              {choosingCommander ? (
                <SectionHeader
                  label={offline ? translate("decks:cardSearch.cachedCards") : SCRYFALL}
                  count={offline ? cachedCandidates?.length : catalogResults?.length}
                />
              ) : null}
              {choosingCommander && !searchRequested ? (
                <Text
                  size="sm"
                  tx={offline ? "decks:cardSearch.searchCached" : "decks:cardSearch.searchScryfall"}
                />
              ) : null}
              {cachedCandidates?.map((entry, index) => {
                const meta = deckMeta?.get(entry.card)
                const baseLabel = rowLabel(entry.card)
                const counts = needle && !grid ? inDeckCounts(entry.card.name) : undefined
                return (
                  <ResultRow
                    key={index}
                    style={themed($result)}
                    accessibilityRole={tapsRows ? "button" : undefined}
                    accessibilityLabel={
                      baseLabel ? withCardMetaLabel(baseLabel, meta ?? {}) : undefined
                    }
                    onPress={tapsRows ? () => addOffline(entry) : undefined}
                  >
                    <View style={$name}>
                      <Text weight="medium" text={entry.card.name} />
                      {(counts ?? []).map(({ section, count }) => (
                        <Text
                          key={section}
                          size="meta"
                          tone="dim"
                          tx="decks:cardSearch.inSection"
                          txOptions={{ count, section: sectionLabel(section) }}
                        />
                      ))}
                      {!counts ? (
                        <Text
                          size="meta"
                          tone="dim"
                          tx="decks:cardSearch.fromCache"
                          txOptions={{ game: entry.game ?? game }}
                        />
                      ) : null}
                      <CardMetaStrip
                        priceCents={meta?.priceCents}
                        owned={meta?.owned}
                        reserveSpace={reserveCardMetaSpace}
                      />
                      {choosingCommander ? (
                        <Text
                          size="meta"
                          tone="dim"
                          text={cardColorIdentityLabel(
                            cachedRules[cardDetailsKey(entry.card, game)],
                            entry.card.name,
                          )}
                        />
                      ) : null}
                    </View>
                    {!tapsRows ? (
                      <TextAction
                        style={$add}
                        accessibilityLabel={translate("decks:cardSearch.addCard", {
                          card: entry.card.name,
                        })}
                        tx="decks:cardSearch.add"
                        onPress={() => addOffline(entry)}
                      />
                    ) : null}
                    {!tapsRows ? sideAction(entry.card, (to) => addOffline(entry, to)) : null}
                  </ResultRow>
                )
              })}
              {offline && !offlineSyntax && cachedCandidates?.length === 0 ? (
                <Text tx="decks:cardSearch.noCached" />
              ) : null}
            </ResultSlot>
          }
          extraData={
            collection
              ? collection.rowState
              : reserveCardMetaSpace
                ? { resultsMeta, reserveCardMetaSpace }
                : resultsMeta
          }
          renderItem={({ item, index: position }) => {
            if ("kind" in item) {
              return item.kind === "owned" ? (
                (collection?.renderEntry(item.owned) ?? null)
              ) : (
                <Text
                  size="sm"
                  weight="bold"
                  style={themed($catalogLabel)}
                  tx="decks:collection.catalog"
                />
              )
            }
            const card = item
            const index = position - cardsStart
            const meta = collection ? undefined : resultsMeta?.get(card)
            const counts = !collection && needle ? inDeckCounts(card.name) : undefined
            if (grid)
              return (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={withCardMetaLabel(
                    rowLabel(card) ?? translate("decks:cardSearch.showCard", { card: card.name }),
                    meta ?? {},
                  )}
                  onPress={() => openTile(card, index)}
                >
                  <CardImage
                    game={game}
                    source={
                      offline
                        ? (card.smallImageUrl ?? card.imageUrl)
                        : (card.imageUrl ?? card.smallImageUrl)
                    }
                    placeholder={card.smallImageUrl}
                    estimatedWidth={gridTileWidth}
                    accessibilityLabel={card.name}
                    style={$tileImage}
                  />
                  <CardMetaStrip
                    priceCents={meta?.priceCents}
                    owned={meta?.owned}
                    compact
                    reserveSpace={reserveCardMetaSpace}
                  />
                </TouchableOpacity>
              )
            const detail = collection?.catalogDetail(card)
            const baseLabel = rowLabel(card)
            return (
              <ResultRow
                style={themed($result)}
                accessibilityRole={tapsRows ? "button" : undefined}
                accessibilityLabel={
                  baseLabel ? withCardMetaLabel(baseLabel, meta ?? {}) : undefined
                }
                onPress={tapsRows ? () => pick(card, index) : undefined}
              >
                <CardImage
                  game={game}
                  source={card.smallImageUrl ?? card.imageUrl}
                  accessibilityLabel={card.name}
                  compact
                  style={$image}
                />
                <View style={$name}>
                  <Text weight="medium" text={card.name} />
                  {(counts ?? []).map(({ section, count }) => (
                    <Text
                      key={section}
                      size="meta"
                      tone="dim"
                      tx="decks:cardSearch.inSection"
                      txOptions={{ count, section: sectionLabel(section) }}
                    />
                  ))}
                  {!counts ? (
                    <Text
                      size="meta"
                      tone="dim"
                      numberOfLines={detail ? 1 : undefined}
                      text={detail ?? ("scryfallId" in card ? card.typeLine : card.typeLabel)}
                    />
                  ) : null}
                  <CardMetaStrip
                    priceCents={meta?.priceCents}
                    owned={meta?.owned}
                    reserveSpace={reserveCardMetaSpace}
                  />
                  {textExcerpts?.has(card.name) ? (
                    <Text
                      size="meta"
                      tone="dim"
                      numberOfLines={2}
                      text={textExcerpts.get(card.name)}
                    />
                  ) : null}
                  {choosingCommander && "scryfallId" in card ? (
                    <Text size="meta" tone="dim" text={cardColorIdentityLabel(card, card.name)} />
                  ) : null}
                </View>
                {!tapsRows ? (
                  <TextAction
                    style={$add}
                    accessibilityLabel={translate("decks:cardSearch.addCard", { card: card.name })}
                    tx="decks:cardSearch.add"
                    onPress={() => pick(card, index)}
                  />
                ) : null}
                {!tapsRows ? sideAction(card, (to) => pick(card, index, to)) : null}
                {collection?.catalogAction(card)}
              </ResultRow>
            )
          }}
          ListFooterComponent={
            <ResultSlot edge="below">
              {!busy &&
              catalogResults?.length === 0 &&
              !ownedItems?.length &&
              !cachedCandidates?.length ? (
                <Text tx="decks:cardSearch.noResults" />
              ) : null}
              {showOfflineNotice ? (
                <Text
                  size="xxs"
                  tone={offlineSyntax ? undefined : "dim"}
                  tx={
                    offlineSyntax
                      ? "decks:cardSearch.offlineSyntax"
                      : (lookup && magicCards) || (catalogReleased && localCatalog.ready)
                        ? "decks:cardSearch.offlineCardFile"
                        : "decks:cardSearch.offline"
                  }
                />
              ) : null}
              {catalogResults?.length && imageCredit ? (
                <Text size="xxs" style={{ color: theme.colors.textDim }} text={imageCredit} />
              ) : null}
              {catalogStaleDays !== undefined && catalogStaleDays >= 2 ? (
                <Text
                  size="xxs"
                  style={{ color: theme.colors.textDim }}
                  tx="decks:cardSearch.catalogStale"
                  txOptions={{ count: catalogStaleDays }}
                />
              ) : null}
              {searchError ? (
                <RetryableError
                  message={searchError.message}
                  retryAfterMs={searchError.retryAfterMs}
                  testID="retry-card-search"
                  onRetry={() => {
                    setSearchError(undefined)
                    setSearchAttempt((current) => current + 1)
                  }}
                />
              ) : null}
              {message ? <Text accessibilityLiveRegion="polite" text={message} /> : null}
            </ResultSlot>
          }
        />
      </Screen>
      {filtersOpen ? (
        <DialogCard
          visible
          onClose={closeFilters}
          dialogTestID="card-filters-dialog"
          backdropAccessibilityLabel={translate(
            choosingCommander ? "decks:cardSearch.dismissFilters" : "decks:shelf.dismissFilters",
          )}
        >
          <Text preset="subheading" tx="decks:filters.label" />
          <KeyboardAwareScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $filterBody])}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            // why: the dialog keeps its buttons above the keyboard, so a field scrolls clear of those and of the dialog's gap, padding and margin.
            bottomOffset={SUGGESTIONS_BELOW_FIELD + filterActionsHeight + 3 * theme.spacing.lg}
          >
            {collection?.filterExtras}
            {filterSectionGroups.some(({ heading }) => heading.id === COLORS_BEFORE)
              ? null
              : colorSection}
            {filterSectionGroups.map(({ heading, filters }) => [
              heading.id === COLORS_BEFORE ? colorSection : null,
              <View key={heading.id} style={$filterSection}>
                {filters.map((filter, index) => (
                  <CardFilterGroup
                    key={filter.id}
                    game={game}
                    filter={filter}
                    heading={index === 0 ? cardFilterLabel(heading) : undefined}
                    color={sectionColor(heading.id)}
                    options={
                      filter.options === "cards"
                        ? filterOptions(magicCards, cardFilters, filter.id, picked.format)
                        : filter.options === "range"
                          ? NO_OPTIONS
                          : filter.options
                    }
                    optionLabel={stable(`label:${filter.id}`, (option: string) => {
                      const color =
                        filter.id === "manaCost"
                          ? SEARCH_COLORS.find((symbol) => symbol === option)
                          : undefined
                      return color
                        ? colorLabel(color)
                        : cardFilterOptionLabel(game, filter.id, option)
                    })}
                    picked={picked[filter.id] ?? NO_OPTIONS}
                    onChange={stable(`pick:${filter.id}`, (options: readonly string[]) =>
                      changeQuery({ filters: { ...picked, [filter.id]: options } }),
                    )}
                  />
                ))}
              </View>,
            ])}
          </KeyboardAwareScrollView>
          <View
            style={themed($dialogActions)}
            onLayout={(event) => setFilterActionsHeight(event.nativeEvent.layout.height)}
          >
            <Button
              style={themed($dialogButton)}
              tx="decks:cardSearch.clearAll"
              onPress={() => {
                changeQuery({ filters: startingPicked, colors: [] }, startingFilters.colorMatch)
                collection?.onClearFilters?.()
              }}
            />
            <Button
              style={themed($dialogButton)}
              preset="primary"
              tx="common:done"
              onPress={closeFilters}
            />
          </View>
        </DialogCard>
      ) : null}
      {scanning ? (
        <CardScanner
          game={game}
          onGameChange={scansByName ? undefined : onGameChange}
          nameIndex={nameIndex}
          singleton={picksCommander(game, format)}
          copiesInDeck={(name) =>
            // why: in a built deck a list card is only a duplicate once a copy of it is in the deck.
            scanDeck
              ? copiesInPlace(scanDeck.place, name)
              : (commanderCards ?? []).reduce(
                  (total, card) => total + (card.name === name ? card.quantity : 0),
                  0,
                )
          }
          addCards={addScannedCards}
          instantLocalLookup={Boolean(magicCards) || !filtersCards}
          removeCard={onRemove ? removeScannedCard : undefined}
          restoreCard={onRemove && directAdd ? restoreScannedCard : undefined}
          onUpdatePrinting={onRemove && !scansByName ? updateScannedPrinting : undefined}
          onRead={__DEV__ ? recordScanRead : undefined}
          editsLanguage={Boolean(scanDeck)}
          deck={
            scanDeck
              ? {
                  sections,
                  extras: sections
                    .filter((item) => !(item.id === "commander" && picksCommander(game, format)))
                    .map((item) => item.id),
                  extra: scanDeck.extra,
                  onExtra: (extra) => setScanDeck({ ...scanDeck, extra }),
                  moveExtra,
                  replaceTargets: deckReplaceTargets,
                  replaceExtra: directAdd && onRemove ? replaceExtra : undefined,
                }
              : undefined
          }
          onClose={() => {
            const sessionLost: ListEntry[] = []
            for (const scan of deckScans.current.values()) {
              if (scan.lostCards?.length) sessionLost.push(...scan.lostCards)
              if (scan.replacedCard && scan.replacedCardLost) sessionLost.push(scan.replacedCard)
            }
            for (const removed of removedDeckScans.current.values()) {
              if (removed.lostCards?.length) sessionLost.push(...removed.lostCards)
              if (removed.replacedCard && removed.replacedCardRemoved) {
                sessionLost.push(removed.replacedCard)
              }
            }
            const pending = readPendingLostCards()
            const restored = restoreLostCards(
              pending.ok ? [...pending.cards, ...sessionLost] : sessionLost,
            )
            if (pending.ok) {
              persistUnresolvedLostCards(restored.remaining)
            } else if (restored.remaining.length > 0) {
              appendPendingLostCards(restored.remaining)
            }
            if (restored.error) setMessage(restored.error)
            scannedEntries.current.clear()
            scannedEntriesById.current.clear()
            removedScannedEntries.current.clear()
            deckScans.current.clear()
            removedDeckScans.current.clear()
            setScanning(false)
          }}
        />
      ) : null}
      {shownCandidate ? (
        <CardFocusDialog
          key={printingKey(shownCandidate)}
          card={{
            game,
            cardId:
              shownCandidate.scryfallId ??
              shownCandidate.cardId ??
              shownCandidate.printingId ??
              shownCandidate.providerCardId,
            oracleId: shownCandidate.oracleId,
            printingId: collection
              ? (shownCandidate.scryfallId ?? shownCandidate.printingId)
              : undefined,
            setCode: shownCandidate.setCode,
            collectorNumber: shownCandidate.collectorNumber,
            name: shownCandidate.name,
            imageUrl: shownCandidate.imageUrl,
            smallImageUrl: shownCandidate.smallImageUrl,
            quantity: shownCandidate.quantity,
            boardLabel: inDeck(shownCandidate) ? translate("decks:cardSearch.inDeck") : SCRYFALL,
            commanderColor: shownCandidate.commanderColor,
          }}
          details={candidateDetails.details}
          detailsError={candidateError ?? candidateDetails.detailsError}
          detailsRetryAfterMs={candidateDetails.detailsRetryAfterMs}
          onRetryDetails={candidateDetails.retryDetails}
          visible={candidateSheet.visible}
          onClose={() => setCandidate(undefined)}
          onDismissed={candidateSheet.onDismissed}
          showQuantity={false}
          format={format}
          allowBackground={backgroundPairing}
          hasUncommonPrinting={hasUncommonCandidatePrinting(shownCandidate)}
          pricing={collection ? "dim" : "hidden"}
          onBuy={
            collection?.onBuy && shownCandidate
              ? (printing) => collection.onBuy?.(shownCandidate, printing)
              : undefined
          }
          toBuyCount={
            collection?.toBuyCount && shownCandidate
              ? (printing) => collection.toBuyCount?.(shownCandidate, printing) ?? 0
              : undefined
          }
          onSetCommander={choosingCommander ? setCommander : undefined}
          onAdd={
            tilePick
              ? () => {
                  const error = pick(tilePick.card, tilePick.index)
                  if (!error) setCandidate(undefined)
                  return error
                }
              : undefined
          }
        />
      ) : null}
    </>
  )
  return presentation === "screen" ? (
    content
  ) : (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      {content}
    </Modal>
  )
}
const $screen: ViewStyle = { flex: 1 }
const $results: ViewStyle = { flex: 1 }
// why: the list would also put the gap after its header slot when that slot is empty; rows take theirs from $resultGap.
const $resultsContent: ViewStyle = { gap: 0 }
const $resultGap: ThemedStyle<{ gap: number }> = ({ spacing }) => ({ gap: spacing.sm })
const $viewToggle: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $tileImage: ImageStyle = { width: "100%", aspectRatio: 488 / 680 }
const $name: ViewStyle = { flex: 1, minWidth: 0 }
const $image = { width: 38, height: 53 } as const
const $add: ViewStyle = {
  minHeight: 44,
  minWidth: 60,
  justifyContent: "center",
  alignItems: "flex-end",
}
// why: web builds these as plain divs, where alignSelf can't center them.
const $search: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.md,
  gap: spacing.sm,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.md,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $result: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: RESULT_HEIGHT,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})

const $suggestions: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $headerActions: ViewStyle = { flexDirection: "row" }
const $queryRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $catalogLabel: ThemedStyle<TextStyle> = ({ colors, spacing }) => ({
  paddingTop: spacing.md,
  paddingBottom: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $queryWrapper: ViewStyle = { minHeight: 44, maxHeight: 112, alignItems: "center" }
/** why: iOS draws multiline text at the top of its box, so the field hugs its lines (no minimum height) and centers instead, scrolling past the bar's height. */
const $queryInput: TextStyle = { alignSelf: "center", minHeight: 0, maxHeight: 100 }
const $filterBody: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $filterSection: ViewStyle = { gap: 8 }

const $searchHeader: ViewStyle = { paddingBottom: 4 }
const $searchResults: ViewStyle = { paddingTop: 8 }
const $collectionResults: ViewStyle = { paddingTop: 0 }

/** why: the list spaces its rows but not its header or footer, so content beside the rows keeps that gap, and an empty slot adds none. */
function ResultSlot({ edge, children }: { edge: "above" | "below"; children: ReactNode }) {
  const { theme } = useAppTheme()
  if (!Children.toArray(children).length) return null
  const gap = theme.spacing.sm
  return (
    <View style={{ gap, [edge === "above" ? "paddingBottom" : "paddingTop"]: gap }}>
      {children}
    </View>
  )
}
