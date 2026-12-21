import { Share, View } from "react-native"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"
import { ConvexError } from "convex/values"

import CardsRoute from "@/app/cards"
import * as collectionStore from "@/features/collection/collectionStore"
import {
  addCollectionCard,
  buildDeck,
  createBinder,
  listBinders,
  listCollectionEntries,
} from "@/features/collection/collectionStore"
import * as deckOwnership from "@/features/collection/deckOwnership"
import { listToBuy } from "@/features/collection/toBuyStore"
import { OFFLINE_AFTER_MS } from "@/features/connected/boardSyncSignal"
import { clearCardDetails, saveCardDetails } from "@/features/decks/cardDetailsCache"
import { CardSearch } from "@/features/decks/CardSearchScreen"
import { cardDetailsKey } from "@/features/decks/deckCards"
import {
  accountTransferKey,
  loadPersistedTransfer,
  savePersistedTransfer,
} from "@/features/decks/deckTransfer"
import { loadGuestDeck, saveGuestDeck } from "@/features/decks/guestDeck"
import * as localDeckSync from "@/features/decks/localDeckSync"
import { loadMatchSwaps } from "@/features/decks/matchSideboard"
import { loadAccountDraft } from "@/features/decks/savedDeckDrafts"
import { createLocalGame, createNextMatchGame } from "@/features/game/domain"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { syncLocalCards } from "@/features/rules/localCards"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import * as storageUtils from "@/utils/storage"
import { clear as clearStorage } from "@/utils/storage"

import { DeckDetailScreen } from "./DeckDetailScreen"
import { encodeLocalCards } from "../../convex/lib/localCards"
import type { CardPhotoText } from "../../modules/card-text-reader"
import { deckStatsSummary as mockStatsSummary } from "../../test/fixtures/deckStats"

let mockFocused = true
let mockOnText: ((event: { nativeEvent: CardPhotoText }) => void) | undefined
jest.mock("../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../modules/card-text-reader"),
  canReadCardText: true,
  CardTextCamera: (props: { onText: NonNullable<typeof mockOnText> }) => {
    mockOnText = props.onText
    return null
  },
  scanHaptic: jest.fn(),
  prepareScanHaptics: jest.fn(),
}))
jest.mock("@/features/decks/cardTextLayout", () => ({
  cardIsUpsideDown: () => false,
  framedRowsFromCardTop: (photo: CardPhotoText) => photo.lines.map((line) => [line.text]),
  outlinedCardInView: () => undefined,
  framedLineObjectsFromCardBottom: () => [],
  framedLinesFromCardBottom: () => [],
}))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))
jest.mock("@/features/library/LibraryTabs", () => ({ LibraryTabs: () => null }))
jest.mock("@/features/decks/useSeatDeckCards", () => ({
  useSeatDeckCards: (deck: unknown) =>
    deck
      ? [
          { name: "Sol Ring", quantity: 1, section: "main" },
          { name: "Swords to Plowshares", quantity: 1, section: "sideboard" },
        ]
      : [],
}))
const mockCaptureAnalytics = jest.fn()
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: (...args: unknown[]) => mockCaptureAnalytics(...args),
  captureGame: jest.fn(),
}))

const mockDeckSyncState = {
  enabled: false,
  metadata: [] as Array<Record<string, unknown>>,
}
const mockUpdateMetadata = jest.fn()
const mockDiscardMetadataFailure = jest.fn()
const mockReapplyMetadataFailure = jest.fn()
const mockRemoveDeck = jest.fn()
const mockMetadataWriteState = {
  metadata: [] as Array<Record<string, unknown>>,
  pending: [] as Array<Record<string, unknown>>,
  failures: [] as Array<Record<string, unknown>>,
  capacityBlocked: false,
}
jest.mock("@/features/decks/decksSync", () => ({
  isDeckSyncEnabled: () => mockDeckSyncState.enabled,
  useDeckSync: () => ({
    decks: [],
    metadata: mockDeckSyncState.metadata,
    loading: false,
    retry: jest.fn(),
  }),
}))
const mockVersionCacheRefresh = jest.fn()
const mockVersionCacheReadCards = jest.fn()
const mockVersionCacheRecord = jest.fn()
const mockVersionCacheState = {
  versions: [] as Array<Record<string, unknown>>,
  version: undefined as Record<string, unknown> | undefined,
  cards: undefined as Array<Record<string, unknown>> | undefined,
  capacity: undefined as Record<string, unknown> | undefined,
  knownCards: {} as Record<string, unknown>,
}
jest.mock("@/features/decks/deckVersionsCache", () => ({
  isProvisionalVersionId: jest.requireActual("@/features/decks/deckVersionsCache")
    .isProvisionalVersionId,
  cachedCardIdentity: (card: { printingId?: string; name: string }) => card.printingId ?? card.name,
  useDeckVersionCache: () => ({
    ...mockVersionCacheState,
    refresh: mockVersionCacheRefresh,
    readCards: mockVersionCacheReadCards,
    record: mockVersionCacheRecord,
    recordCapacity: jest.fn(),
  }),
}))
jest.mock("@/features/decks/decksSyncWrites", () => ({
  DECK_CONFLICT_REASON: "Deck changed on another device. Choose which version to keep.",
  useDeckMetadataWrites: () => ({
    ...mockMetadataWriteState,
    update: mockUpdateMetadata,
    discardFailure: mockDiscardMetadataFailure,
    reapplyFailure: mockReapplyMetadataFailure,
    remove: mockRemoveDeck,
  }),
}))
const mockVersionCardUpdate = jest.fn()
const mockVersionCardDiscard = jest.fn()
const mockVersionCardReapply = jest.fn()
const mockVersionCreate = jest.fn()
const mockVersionRename = jest.fn()
const mockVersionDelete = jest.fn()
const mockMappedVersion = jest.fn((versionId: string) => versionId)
const mockMappedVersionId = (versionId: string) => {
  const mapped = mockMappedVersion(versionId)
  return mapped === versionId ? undefined : mapped
}
const mockVersionCardWriteState = {
  pending: [] as Array<Record<string, unknown>>,
  failures: [] as Array<Record<string, unknown>>,
  capacityBlocked: false,
}
jest.mock("@/features/decks/decksVersionWrites", () => ({
  ...jest.requireActual("@/features/decks/decksVersionWrites"),
  DECK_VERSION_CONFLICT_REASON:
    "Deck cards changed on another device. Choose which card list to keep.",
  useDeckVersionWrites: () => ({
    ...mockVersionCardWriteState,
    update: mockVersionCardUpdate,
    discardFailure: mockVersionCardDiscard,
    reapplyFailure: mockVersionCardReapply,
    createVersion: mockVersionCreate,
    renameVersion: mockVersionRename,
    deleteVersion: mockVersionDelete,
    mappedVersion: mockMappedVersion,
    mappedVersionId: mockMappedVersionId,
  }),
}))

const mockSaveVersion = jest.fn(async () => "version-main")
const mockSyncVersionWrite = jest.fn<
  Promise<Record<string, unknown>>,
  [{ deckId: string; versionId: string; operationId?: string; expectedRevision: number }]
>(async (args) => ({
  deckId: args.deckId,
  versionId: args.versionId,
  revision: args.expectedRevision + 1,
  versionNumber: 1,
  name: "Main",
  note: "",
  fingerprint: "fp",
  cardCount: 0,
  cardQuantity: 0,
  deleted: false,
  updatedAt: 1,
}))
const mockCreateVersion = jest.fn(async () => "version-new")
const mockUpdateVersion = jest.fn(async () => null)
const mockDeleteVersion = jest.fn(async () => null)
const mockUpdateDeck = jest.fn(async () => null)
const mockArchiveDeck = jest.fn(async () => null)
const mockShareDeck = jest.fn(async () => ({ token: "t".repeat(43) }))
const mockCreatePullList = jest.fn(async () => ({ token: "p".repeat(43), id: "pl-1" }))
const mockUnshareDeck = jest.fn(async () => null)
jest.mock("@/features/auth/config", () => ({
  ...jest.requireActual("@/features/auth/config"),
  readPublicCloudConfig: () => ({
    configured: true,
    value: { inviteOrigin: "https://scryve.example" },
  }),
}))
const mockSearchCards = jest.fn(async () => [])
const mockCardById = jest.fn(async () => ({}))
const mockCatalogCardById = jest.fn(async () => ({
  typeLabel: "Effect Monster",
  text: "When a card or effect is activated that includes an effect that Special Summons a monster: You can discard this card; negate that effect.",
  setCode: "MACR",
  collectorNumber: "036",
  rarity: "secret rare",
}))
const mockPokemonCardByReference = jest.fn(async () => ({
  typeLabel: "Pokemon · Basic · Fighting",
  text: "Punch · 20",
  setCode: "me01",
  collectorNumber: "76",
  rarity: "common",
}))
const queryArgs: Array<Record<string, unknown>> = []
const mockStatsSummaryCalls: unknown[] = []
const mockSetBringingVersion = jest.fn(async () => null)
let mockGames: { page: Array<Record<string, unknown>> } = { page: [] }

const solRing = {
  _id: "card-1",
  _creationTime: 0,
  deckVersionId: "version-main",
  oracleId: "11111111-1111-1111-1111-111111111111",
  scryfallId: "22222222-2222-2222-2222-222222222222",
  name: "Sol Ring",
  imageUrl: "https://cards.scryfall.io/normal/sol-ring.jpg",
  quantity: 1,
  board: "main" as const,
}

const mainVersion = {
  _id: "version-main",
  versionNumber: 1,
  name: "Main",
  note: "The list I actually sleeve",
  cardCount: 1,
  cardQuantity: 1,
  createdAt: 0,
  updatedAt: 0,
  record: { games: 4, wins: 3, losses: 1, draws: 0, unknown: 0 },
}

const sideboardVersion = {
  _id: "version-sideboard",
  versionNumber: 2,
  name: "vs Control",
  note: undefined,
  cardCount: 1,
  cardQuantity: 1,
  createdAt: 0,
  updatedAt: 0,
  record: { games: 0, wins: 0, losses: 0, draws: 0, unknown: 0 },
}

const loadedDetail = {
  deck: {
    _id: "deck-1",
    deckKey: "deck-key",
    name: "Existing Deck",
    format: "commander",
    game: "mtg",
    note: "Ramp into big spells",
  },
  versions: [mainVersion, sideboardVersion],
  version: mainVersion,
  cards: [solRing],
  capacity: { used: 2, limit: 5, premium: true, canCreate: true },
  record: {
    games: 6,
    wins: 3,
    losses: 3,
    draws: 0,
    unknown: 0,
    connected: { games: { total: 6, wins: 3, losses: 3, draws: 0, unknown: 0 } },
    manual: {
      matches: { total: 2, wins: 1, losses: 1, draws: 0, unknown: 0 },
      games: { total: 3, wins: 2, losses: 1, draws: 0, unknown: 0 },
    },
  },
  analyticsLocked: false,
}

const cachedMetadata = {
  id: "metadata-1",
  deckId: "deck-1",
  revision: 4,
  name: "Existing Deck",
  format: "commander",
  game: "mtg",
  note: "Ramp into big spells",
  deleted: false,
  createdAt: 0,
  updatedAt: 1,
}

const mockDetail = {
  value: loadedDetail as Record<string, unknown> | undefined,
  error: undefined as Error | undefined,
}

const mockConnectionState: {
  isWebSocketConnected: boolean
  hasEverConnected?: boolean
  connectionRetries?: number
} = { isWebSocketConnected: true }

let mockConvexClient: { query: jest.Mock } | undefined
jest.mock("convex/react", () => ({
  useConvex: () => mockConvexClient,
  useConvexConnectionState: () => mockConnectionState,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: jest.fn() }),
  useQuery: (reference: string, args: Record<string, unknown> | "skip") => {
    if (reference === "deckStats.summary") {
      mockStatsSummaryCalls.push(args)
      return args === "skip" ? undefined : mockStatsSummary
    }
    if (reference === "integrationManifest.list") return undefined
    if (reference === "decks.capacity") return args === "skip" ? undefined : { premium: true }
    if (args === "skip") return undefined
    if (reference === "decks.statsForKey") {
      const record = mockDetail.value?.record as typeof loadedDetail.record | undefined
      return record
        ? {
            all: {
              ...record,
              manualMatches: record.manual.matches,
              manualGames: record.manual.games,
              connectedMatches: undefined,
            },
            fingerprints: [],
          }
        : undefined
    }
    if (reference === "deckStats.games") return mockGames
    if (reference === "deckSuggestions.pendingCount") return 0
    queryArgs.push(args)
    if (mockDetail.error) throw mockDetail.error
    return mockDetail.value
  },
  useMutation: (reference: string) => {
    if (reference === "decks.saveVersion") return mockSaveVersion
    if (reference === "decks.syncVersionWrite") return mockSyncVersionWrite
    if (reference === "decks.createVersion") return mockCreateVersion
    if (reference === "decks.updateVersion") return mockUpdateVersion
    if (reference === "decks.deleteVersion") return mockDeleteVersion
    if (reference === "decks.update") return mockUpdateDeck
    if (reference === "decks.setBringingVersion") return mockSetBringingVersion
    if (reference === "decks.share") return mockShareDeck
    if (reference === "decks.unshare") return mockUnshareDeck
    if (reference === "pullLists.create") return mockCreatePullList
    return mockArchiveDeck
  },
  useAction: (reference: string) => {
    if (reference === "cards.search") return mockSearchCards
    if (reference === "cards.byCatalogId") return mockCatalogCardById
    if (reference === "cards.byPokemonReference") return mockPokemonCardByReference
    return mockCardById
  },
}))

const mockStatsPush = jest.fn()
jest.mock("expo-router", () => ({
  router: {
    push: (...args: unknown[]) => mockStatsPush(...args),
    back: jest.fn(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => ({ deckId: "deck-1", game: "mtg" }),
  useFocusEffect: (callback: () => void) =>
    require("react").useEffect(() => {
      if (mockFocused) return callback()
    }, [callback, mockFocused]),
}))

jest.mock("../../convex/_generated/api", () => ({
  api: {
    decks: {
      detail: "decks.detail",
      listMine: "decks.listMine",
      readVersion: "decks.readVersion",
      statsForKey: "decks.statsForKey",
      capacity: "decks.capacity",
      saveVersion: "decks.saveVersion",
      syncVersionWrite: "decks.syncVersionWrite",
      createVersion: "decks.createVersion",
      updateVersion: "decks.updateVersion",
      deleteVersion: "decks.deleteVersion",
      update: "decks.update",
      archive: "decks.archive",
      setBringingVersion: "decks.setBringingVersion",
      share: "decks.share",
      unshare: "decks.unshare",
    },
    deckStats: { games: "deckStats.games", summary: "deckStats.summary" },
    deckSuggestions: { pendingCount: "deckSuggestions.pendingCount" },
    pullLists: { create: "pullLists.create" },
    integrationManifest: { list: "integrationManifest.list" },
    cards: {
      search: "cards.search",
      byId: "cards.byId",
      byCatalogId: "cards.byCatalogId",
      byPokemonReference: "cards.byPokemonReference",
    },
  },
}))

function openVersions(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-versions"))
}

function changeCopies(
  view: ReturnType<typeof render>,
  card: string,
  step: "increment" | "decrement",
) {
  fireEvent.press(view.getByLabelText(new RegExp(`^\\d+× ${card}`)))
  fireEvent.press(view.getByTestId(`card-focus-${step}`))
  const close = view.queryAllByTestId("card-focus-close")
  if (close[0]) fireEvent.press(close[0])
}

function renderDetail(access?: Parameters<typeof DeckDetailScreen>[0]["access"]) {
  return render(
    <ThemeProvider initialContext="light">
      <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
    </ThemeProvider>,
  )
}

function renderDetailWithCards(access?: Parameters<typeof DeckDetailScreen>[0]["access"]) {
  return render(
    <ThemeProvider initialContext="light">
      <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
      <CardsRoute />
    </ThemeProvider>,
  )
}

describe("DeckDetailScreen", () => {
  const offlineAccess = {
    ready: true,
    loading: false,
    signedIn: true,
    ownerId: "owner-a",
    request: jest.fn(),
  } as Parameters<typeof DeckDetailScreen>[0]["access"]

  beforeEach(() => {
    clearStorage()
    clearCardDetails()
    mockFocused = true
    jest.clearAllMocks()
    queryArgs.length = 0
    mockStatsSummaryCalls.length = 0
    mockDetail.value = {
      ...loadedDetail,
      version: mainVersion,
      capacity: { used: 2, limit: 5, premium: true, canCreate: true },
    }
    mockDetail.error = undefined
    mockGames = { page: [] }
    mockDeckSyncState.enabled = false
    mockDeckSyncState.metadata = []
    mockVersionCacheState.versions = []
    mockVersionCacheState.version = undefined
    mockVersionCacheState.cards = undefined
    mockMetadataWriteState.metadata = []
    mockMetadataWriteState.pending = []
    mockMetadataWriteState.failures = []
    mockMetadataWriteState.capacityBlocked = false
    mockVersionCardWriteState.pending = []
    mockVersionCardWriteState.failures = []
    mockVersionCardWriteState.capacityBlocked = false
    mockVersionCacheState.capacity = undefined
    mockVersionCacheState.knownCards = {}
    mockConnectionState.isWebSocketConnected = true
    mockConnectionState.hasEverConnected = undefined
    mockConnectionState.connectionRetries = undefined
    mockVersionCardUpdate.mockClear()
    mockVersionCacheRefresh.mockClear()
    mockVersionCacheReadCards.mockReset()
    mockVersionCacheRecord.mockClear()
    mockConvexClient = undefined
    mockSyncVersionWrite.mockReset()
    mockSyncVersionWrite.mockImplementation(
      async (args: { deckId: string; versionId: string; expectedRevision: number }) => ({
        deckId: args.deckId,
        versionId: args.versionId,
        revision: args.expectedRevision + 1,
        versionNumber: 1,
        name: "Main",
        note: "",
        fingerprint: "fp",
        cardCount: 0,
        cardQuantity: 0,
        deleted: false,
        updatedAt: 1,
      }),
    )
    mockMappedVersion.mockImplementation((versionId: string) => versionId)
  })

  afterEach(() => {
    mockMappedVersion.mockImplementation((versionId: string) => versionId)
  })

  it("queues an offline commander swap with its pinned version revision", async () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockConnectionState.isWebSocketConnected = false
    mockDetail.value = undefined
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 7,
      versionNumber: 1,
      name: "Main",
      cardCount: 2,
      cardQuantity: 2,
      deleted: false,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [
      { ...solRing, name: "Sai", scryfallId: "sai", oracleId: "sai-oracle", board: "commander" },
      {
        ...solRing,
        name: "Talrand",
        scryfallId: "talrand",
        oracleId: "talrand-oracle",
        board: "main",
      },
    ]
    saveCardDetails({
      sai: { commanderEligibility: "eligible", commanderLegality: "legal", colorIdentity: "U" },
      talrand: { commanderEligibility: "eligible", commanderLegality: "legal", colorIdentity: "U" },
    })
    const view = renderDetail(offlineAccess)
    fireEvent.press(view.getByTestId("choose-commander"))
    fireEvent.press(view.getByLabelText("Preview Talrand as commander"))
    await waitFor(() => expect(view.getByTestId("set-commander")).toBeEnabled())
    fireEvent.press(view.getByTestId("set-commander"))
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-main",
      expect.arrayContaining([
        expect.objectContaining({ name: "Sai", quantity: 1, section: "main", board: "main" }),
        expect.objectContaining({
          name: "Talrand",
          quantity: 1,
          section: "commander",
          board: "commander",
        }),
      ]),
      7,
    )
    expect(mockSaveVersion).not.toHaveBeenCalled()
    expect(mockCardById).not.toHaveBeenCalled()
  })

  it("saves a changed commander color when the card and quantity stay the same", async () => {
    mockDetail.value = {
      ...loadedDetail,
      cards: [{ ...solRing, name: "The Prismatic Piper", board: "commander", commanderColor: "U" }],
    }
    saveCardDetails({
      [solRing.scryfallId]: {
        commanderEligibility: "color-choice",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "",
        commanderRulesUpdatedAt: new Date().toISOString(),
      },
    })
    const view = renderDetail()
    fireEvent.press(view.getByLabelText(/^1× The Prismatic Piper/))
    await waitFor(() => expect(view.getByTestId("set-commander")).toBeEnabled())
    fireEvent.press(view.getByTestId("commander-color"))
    fireEvent.press(view.getByTestId("commander-color-option-G"))
    fireEvent.press(view.getByTestId("set-commander"))
    expect(view.getByTestId("save-version-button")).toBeEnabled()
    fireEvent.press(view.getByTestId("save-version-button"))
    await waitFor(() =>
      expect(mockSaveVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          cards: [
            expect.objectContaining({
              name: "The Prismatic Piper",
              quantity: 1,
              commanderColor: "G",
            }),
          ],
        }),
      ),
    )
  })

  it("renders cached version contents offline and queues durable card edits on save", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    expect(view.getByLabelText(/^1× Sol Ring/)).toBeTruthy()
    expect(view.queryByText("Card list unavailable offline.")).toBeNull()
    expect(view.getByTestId("deck-add-cards")).toBeDisabled()
    expect(
      view.getByText("No offline cards yet. Open cards online and they'll be available here."),
    ).toBeTruthy()
    changeCopies(view, "Sol Ring", "increment")
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-main",
      [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      2,
    )
    expect(mockSaveVersion).not.toHaveBeenCalled()
  })

  it("opens the cached card detail while offline", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    const view = renderDetail(offlineAccess)

    expect(view.queryByTestId("card-focus-dialog")).toBeNull()
    fireEvent.press(view.getByTestId("deck-card-row-main:22222222-2222-2222-2222-222222222222"))
    expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
    expect(within(view.getByTestId("card-focus-dialog")).getByText("Sol Ring")).toBeTruthy()
    expect(view.getByText("You're offline. Showing saved card info.")).toBeTruthy()
    expect(mockCardById).not.toHaveBeenCalled()
  })

  it("keeps a pending card write scoped to the selected version across a switch", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    const cached = (overrides: Record<string, unknown>) => ({
      deckId: "deck-1",
      revision: 1,
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 2,
      ...overrides,
    })
    const cachedVersions = [
      cached({ versionId: "version-main", versionNumber: 1, name: "Main" }),
      cached({
        versionId: "version-sideboard",
        versionNumber: 2,
        name: "vs Control",
        note: "More removal",
      }),
    ]
    mockVersionCacheState.versions = cachedVersions
    mockVersionCacheState.version = cachedVersions[0]
    mockVersionCacheState.cards = [solRing]
    mockVersionCardWriteState.pending = [
      {
        schemaVersion: 1,
        ownerId: "owner-a",
        deckId: "deck-1",
        versionId: "version-main",
        operationId: "queued-cards",
        expectedRevision: 5,
        cards: [{ name: "Sol Ring", quantity: 2 }],
        queuedAt: 1,
        attempts: 0,
        op: "cards",
      },
    ]
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>
    )
    const view = render(screen())

    expect(view.getByLabelText(/^2× Sol Ring/)).toBeTruthy()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-version-sideboard"))

    mockVersionCacheState.version = cachedVersions[1]
    mockVersionCacheState.cards = [
      { ...solRing, name: "Counterspell", deckVersionId: "version-sideboard" },
    ]
    view.rerender(screen())

    expect(view.getByText("Counterspell")).toBeTruthy()
    expect(view.queryByText("Sol Ring")).toBeNull()

    changeCopies(view, "Counterspell", "increment")
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-sideboard",
      [expect.objectContaining({ name: "Counterspell", quantity: 2 })],
      1,
    )
    expect(mockSaveVersion).not.toHaveBeenCalled()
  })

  it("distinguishes uncached versions from cached empty decks offline", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]

    mockVersionCacheState.version = undefined
    mockVersionCacheState.versions = []
    const uncached = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    expect(uncached.getByText("Card list unavailable offline.")).toBeTruthy()
    uncached.unmount()

    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-empty",
      revision: 1,
      versionNumber: 2,
      name: "Empty",
      note: "",
      fingerprint: "f2",
      cardCount: 0,
      cardQuantity: 0,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = []
    const empty = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    expect(empty.getByText("No cards yet. Add your first card below.")).toBeTruthy()
    expect(empty.queryByText("Card list unavailable offline.")).toBeNull()
  })

  it.each([
    ["while the first connection is still opening", false, false, 0, "Loading cards…"],
    ["while connected and the deck is still loading", true, true, 0, "Loading cards…"],
    ["after the first connection attempt fails", false, false, 1, "Card list unavailable offline."],
    ["after a connection drops", false, true, 0, "Card list unavailable offline."],
  ])(
    "shows the uncached card list %s",
    (_, isWebSocketConnected, hasEverConnected, connectionRetries, expected) => {
      mockDeckSyncState.enabled = true
      mockDeckSyncState.metadata = [cachedMetadata]
      mockMetadataWriteState.metadata = [cachedMetadata]
      mockDetail.value = undefined
      mockVersionCacheState.version = undefined
      mockVersionCacheState.versions = []
      Object.assign(mockConnectionState, {
        isWebSocketConnected,
        hasEverConnected,
        connectionRetries,
      })
      const view = render(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen
            deckId="deck-1"
            onBack={jest.fn()}
            access={{
              ready: true,
              loading: false,
              signedIn: true,
              ownerId: "owner-a",
              request: jest.fn(),
            }}
          />
        </ThemeProvider>,
      )
      expect(view.getByText(expected)).toBeTruthy()
      expect(view.getByTestId("deck-add-cards")).toBeDisabled()
    },
  )

  it("keeps an offline edit of an older cached version tied to that version", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    const main = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    const newer = { ...main, versionId: "version-sideboard", versionNumber: 2, name: "vs Control" }
    mockVersionCacheState.versions = [main, newer]
    mockVersionCacheState.version = newer
    mockVersionCacheState.cards = [{ ...solRing, deckVersionId: "version-sideboard" }]
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>
    )
    const view = render(screen())
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-version-main"))
    mockVersionCacheState.version = main
    mockVersionCacheState.cards = [solRing]
    view.rerender(screen())
    changeCopies(view, "Sol Ring", "increment")
    view.unmount()

    expect(loadAccountDraft("owner-a", "deck-1")).toMatchObject({
      versionId: "version-main",
      pinned: { versionId: "version-main" },
    })
  })

  it("keeps a valid cached-origin edit when live detail arrives without auto-saving", async () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [{ ...solRing, name: "Stale Snapshot" }]
    const screen = (ready: boolean) => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{ ready, loading: false, signedIn: true, ownerId: "owner-a", request: jest.fn() }}
        />
      </ThemeProvider>
    )
    const view = render(screen(false))
    expect(view.queryByTestId("deck-draft-bar")).toBeNull()
    changeCopies(view, "Stale Snapshot", "increment")

    mockDetail.value = loadedDetail
    view.rerender(screen(true))

    expect(view.getByLabelText(/^2× Stale Snapshot/)).toBeTruthy()
    expect(view.getByText("1 change")).toBeTruthy()
    expect(mockSaveVersion).not.toHaveBeenCalled()
    expect(mockVersionCardUpdate).not.toHaveBeenCalled()
  })

  it("re-seeds an uncached offline edit on reconnect without auto-dirtying or empty-saving, then adds on top", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockVersionCacheState.version = undefined
    mockVersionCacheState.versions = []
    mockVersionCacheState.cards = undefined
    const screen = (ready: boolean) => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{ ready, loading: false, signedIn: true, ownerId: "owner-a", request: jest.fn() }}
        />
        <CardsRoute />
      </ThemeProvider>
    )
    const view = render(screen(false))
    expect(view.queryByTestId("deck-draft-bar")).toBeNull()

    mockDetail.value = loadedDetail
    view.rerender(screen(true))

    expect(view.getByLabelText(/^1× Sol Ring/)).toBeTruthy()
    expect(view.queryByTestId("deck-draft-bar")).toBeNull()
    expect(mockSaveVersion).not.toHaveBeenCalled()

    const add = view.UNSAFE_getByType(CardSearch).props.onAdd
    act(() => {
      expect(
        add({ name: "Arcane Signet", scryfallId: "arcane-signet", quantity: 1, board: "main" }),
      ).toBeUndefined()
      expect(
        add({ name: "Mind Stone", scryfallId: "mind-stone", quantity: 1, board: "main" }),
      ).toBeUndefined()
    })
    fireEvent.press(view.getByTestId("save-version-button"))

    const queued = mockVersionCardUpdate.mock.calls[0][2] as Array<Record<string, unknown>>
    expect(queued.map((card) => card.name)).toEqual(["Sol Ring", "Arcane Signet", "Mind Stone"])
  })

  it("adds an offline cache-known card through the offline search results", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    const mindStone = {
      _id: "card-mindstone",
      _creationTime: 0,
      deckVersionId: "version-sideboard",
      game: "mtg",
      cardId: "catalog-333",
      printingId: "printing-333",
      identityNamespace: "scryfall-oracle",
      name: "Mind Stone",
      quantity: 2,
      section: "sideboard",
    }
    mockVersionCacheState.knownCards = {
      "printing-333": { game: "mtg", card: mindStone },
    }
    const view = renderDetailWithCards(offlineAccess)

    expect(view.getByTestId("deck-add-cards")).toBeEnabled()
    expect(
      view.queryByText("No offline cards yet. Open cards online and they'll be available here."),
    ).toBeNull()
    fireEvent.press(view.getByTestId("deck-add-cards"))
    fireEvent.changeText(view.getByTestId("card-search-input"), "Mind")
    const added = view.getByLabelText("Add Mind Stone to deck")
    fireEvent.press(added)
    expect(view.getByText("Added Mind Stone.")).toBeTruthy()
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-main",
      expect.arrayContaining([expect.objectContaining({ name: "Mind Stone" })]),
      2,
    )
    const queued = mockVersionCardUpdate.mock.calls[0][2] as Array<Record<string, unknown>>
    expect(queued.map((card) => card.name)).toContain("Mind Stone")
    expect(queued.find((card) => card.name === "Mind Stone")).toMatchObject({
      printingId: "printing-333",
      game: "mtg",
      section: "main",
    })
  })

  it("keeps another game system's cached cards out of the offline add candidates", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    mockVersionCacheState.knownCards = {
      "printing-ygo": {
        game: "ygo",
        card: {
          _id: "card-ash",
          _creationTime: 0,
          deckVersionId: "version-ygo",
          game: "ygo",
          cardId: "14558127",
          printingId: "14558127",
          name: "Ash Blossom & Joyous Spring",
          quantity: 3,
          section: "main",
        },
      },
    }
    const view = renderDetail(offlineAccess)

    expect(view.getByTestId("deck-add-cards")).toBeDisabled()
    expect(
      view.getByText("No offline cards yet. Open cards online and they'll be available here."),
    ).toBeTruthy()
  })

  it("offers cached-candidate search on warm disconnect after detail loads", () => {
    jest.useFakeTimers()
    try {
      mockDeckSyncState.enabled = true
      mockDeckSyncState.metadata = [cachedMetadata]
      mockMetadataWriteState.metadata = [cachedMetadata]
      mockDetail.value = {
        ...loadedDetail,
        version: mainVersion,
        capacity: { used: 2, limit: 5, premium: true, canCreate: true },
      }
      mockConnectionState.isWebSocketConnected = false
      mockVersionCacheState.knownCards = {
        "printing-333": {
          game: "mtg",
          card: {
            _id: "card-mindstone",
            _creationTime: 0,
            deckVersionId: "version-sideboard",
            game: "mtg",
            cardId: "catalog-333",
            printingId: "printing-333",
            identityNamespace: "scryfall-oracle",
            name: "Mind Stone",
            quantity: 2,
            section: "sideboard",
          },
        },
      }
      const view = renderDetailWithCards(offlineAccess)

      fireEvent.press(view.getByTestId("deck-add-cards"))
      act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS))
      expect(view.getByText("You’re offline. Searching cards already in your decks.")).toBeTruthy()
      fireEvent.changeText(view.getByTestId("card-search-input"), "Mind")
      expect(view.getByLabelText("Add Mind Stone to deck")).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  it("keeps a /cards add that lands while a save is in flight as one new change", async () => {
    let finishSave = () => {}
    mockSaveVersion.mockImplementationOnce(
      () => new Promise((resolve) => (finishSave = () => resolve("version-main"))),
    )
    const saved = (quantity: number) => ({
      deckId: "deck-1",
      versionId: "version-main",
      cards: [expect.objectContaining({ name: "Sol Ring", quantity })],
    })
    const view = renderDetailWithCards()
    fireEvent.changeText(view.getByTestId("card-search-input"), "Sol")
    fireEvent.press(view.getByLabelText("Add another Sol Ring"))
    expect(view.getByText("1 change")).toBeTruthy()

    fireEvent.press(view.getByTestId("save-version-button"))
    fireEvent.press(view.getByLabelText("Add another Sol Ring"))
    await act(async () => finishSave())

    expect(mockSaveVersion).toHaveBeenCalledWith(saved(2))
    expect(view.getByText("1 change")).toBeTruthy()
    fireEvent.press(view.getByTestId("save-version-button"))
    await waitFor(() => expect(mockSaveVersion).toHaveBeenCalledTimes(2))
    expect(mockSaveVersion).toHaveBeenLastCalledWith(saved(3))
  })

  it("records stats again when the screen regains focus", () => {
    const view = renderDetail()
    expect(mockCaptureAnalytics).toHaveBeenCalledTimes(1)
    mockFocused = false
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    expect(mockCaptureAnalytics).toHaveBeenCalledTimes(1)
    mockFocused = true
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    expect(mockCaptureAnalytics).toHaveBeenCalledTimes(2)
    expect(mockCaptureAnalytics).toHaveBeenLastCalledWith("stats_viewed", { surface: "deck" })
  })

  it("keeps the deck shell through auth refresh without querying private data", () => {
    const request = jest.fn()
    const detail = (ready: boolean) => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          summary={{ name: "Existing Deck", game: "mtg", format: "commander" }}
          access={{ ready, loading: !ready, ownerId: "owner-a", request }}
        />
      </ThemeProvider>
    )
    const view = render(detail(false))
    expect(view.getByText("Existing Deck")).toBeTruthy()
    expect(queryArgs).toHaveLength(0)
    expect(view.queryByTestId("start-game")).toBeNull()
    view.rerender(detail(true))
    expect(view.getByTestId("start-game")).toBeTruthy()
    queryArgs.length = 0
    view.rerender(detail(false))
    expect(queryArgs).toHaveLength(0)
    expect(view.queryByTestId("start-game")).toBeNull()
    view.rerender(detail(true))
    expect(view.getByTestId("start-game")).toBeTruthy()
    expect(request).not.toHaveBeenCalled()
  })

  it("edits cached metadata offline and ignores rapid duplicate submits", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    const request = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{ ready: false, loading: false, signedIn: true, ownerId: "owner-a", request }}
        />
      </ThemeProvider>,
    )

    expect(view.getByText("Card list unavailable offline.")).toBeTruthy()
    expect(view.queryByText(/0 cards/)).toBeNull()
    expect(view.getByTestId("deck-add-cards")).toBeDisabled()
    fireEvent.changeText(view.getByTestId("deck-note-input"), "Keep this draft")
    const saveNote = view.getByTestId("save-version-button")
    act(() => {
      fireEvent.press(saveNote)
      fireEvent.press(saveNote)
    })

    expect(mockUpdateMetadata).toHaveBeenCalledWith("deck-1", { note: "Keep this draft" }, 4)
    expect(mockUpdateMetadata).toHaveBeenCalledTimes(1)
    expect(mockSaveVersion).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("deck-settings-button"))
    fireEvent.press(view.getByTestId("deck-action-details"))
    fireEvent.changeText(view.getByTestId("deck-name-input"), "Offline rename")
    const saveSettings = view.getByTestId("deck-settings-save")
    act(() => {
      fireEvent.press(saveSettings)
      fireEvent.press(saveSettings)
    })
    expect(mockUpdateMetadata).toHaveBeenLastCalledWith(
      "deck-1",
      {
        name: "Offline rename",
        format: "commander",
      },
      4,
    )
    expect(mockUpdateMetadata).toHaveBeenCalledTimes(2)
  })

  it("explains when the saved-edit queue has paused sync", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockMetadataWriteState.pending = [{ deckId: "deck-1" }]
    mockMetadataWriteState.capacityBlocked = true
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("deck-settings-button"))
    expect(view.getByTestId("deck-save-status")).toHaveTextContent(
      "Sync paused. Resolve a saved local edit to continue.",
    )
  })

  it("shows the latest failed metadata snapshot with explicit recovery actions", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockMetadataWriteState.pending = [{ deckId: "deck-1" }]
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>
    )
    const view = render(screen())

    fireEvent.changeText(view.getByTestId("deck-note-input"), "Unsent draft")
    mockMetadataWriteState.failures = [
      {
        failedAt: 2,
        reason: "Deck changed on another device. Choose which version to keep.",
        action: {
          operationId: "failed-edit",
          deckId: "deck-1",
          expectedRevision: 3,
          name: "Offline rename",
          format: "modern",
          game: "mtg",
          note: "Saved offline note",
        },
      },
    ]
    view.rerender(screen())

    expect(view.getByTestId("deck-note-input").props.value).toBe("Unsent draft")
    expect(view.queryByText(/CONVEX/)).toBeNull()
    fireEvent.press(view.getByText("Review changes"))
    expect(view.getByText("Account")).toBeTruthy()
    expect(view.getByText("This device")).toBeTruthy()
    expect(within(view.getByTestId("deck-sync-conflict")).getByText("Existing Deck")).toBeTruthy()
    expect(view.getByText("Offline rename")).toBeTruthy()
    expect(view.getByText("Modern")).toBeTruthy()
    expect(view.getByText("Saved offline note")).toBeTruthy()
    fireEvent.press(view.getByText("Later"))
    expect(mockDiscardMetadataFailure).not.toHaveBeenCalled()
    expect(mockReapplyMetadataFailure).not.toHaveBeenCalled()
    expect(view.getByTestId("deck-note-input").props.value).toBe("Unsent draft")
    fireEvent.press(view.getByText("Review changes"))
    fireEvent.press(view.getByText("Keep mine"))
    fireEvent.press(view.getByText("Review changes"))
    fireEvent.press(view.getByTestId("discard-deck-metadata"))
    expect(mockReapplyMetadataFailure).toHaveBeenCalledWith("failed-edit")
    expect(mockDiscardMetadataFailure).toHaveBeenCalledWith("failed-edit")
  })

  it("opens a requested review after failures load and lets it stay closed", () => {
    mockDeckSyncState.enabled = true
    mockMetadataWriteState.metadata = [cachedMetadata]
    const screen = () => (
      <ThemeProvider initialContext="dark">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          reviewChanges
          access={{ ready: true, loading: false, ownerId: "owner-a", request: jest.fn() }}
        />
      </ThemeProvider>
    )
    const view = render(screen())
    expect(view.queryByTestId("deck-sync-conflict")).toBeNull()
    mockMetadataWriteState.failures = [
      {
        failedAt: 1,
        reason: "Deck changed on another device. Choose which version to keep.",
        action: { ...cachedMetadata, name: "Local rename", operationId: "review-request" },
      },
    ]
    view.rerender(screen())
    expect(view.getByTestId("deck-sync-conflict")).toBeTruthy()
    fireEvent.press(view.getByText("Later"))
    view.rerender(screen())
    expect(view.queryByTestId("deck-sync-conflict")).toBeNull()
    expect(mockDiscardMetadataFailure).not.toHaveBeenCalled()
  })

  it("offers keep mine and keep account for a conflicted saved card list", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 2,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>
    )
    const view = render(screen())
    mockVersionCardWriteState.failures = [
      {
        failedAt: 2,
        reason: "Deck cards changed on another device. Choose which card list to keep.",
        action: {
          operationId: "card-conflict",
          deckId: "deck-1",
          versionId: "version-main",
          expectedRevision: 2,
          cards: [{ name: "Sol Ring", quantity: 2 }],
          queuedAt: 1,
        },
      },
    ]
    view.rerender(screen())

    fireEvent.press(view.getByText("Review changes"))
    expect(view.getByTestId("version-sync-conflict")).toBeTruthy()
    expect(view.getByText("Keep which card list?")).toBeTruthy()
    expect(view.getByText("2 cards · 1 entries")).toBeTruthy()
    expect(view.getByText("Account copy: 2 cards · 1 entries · revision 2")).toBeTruthy()
    expect(view.getByText(/Your edits are still saved on this device/)).toBeTruthy()
    fireEvent.press(view.getByText("Later"))
    expect(mockVersionCardReapply).not.toHaveBeenCalled()
    expect(mockVersionCardDiscard).not.toHaveBeenCalled()
    fireEvent.press(view.getByText("Review changes"))
    fireEvent.press(view.getByText("Keep mine"))
    fireEvent.press(view.getByText("Review changes"))
    fireEvent.press(view.getByTestId("discard-version-cards"))
    expect(mockVersionCardReapply).toHaveBeenCalledWith("card-conflict")
    expect(mockVersionCardDiscard).toHaveBeenCalledWith("card-conflict")
  })

  it("shows authoritative or explicit-uncached state after Keep account copy and restart", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 3,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f3",
      cardCount: 2,
      cardQuantity: 4,
      deleted: false,
      updatedAt: 3,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [{ ...solRing, quantity: 2, name: "Counterspell" }]
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: false,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>
    )
    const view = render(screen())
    mockVersionCardWriteState.failures = []
    mockVersionCacheState.version = { ...mockVersionCacheState.version!, revision: 4 }
    mockVersionCacheState.cards = undefined
    view.rerender(screen())

    expect(view.getByText("Card list unavailable offline.")).toBeTruthy()
    expect(view.queryByText("Counterspell")).toBeNull()
  })

  it("shows a readable reason for a non-conflict failure", () => {
    mockDeckSyncState.enabled = true
    mockMetadataWriteState.failures = [
      {
        failedAt: 1,
        reason: "This format is not available",
        action: { ...cachedMetadata, operationId: "rejected-edit" },
      },
    ]
    const view = renderDetail({
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    })
    fireEvent.press(view.getByText("Review changes"))
    expect(view.getByText("This format is not available")).toBeTruthy()
    expect(view.queryByText("Account")).toBeNull()
    fireEvent.press(view.getByText("Discard local edit"))
    expect(mockDiscardMetadataFailure).toHaveBeenCalledWith("rejected-edit")
  })

  it("keeps a failed edit inspectable when the remote deck was deleted", () => {
    const tombstone = { ...cachedMetadata, revision: 6, deleted: true }
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [tombstone]
    mockMetadataWriteState.metadata = [tombstone]
    mockMetadataWriteState.failures = [
      {
        failedAt: 3,
        reason: "Deck was deleted",
        action: {
          operationId: "deleted-edit",
          deckId: "deck-1",
          expectedRevision: 5,
          name: "Private draft",
          format: "commander",
          game: "mtg",
          note: "Still recoverable",
        },
      },
    ]
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: true,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    expect(queryArgs).toHaveLength(0)
    fireEvent.press(view.getByText("Review changes"))
    expect(view.getByText("Name: Private draft")).toBeTruthy()
    expect(view.getByText("Note: Still recoverable")).toBeTruthy()
    expect(view.getByText("Retry sync")).toBeDisabled()
    expect(view.getByTestId("deck-settings-button")).toBeDisabled()
    expect(view.getByTestId("deck-add-cards")).toBeDisabled()
    expect(view.getByTestId("deck-note-input").props.editable).toBe(false)
    fireEvent.press(view.getByTestId("discard-deck-metadata"))
    expect(mockDiscardMetadataFailure).toHaveBeenCalledWith("deleted-edit")
  })

  it("says the deck is gone when another device deleted or moved it", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [{ ...cachedMetadata, revision: 6, deleted: true }]
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={{
            ready: true,
            loading: false,
            signedIn: true,
            ownerId: "owner-a",
            request: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    expect(view.getByText("This deck may have been deleted.")).toBeTruthy()
    expect(view.queryByTestId("start-game")).toBeNull()
  })

  it("keeps same-name Pokemon reprints distinct when only original references identify them", () => {
    expect(
      cardDetailsKey(
        { game: "pokemon", name: "Pikachu", originalReference: "MEG 76", quantity: 1 },
        "pokemon",
      ),
    ).not.toBe(
      cardDetailsKey(
        { game: "pokemon", name: "Pikachu", originalReference: "SVI 62", quantity: 1 },
        "pokemon",
      ),
    )
  })

  describe("Play", () => {
    it("lists versions to bring with their records, latest picked until one is chosen", async () => {
      const view = renderDetail()
      fireEvent.press(view.getByTestId("deck-version-button"))
      const main = view.getByTestId("bring-version-version-main")
      const side = view.getByTestId("bring-version-version-sideboard")
      expect(within(main).getByText("Version 1")).toBeTruthy()
      expect(within(main).getByText("3-1")).toBeTruthy()
      expect(within(side).getByText("Version 2 · vs Control")).toBeTruthy()
      expect(within(side).getByText("0-0")).toBeTruthy()
      expect(side).toBeChecked()
      expect(main).not.toBeChecked()

      fireEvent.press(main)
      await waitFor(() =>
        expect(mockSetBringingVersion).toHaveBeenCalledWith({
          deckId: "deck-1",
          versionId: "version-main",
        }),
      )
    })

    it("marks the version the account brings and counts its manual results", () => {
      mockDetail.value = {
        ...loadedDetail,
        deck: { ...loadedDetail.deck, bringingVersionId: "version-main" },
        versions: [
          mainVersion,
          {
            ...sideboardVersion,
            record: {
              ...sideboardVersion.record,
              manual: { matches: { total: 1, wins: 1, losses: 0, draws: 0 } },
            },
          },
        ],
      }
      const view = renderDetail()
      fireEvent.press(view.getByTestId("deck-version-button"))
      expect(view.getByTestId("bring-version-version-main")).toBeChecked()
      const side = view.getByTestId("bring-version-version-sideboard")
      expect(side).not.toBeChecked()
      expect(within(side).getByText("1-0")).toBeTruthy()
    })

    it("shows the deck's record, which opens its stats without reading them here", () => {
      const view = renderDetail(offlineAccess)
      expect(view.getByTestId("deck-record")).toHaveTextContent("4-4")
      expect(mockStatsSummaryCalls.every((args) => args === "skip")).toBe(true)
      fireEvent.press(view.getByTestId("deck-record"))
      expect(mockStatsPush).toHaveBeenCalledWith({
        pathname: "/connected/decks/stats",
        params: expect.objectContaining({ deckKey: "deck-key", deckName: "Existing Deck" }),
      })
    })

    it("starts a game with this deck", () => {
      const view = renderDetail()
      fireEvent.press(view.getByTestId("start-game"))
      expect(mockStatsPush).toHaveBeenCalledWith({
        pathname: "/game/new",
        params: { deckId: "deck-1" },
      })
    })

    it("opens setup with this deck between match games, where setup offers Continue match", () => {
      const first = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 40,
        match: { bestOf: 3 },
      })
      const repository = new LocalGameRepository()
      const finished = {
        ...first,
        status: "finished" as const,
        finishedAt: Date.now(),
        result: { kind: "win" as const, winnerPlayerIds: [first.players[1].id] },
      }
      repository.archiveGame(finished)
      repository.saveActiveGame(createNextMatchGame(finished))
      const view = renderDetail()
      fireEvent.press(view.getByTestId("start-game"))
      expect(view.queryByText("End current match?")).toBeNull()
      expect(mockStatsPush).toHaveBeenCalledWith({
        pathname: "/game/new",
        params: { deckId: "deck-1" },
      })
    })

    it("asks about a game in play first, then opens setup with this deck", () => {
      const fresh = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 40,
      })
      const repository = new LocalGameRepository()
      repository.saveActiveGame({
        ...fresh,
        players: fresh.players.map((player, seat) => (seat ? player : { ...player, life: 39 })),
      })
      const view = renderDetail()
      fireEvent.press(view.getByTestId("start-game"))
      expect(view.getByText("Finish current game?")).toBeTruthy()
      expect(mockStatsPush).not.toHaveBeenCalled()

      fireEvent.press(view.getByTestId("discard-game-button"))
      expect(mockStatsPush).toHaveBeenCalledWith({
        pathname: "/game/new",
        params: { deckId: "deck-1", afterDiscard: "1" },
      })
      expect(repository.loadActiveGame()).toBeNull()
    })
  })

  it("shows the selected deck context while its detail loads", () => {
    mockDetail.value = undefined
    const name = "Scions & Spellcraft Collector's Edition (FINAL FANTASY XIV)"
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          summary={{
            name,
            game: "mtg",
            format: "commander",
            cardQuantity: 100,
          }}
          onBack={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getAllByText(name)).toHaveLength(1)
    expect(view.getByText("Magic · Commander · 100 cards")).toBeTruthy()
    expect(view.getByText("Commander")).toBeTruthy()
    expect(view.getByText("Main deck")).toBeTruthy()
  })

  describe("new list notice", () => {
    const notice = "New list. Earlier results stay with the old one."

    function renderQueuedSave() {
      mockDeckSyncState.enabled = true
      mockDeckSyncState.metadata = [cachedMetadata]
      mockMetadataWriteState.metadata = [cachedMetadata]
      mockConnectionState.isWebSocketConnected = false
      mockVersionCacheState.version = {
        deckId: "deck-1",
        versionId: "version-main",
        revision: 2,
        versionNumber: 1,
        name: "Main",
        note: "",
        fingerprint: "f1",
        cardCount: 1,
        cardQuantity: 1,
        deleted: false,
        updatedAt: 1,
      }
      mockVersionCacheState.versions = [mockVersionCacheState.version]
      mockVersionCacheState.cards = [solRing]
      const view = renderDetail(offlineAccess)
      changeCopies(view, "Sol Ring", "increment")
      fireEvent.press(view.getByTestId("save-version-button"))
      return view
    }

    afterEach(() => {
      jest.useRealTimers()
    })

    it("shows after a queued save and clears itself after eight seconds", () => {
      jest.useFakeTimers()
      const view = renderQueuedSave()
      expect(mockVersionCardUpdate).toHaveBeenCalledTimes(1)
      expect(view.getByText(notice)).toBeTruthy()

      act(() => {
        jest.advanceTimersByTime(7_999)
      })
      expect(view.getByText(notice)).toBeTruthy()
      act(() => {
        jest.advanceTimersByTime(1)
      })
      expect(view.queryByText(notice)).toBeNull()
    })

    it("clears when another version is chosen", async () => {
      const view = renderDetail()
      changeCopies(view, "Sol Ring", "increment")
      fireEvent.press(view.getByTestId("save-version-button"))
      expect(await view.findByText(notice)).toBeTruthy()

      openVersions(view)
      fireEvent.press(view.getByTestId("version-picker-version-sideboard"))
      expect(view.queryByText(notice)).toBeNull()
    })
  })

  it("stays quiet after a save that only changes the note", async () => {
    const view = renderDetail()
    fireEvent.changeText(view.getByTestId("deck-note-input"), "Updated note")
    fireEvent.press(view.getByTestId("save-version-button"))
    await waitFor(() => expect(mockUpdateDeck).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(view.queryByTestId("deck-draft-bar")).toBeNull())
    expect(mockSaveVersion).not.toHaveBeenCalled()
    expect(view.queryByText("New list. Earlier results stay with the old one.")).toBeNull()
  })

  it("saves combined card and note edits once after a rapid double submit", async () => {
    const view = renderDetail()
    expect(view.queryByTestId("card-search-input")).toBeNull()
    changeCopies(view, "Sol Ring", "increment")
    fireEvent.changeText(view.getByTestId("deck-note-input"), "Updated note")
    const save = view.getByTestId("save-version-button")
    act(() => {
      fireEvent.press(save)
      fireEvent.press(save)
    })
    await waitFor(() => expect(mockSaveVersion).toHaveBeenCalledTimes(1))
    expect(mockSaveVersion).toHaveBeenCalledWith({
      deckId: "deck-1",
      versionId: "version-main",
      cards: [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
    })
    expect(mockUpdateDeck).toHaveBeenCalledTimes(1)
    expect(mockUpdateDeck).toHaveBeenCalledWith({ deckId: "deck-1", note: "Updated note" })
  })

  it("moves every copy to the printing picked in the card's dialog and saves its ids", async () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      ["22222222-2222-2222-2222-222222222222", "sol-c21"].map((printingId, index) => ({
        game: "mtg",
        printingId,
        cardId: solRing.oracleId,
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: index === 0 ? "cmm" : "c21",
        collectorNumber: String(index + 1),
        finishes: ["nonfoil"],
        imageUrl: `https://cards.scryfall.io/normal/${printingId}.jpg`,
      })),
      "v1",
    )
    mockDetail.value = {
      ...loadedDetail,
      cards: [
        {
          ...solRing,
          quantity: 4,
          printingId: solRing.scryfallId,
          providerCardId: solRing.scryfallId,
        },
      ],
    }
    const view = renderDetail()
    fireEvent.press(view.getByLabelText(/^4× Sol Ring/))
    fireEvent.press(view.getByTestId("card-focus-change-printing"))
    fireEvent.press(await view.findByTestId("printing-option-sol-c21"))
    fireEvent.press(view.getByTestId("save-version-button"))
    await waitFor(() =>
      expect(mockSaveVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          cards: [
            expect.objectContaining({
              name: "Sol Ring",
              quantity: 4,
              scryfallId: "sol-c21",
              printingId: "sol-c21",
              providerCardId: "sol-c21",
              imageUrl: "https://cards.scryfall.io/normal/sol-c21.jpg",
            }),
          ],
        }),
      ),
    )
  })

  it("keeps a main-deck card in the main deck when offline picks a printing cached from the sideboard", () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [solRing.scryfallId, "sol-c21"].map((printingId) => ({
        game: "mtg",
        printingId,
        cardId: solRing.oracleId,
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: printingId === "sol-c21" ? "c21" : "cmm",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      })),
      "v1",
    )
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 3,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    const { board: _board, ...legacySolRing } = solRing
    mockVersionCacheState.cards = [
      { ...legacySolRing, printingId: solRing.scryfallId, quantity: 3 },
    ]
    mockVersionCacheState.knownCards = {
      "sol-c21": {
        game: "mtg",
        card: {
          _id: "card-sol-c21",
          _creationTime: 0,
          deckVersionId: "version-other",
          game: "mtg",
          identityNamespace: "scryfall-oracle",
          cardId: solRing.oracleId,
          printingId: "sol-c21",
          oracleId: solRing.oracleId,
          scryfallId: "sol-c21",
          name: "Sol Ring",
          quantity: 1,
          section: "sideboard",
          commanderColor: "U",
        },
      },
    }
    const view = renderDetail(offlineAccess)
    fireEvent.press(view.getByLabelText(/^3× Sol Ring/))
    fireEvent.press(view.getByTestId("card-focus-change-printing"))
    fireEvent.press(view.getByTestId("printing-option-sol-c21"))
    fireEvent.press(view.getByTestId("save-version-button"))
    const queued = mockVersionCardUpdate.mock.calls[0][2] as Array<Record<string, unknown>>
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({
      name: "Sol Ring",
      scryfallId: "sol-c21",
      quantity: 3,
      section: "main",
    })
    expect(queued[0].commanderColor).toBeUndefined()
  })

  it("counts changes in the draft bar and discards them", () => {
    const view = renderDetail()
    expect(view.queryByTestId("deck-draft-bar")).toBeNull()
    changeCopies(view, "Sol Ring", "increment")
    fireEvent.changeText(view.getByTestId("deck-note-input"), "Updated note")
    expect(view.getByLabelText(/^2× Sol Ring/)).toBeTruthy()
    expect(view.getByText("2 changes")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-draft-discard"))
    expect(view.getByLabelText(/^2× Sol Ring/)).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-discard-confirm"))
    expect(view.getByLabelText(/^1× Sol Ring/)).toBeTruthy()
    expect(view.queryByTestId("deck-draft-bar")).toBeNull()
    expect(mockSaveVersion).not.toHaveBeenCalled()
  })

  it("keeps an unsaved edit after leaving and saves it from the reopened deck", async () => {
    const first = renderDetail()
    changeCopies(first, "Sol Ring", "increment")
    first.unmount()

    const reopened = renderDetail()
    expect(reopened.getByText("1 change")).toBeTruthy()
    fireEvent.press(reopened.getByTestId("save-version-button"))
    await waitFor(() =>
      expect(mockSaveVersion).toHaveBeenCalledWith({
        deckId: "deck-1",
        versionId: "version-main",
        cards: [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      }),
    )
    reopened.unmount()
    expect(renderDetail().queryByTestId("deck-draft-bar")).toBeNull()
  })

  it("opens the shared card dialog with provider details for a Yu-Gi-Oh card", async () => {
    mockDetail.value = {
      ...loadedDetail,
      deck: { ...loadedDetail.deck, game: "ygo", format: "advanced" },
      cards: [
        {
          _id: "card-ygo",
          _creationTime: 0,
          deckVersionId: "version-main",
          game: "ygo",
          cardId: "14558127",
          providerCardId: "14558127",
          printingId: "14558127",
          name: "Ash Blossom & Joyous Spring",
          quantity: 3,
          section: "main",
        },
      ],
    }
    const view = renderDetail()

    fireEvent.press(view.getByLabelText(/^3× Ash Blossom & Joyous Spring/))

    await waitFor(() => expect(view.getByTestId("card-focus-dialog")).toBeTruthy())
    expect(mockCatalogCardById).toHaveBeenCalledWith({
      game: "ygo",
      cardId: "14558127",
      deviceId: expect.any(String),
    })
    expect(within(view.getByTestId("card-focus-dialog")).getByText("Effect Monster")).toBeTruthy()
  })

  it("resolves a saved Pokemon card from its original set reference", async () => {
    mockDetail.value = {
      ...loadedDetail,
      deck: { ...loadedDetail.deck, game: "pokemon", format: "standard" },
      cards: [
        {
          _id: "card-pokemon",
          _creationTime: 0,
          deckVersionId: "version-main",
          game: "pokemon",
          originalReference: "MEG 76",
          name: "Riolu",
          quantity: 3,
          section: "main",
        },
      ],
    }
    const view = renderDetail()

    fireEvent.press(view.getByLabelText(/^3× Riolu/))

    await waitFor(() =>
      expect(
        within(view.getByTestId("card-focus-dialog")).getByText("Pokemon · Basic · Fighting"),
      ).toBeTruthy(),
    )
    expect(mockPokemonCardByReference).toHaveBeenCalledWith({
      name: "Riolu",
      originalReference: "MEG 76",
      deviceId: expect.any(String),
    })
  })

  it("switches the version being viewed", () => {
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-version-sideboard"))
    expect(queryArgs.at(-1)).toEqual({ deckId: "deck-1", versionId: "version-sideboard" })
  })

  it("names the version on screen in the meta line", () => {
    const older = renderDetail()
    expect(older.getByTestId("deck-version-button")).toHaveTextContent(/^v1$/)
    older.unmount()

    mockDetail.value = { ...loadedDetail, version: sideboardVersion }
    const latest = renderDetail()
    expect(latest.getByTestId("deck-version-button")).toHaveTextContent(/^v2$/)
  })

  it("creates a version seeded from the one on screen", async () => {
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Budget swap")
    fireEvent.changeText(view.getByTestId("version-note-input"), "Cut the fast mana")
    fireEvent.press(view.getByTestId("version-submit"))
    await waitFor(() => expect(mockCreateVersion).toHaveBeenCalledTimes(1))
    expect(mockCreateVersion).toHaveBeenCalledWith({
      deckId: "deck-1",
      name: "Budget swap",
      note: "Cut the fast mana",
      fromVersionId: "version-main",
    })
  })

  it("saves to a version created after an undone edit, not the one the edit started on", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockConnectionState.isWebSocketConnected = false
    const main = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.version = main
    mockVersionCacheState.versions = [main]
    mockVersionCacheState.cards = [solRing]
    mockVersionCacheState.capacity = { limit: 5, premium: true }
    mockVersionCreate.mockReturnValueOnce("version-new")
    const view = renderDetail(offlineAccess)
    changeCopies(view, "Sol Ring", "increment")
    changeCopies(view, "Sol Ring", "decrement")
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Budget swap")
    fireEvent.press(view.getByTestId("version-submit"))
    expect(mockVersionCreate).toHaveBeenCalledTimes(1)

    const created = { ...main, versionId: "version-new", revision: 0, versionNumber: 2 }
    mockVersionCacheState.version = created
    mockVersionCacheState.versions = [main, created]
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={offlineAccess} />
      </ThemeProvider>,
    )
    changeCopies(view, "Sol Ring", "increment")
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-new",
      [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      0,
    )
  })

  it("points free accounts at premium instead of opening the version editor", () => {
    mockDetail.value = {
      ...(mockDetail.value as Record<string, unknown>),
      capacity: { used: 1, limit: 1, premium: false, canCreate: false },
    }
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    expect(view.queryByTestId("deck-version-dialog")).toBeNull()
    expect(
      view.getByText("This deck holds up to 1 version. Delete one to add another."),
    ).toBeTruthy()
    expect(view.queryByText(/Premium/)).toBeNull()
  })

  it("keeps the rename button beside the version row so web has no nested buttons", () => {
    const view = renderDetail()
    openVersions(view)
    expect(
      within(view.getByTestId("version-picker-version-main")).queryByTestId(
        "rename-version-button",
      ),
    ).toBeNull()
    expect(view.getByLabelText("Version details")).toBe(view.getByTestId("rename-version-button"))
  })

  it("leaves the name alone when only a version's note is saved", async () => {
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.changeText(view.getByTestId("version-note-input"), "New note")
    fireEvent.press(view.getByTestId("version-submit"))
    await waitFor(() =>
      expect(mockUpdateVersion).toHaveBeenCalledWith({
        versionId: "version-main",
        note: "New note",
      }),
    )
  })

  it("deletes the selected version from the version editor behind a confirmation", async () => {
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.press(view.getByTestId("delete-version-button"))
    fireEvent.press(view.getByTestId("delete-version-confirm"))
    await waitFor(() =>
      expect(mockDeleteVersion).toHaveBeenCalledWith({ versionId: "version-main" }),
    )
  })

  it("opens version comparison from Version details and shows cards added and cut", async () => {
    const mockQuery = jest.fn(async (ref: string) => {
      if (ref === "decks.readVersion") {
        return {
          version: { deckId: "deck-1", versionId: "version-sideboard", revision: 1 },
          cards: [{ name: "Arcane Signet", quantity: 1, section: "main" }],
        }
      }
      return []
    })
    mockConvexClient = { query: mockQuery }
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.press(view.getByTestId("version-details-compare-button"))

    const sheet = await view.findByTestId("deck-version-compare-sheet")
    await waitFor(() => {
      expect(within(sheet).getByTestId("version-compare-added-total")).toHaveTextContent("+1 added")
    })
    expect(within(sheet).getByTestId("version-compare-cut-total")).toHaveTextContent("\u22121 cut")
    expect(within(sheet).getByText("Arcane Signet")).toBeTruthy()
    expect(within(sheet).getByText("Sol Ring")).toBeTruthy()
  })

  it("routes an online rename through the durable version queue with the live revision", async () => {
    mockDeckSyncState.enabled = true
    const access = {
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    }
    const view = renderDetail(access)
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Queued rename")
    fireEvent.press(view.getByTestId("version-submit"))
    await waitFor(() => expect(mockVersionRename).toHaveBeenCalledTimes(1))
    expect(mockVersionRename).toHaveBeenCalledWith(
      "deck-1",
      "version-main",
      { name: "Queued rename", note: "The list I actually sleeve" },
      0,
    )
    expect(mockUpdateVersion).not.toHaveBeenCalled()
  })

  it("opens version details for a provisional selected version offline to rename, note, and delete", async () => {
    mockDetail.value = undefined
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    const cachedMain = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    const provisionalCopy = {
      ...cachedMain,
      versionId: "version-offline-copy",
      versionNumber: 2,
      name: "Offline copy",
      fingerprint: "local",
      local: true,
    }
    mockVersionCacheState.versions = [cachedMain, provisionalCopy]
    mockVersionCacheState.version = provisionalCopy
    mockVersionCacheState.cards = [{ ...solRing, deckVersionId: "version-offline-copy" }]
    mockVersionCacheState.capacity = { limit: 5, premium: true }
    const offlineAccess = {
      ready: false,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    }
    const screen = (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={offlineAccess} />
      </ThemeProvider>
    )
    const view = render(screen)

    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    expect(view.getByTestId("deck-version-dialog")).toBeTruthy()
    fireEvent.changeText(view.getByTestId("version-name-input"), "Offline renamed")
    fireEvent.changeText(view.getByTestId("version-note-input"), "No network needed")
    fireEvent.press(view.getByTestId("version-submit"))
    await waitFor(() =>
      expect(mockVersionRename).toHaveBeenCalledWith(
        "deck-1",
        "version-offline-copy",
        { name: "Offline renamed", note: "No network needed" },
        1,
      ),
    )
    expect(mockUpdateVersion).not.toHaveBeenCalled()

    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.press(view.getByTestId("delete-version-button"))
    fireEvent.press(view.getByTestId("delete-version-confirm"))
    await waitFor(() =>
      expect(mockVersionDelete).toHaveBeenCalledWith("deck-1", "version-offline-copy", 1),
    )

    mockVersionCacheState.versions = [cachedMain]
    mockVersionCacheState.version = cachedMain
    view.rerender(screen)
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    expect(view.queryByTestId("delete-version-button")).toBeNull()
  })

  it("routes an online delete through the durable version queue", async () => {
    mockDeckSyncState.enabled = true
    const access = {
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    }
    const view = renderDetail(access)
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    fireEvent.press(view.getByTestId("delete-version-button"))
    fireEvent.press(view.getByTestId("delete-version-confirm"))
    await waitFor(() => expect(mockVersionDelete).toHaveBeenCalledWith("deck-1", "version-main", 0))
    expect(mockDeleteVersion).not.toHaveBeenCalled()
  })

  it("queues an online create whose copied card list includes queued card edits", async () => {
    mockDeckSyncState.enabled = true
    const view = renderDetail({
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    })
    mockVersionCardWriteState.pending = [
      {
        schemaVersion: 1,
        ownerId: "owner-a",
        deckId: "deck-1",
        versionId: "version-main",
        operationId: "queued-cards",
        expectedRevision: 5,
        cards: [{ name: "Sol Ring", quantity: 2 }],
        queuedAt: 1,
        attempts: 0,
        op: "cards",
      },
    ]
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Budget swap")
    fireEvent.press(view.getByTestId("version-submit"))
    await waitFor(() => expect(mockVersionCreate).toHaveBeenCalledTimes(1))
    expect(mockVersionCreate).toHaveBeenCalledWith("deck-1", "Budget swap", "", [
      { name: "Sol Ring", quantity: 2 },
    ])
    expect(mockCreateVersion).not.toHaveBeenCalled()
  })

  it("keeps a pending offline rename from blanking the card list or empty copies", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 2,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [solRing]
    mockVersionCacheState.capacity = { limit: 5, premium: true }
    mockVersionCardWriteState.pending = [
      {
        schemaVersion: 1,
        ownerId: "owner-a",
        deckId: "deck-1",
        versionId: "version-main",
        operationId: "queued-rename",
        expectedRevision: 3,
        cards: [],
        queuedAt: 1,
        attempts: 0,
        op: "rename",
        name: "Renamed offline",
      },
    ]
    const view = renderDetail({
      ready: false,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    })
    expect(view.getByText("Sol Ring")).toBeTruthy()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Copy offline")
    fireEvent.press(view.getByTestId("version-submit"))
    expect(mockVersionCreate).toHaveBeenCalledTimes(1)
    expect(mockVersionCreate).toHaveBeenCalledWith("deck-1", "Copy offline", "", [
      expect.objectContaining({ name: "Sol Ring", quantity: 1, board: "main" }),
    ])
  })

  it("hides version deletion when the deck has only one version", () => {
    mockDetail.value = {
      ...(mockDetail.value as Record<string, unknown>),
      versions: [mainVersion],
    }
    const view = renderDetail()
    openVersions(view)
    fireEvent.press(view.getByTestId("rename-version-button"))
    expect(view.queryByTestId("delete-version-button")).toBeNull()
  })

  it("lists deck actions in order and archives the deck behind a confirmation", async () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} onMovedToDevice={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-settings-button"))
    const sheet = within(view.getByTestId("deck-actions-sheet"))
    expect(sheet.getAllByRole("button").map((row) => row.props.testID)).toEqual([
      "deck-action-selectCards",
      "deck-action-built",
      "deck-action-versions",
      "deck-action-details",
      "deck-action-addToCollection",
      "deck-action-move",
      "deck-action-copyList",
      "deck-action-share",
      "deck-action-delete",
    ])
    expect(view.queryByTestId("deck-name-input")).toBeNull()
    fireEvent.press(view.getByTestId("deck-action-delete"))
    fireEvent.press(view.getByTestId("delete-deck-confirm"))
    await waitFor(() => expect(mockArchiveDeck).toHaveBeenCalledWith({ deckId: "deck-1" }))
  })

  it("shares the deck's link through the system share sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction })
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-settings-button"))
    fireEvent.press(view.getByTestId("deck-action-share"))
    expect(view.getByTestId("share-deck-sheet")).toBeTruthy()
    fireEvent.press(view.getByTestId("share-mode-suggest"))
    fireEvent.press(view.getByTestId("share-deck-confirm"))
    const url = `https://scryve.example/deck/${"t".repeat(43)}`
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({ message: `Existing Deck on Scryve: ${url}` }),
    )
    expect(mockShareDeck).toHaveBeenCalledWith({ deckId: "deck-1", mode: "suggest" })
  })

  it("opens sharing on the live link's mode once the deck loads", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-settings-button"))
    expect(view.getByTestId("deck-action-share").props.accessibilityState).toMatchObject({
      disabled: true,
    })

    mockDetail.value = { ...loadedDetail, shared: true, shareMode: "view" }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-action-share"))
    expect(view.getByTestId("share-mode-view").props.accessibilityState).toMatchObject({
      checked: true,
    })
    fireEvent.press(view.getByTestId("share-deck-confirm"))
    expect(mockShareDeck).toHaveBeenCalledWith({ deckId: "deck-1", mode: "view" })
  })

  it("creates a store pull list from the share sheet and lets the owner open it", async () => {
    mockCreatePullList.mockClear()
    mockStatsPush.mockClear()
    mockDetail.value = loadedDetail
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-settings-button"))
    fireEvent.press(view.getByTestId("deck-action-share"))
    fireEvent.press(view.getByTestId("share-mode-pull"))
    fireEvent.press(view.getByTestId("share-deck-confirm"))

    await waitFor(() =>
      expect(mockCreatePullList).toHaveBeenCalledWith(
        expect.objectContaining({
          title: loadedDetail.deck.name,
          game: "mtg",
          items: expect.arrayContaining([
            expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
          ]),
        }),
      ),
    )
    await waitFor(() => expect(view.getByTestId("deck-open-pull-list")).toBeTruthy())
    fireEvent.press(view.getByTestId("deck-open-pull-list"))
    expect(mockStatsPush).toHaveBeenCalledWith({
      pathname: "/deck/[token]",
      params: { token: "p".repeat(43) },
    })
  })

  it("stops sharing a shared deck", async () => {
    mockDetail.value = { ...loadedDetail, shared: true }
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-settings-button"))
    fireEvent.press(view.getByTestId("deck-action-unshare"))
    await waitFor(() => expect(mockUnshareDeck).toHaveBeenCalledWith({ deckId: "deck-1" }))
  })

  it("sideboards between games of a local match without touching the deck", () => {
    const first = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "version-main" },
      match: { bestOf: 3 },
    })
    const repository = new LocalGameRepository()
    repository.saveActiveGame(
      createNextMatchGame({
        ...first,
        status: "finished",
        result: { kind: "win", winnerPlayerIds: [first.players[1].id] },
      }),
    )
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          onMovedToDevice={jest.fn()}
          access={offlineAccess}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("deck-match-sideboard")).toHaveTextContent(
      "This match · Main deck as built",
    )

    fireEvent.press(view.getByTestId("deck-settings-button"))
    const sheet = within(view.getByTestId("deck-actions-sheet"))
    expect(sheet.getAllByRole("button").map((row) => row.props.testID)).toEqual([
      "deck-action-selectCards",
      "deck-action-built",
      "deck-action-versions",
      "deck-action-details",
      "deck-action-addToCollection",
      "deck-action-move",
      "deck-action-sideboard",
      "deck-action-copyList",
      "deck-action-share",
      "deck-action-delete",
    ])
    fireEvent.press(view.getByTestId("deck-action-sideboard"))
    fireEvent.press(view.getByLabelText("Swap one more Swords to Plowshares"))
    fireEvent.press(view.getByLabelText("Swap one more Sol Ring"))
    fireEvent.press(view.getByTestId("sideboard-apply"))

    expect(view.getByTestId("deck-match-sideboard")).toHaveTextContent("This match · 1 swap")
    expect(loadMatchSwaps(first.match?.id)).toEqual({
      in: [expect.objectContaining({ name: "Swords to Plowshares" })],
      out: [expect.objectContaining({ name: "Sol Ring" })],
    })
    expect(mockSaveVersion).not.toHaveBeenCalled()
    expect(loadAccountDraft("owner-a", "deck-1")).toBeUndefined()
  })

  it("leaves Sideboard out of deck actions once the next game has started", () => {
    const first = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "version-main" },
      match: { bestOf: 3 },
    })
    const second = createNextMatchGame({
      ...first,
      status: "finished",
      result: { kind: "win", winnerPlayerIds: [first.players[1].id] },
    })
    new LocalGameRepository().saveActiveGame({
      ...second,
      players: second.players.map((player) => ({ ...player, life: player.life - 1 })),
    })
    const view = renderDetail(offlineAccess)
    fireEvent.press(view.getByTestId("deck-settings-button"))
    expect(view.queryByTestId("deck-action-sideboard")).toBeNull()
  })

  describe("offline deck actions", () => {
    const offline = { ready: false, loading: false, signedIn: true, ownerId: "owner-a" }
    const reconnect = "Reconnect to continue."

    beforeEach(() => {
      mockDeckSyncState.enabled = true
      mockDeckSyncState.metadata = [cachedMetadata]
      mockConnectionState.isWebSocketConnected = false
    })

    function renderOffline(onBack = jest.fn(), onMovedToDevice?: (localId: string) => void) {
      return render(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen
            deckId="deck-1"
            onBack={onBack}
            onMovedToDevice={onMovedToDevice}
            access={{ ...offline, message: reconnect, request: jest.fn() }}
          />
        </ThemeProvider>,
      )
    }

    it("queues the delete and leaves the deck", () => {
      mockMetadataWriteState.metadata = [cachedMetadata]
      const onBack = jest.fn()
      const view = renderOffline(onBack)
      fireEvent.press(view.getByTestId("deck-settings-button"))
      fireEvent.press(view.getByTestId("deck-action-delete"))
      fireEvent.press(view.getByTestId("delete-deck-confirm"))

      expect(mockRemoveDeck).toHaveBeenCalledWith("deck-1")
      expect(mockArchiveDeck).not.toHaveBeenCalled()
      expect(onBack).toHaveBeenCalledTimes(1)
    })

    it("blocks rows that need the server and says why, when the deck isn't cached for offline writes", () => {
      const view = renderOffline(jest.fn(), jest.fn())
      fireEvent.press(view.getByTestId("deck-settings-button"))

      for (const id of ["details", "move", "delete"]) {
        const row = view.getByTestId(`deck-action-${id}`)
        expect(row).toBeDisabled()
        expect(within(row).getByText(reconnect)).toBeTruthy()
      }
    })

    it("keeps queued rows usable and blocks only the move", () => {
      mockMetadataWriteState.metadata = [cachedMetadata]
      const view = renderOffline(jest.fn(), jest.fn())
      fireEvent.press(view.getByTestId("deck-settings-button"))

      expect(view.getByTestId("deck-action-details")).toBeEnabled()
      expect(view.getByTestId("deck-action-delete")).toBeEnabled()
      expect(view.getByTestId("deck-action-move")).toBeDisabled()
      expect(within(view.getByTestId("deck-action-move")).getByText(reconnect)).toBeTruthy()
    })
  })

  it("keeps detail geometry visible and retries an unavailable query", () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined)
    mockDetail.error = new Error("Network unavailable")
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          summary={{ name: "Existing Deck", game: "mtg", format: "commander", cardQuantity: 100 }}
          onBack={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByText("Deck unavailable")).toBeTruthy()
    expect(view.getByText("Magic · Commander · 100 cards")).toBeTruthy()

    mockDetail.error = undefined
    fireEvent.press(view.getByTestId("retry-deck-detail"))
    expect(view.getByLabelText(/^1× Sol Ring/)).toBeTruthy()
    consoleError.mockRestore()
  })

  it("distinguishes a missing deck from a temporary failure", () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined)
    mockDetail.error = new Error("Deck not found")
    const view = renderDetail()

    expect(view.getByText("Deck not found")).toBeTruthy()
    expect(view.getByText("This deck may have been deleted.")).toBeTruthy()
    expect(view.queryByTestId("retry-deck-detail")).toBeNull()
    consoleError.mockRestore()
  })

  it("pins the card revision at edit start so a mid-edit remote revision is not overwritten", () => {
    mockDeckSyncState.enabled = true
    const access = {
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    }
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
      </ThemeProvider>
    )
    mockDetail.value = {
      ...loadedDetail,
      version: { ...mainVersion, syncRevision: 5 },
      cards: [solRing],
    }
    const view = render(screen())
    changeCopies(view, "Sol Ring", "increment")

    mockDetail.value = {
      ...loadedDetail,
      version: { ...mainVersion, syncRevision: 6 },
      cards: [solRing],
    }
    view.rerender(screen())

    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockVersionCardUpdate).toHaveBeenCalledTimes(1)
    expect(mockVersionCardUpdate).toHaveBeenCalledWith(
      "deck-1",
      "version-main",
      [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      5,
    )
    expect(mockSaveVersion).not.toHaveBeenCalled()
  })

  it("queries without the provisional version id until the offline create is acknowledged", () => {
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [cachedMetadata]
    mockMetadataWriteState.metadata = [cachedMetadata]
    mockDetail.value = undefined
    const provisionalId = "00000000-0000-4000-8000-000000000001"
    const confirmedId = "version-confirmed"
    const cachedMain = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    const draftRow = {
      ...cachedMain,
      versionId: provisionalId,
      versionNumber: 2,
      name: "Offline draft",
      fingerprint: "local",
      local: true,
    }
    mockVersionCreate.mockImplementationOnce(() => {
      mockVersionCacheState.versions = [cachedMain, draftRow]
      mockVersionCacheState.version = draftRow
      return provisionalId
    })
    mockMappedVersion.mockImplementation((versionId: string) => versionId)
    mockVersionCacheState.versions = [cachedMain]
    mockVersionCacheState.version = cachedMain
    mockVersionCacheState.cards = [solRing]
    mockVersionCacheState.capacity = { limit: 5, premium: true }
    const access = {
      ready: true,
      loading: false,
      signedIn: true,
      ownerId: "owner-a",
      request: jest.fn(),
    }
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
      </ThemeProvider>
    )
    const view = render(screen())
    expect(queryArgs.at(-1)).toEqual({ deckId: "deck-1" })

    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Offline draft")
    fireEvent.press(view.getByTestId("version-submit"))

    expect(mockVersionCreate).toHaveBeenCalledWith("deck-1", "Offline draft", "", [
      expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
    ])

    view.rerender(screen())

    expect(queryArgs.some((args) => args.versionId === provisionalId)).toBe(false)
    expect(queryArgs.at(-1)).toEqual({ deckId: "deck-1" })
    expect(view.getByText("Sol Ring")).toBeTruthy()

    mockMappedVersion.mockImplementation((versionId: string) =>
      versionId === provisionalId ? confirmedId : versionId,
    )
    view.rerender(screen())
    expect(queryArgs.at(-1)).toEqual({ deckId: "deck-1", versionId: confirmedId })

    const confirmedRow = {
      ...draftRow,
      versionId: confirmedId,
      local: false,
    }
    mockVersionCacheState.versions = [cachedMain, confirmedRow]
    mockVersionCacheState.version = confirmedRow
    mockVersionCacheState.cards = undefined
    mockDetail.value = {
      ...loadedDetail,
      version: { ...mainVersion, _id: confirmedId },
      versions: [mainVersion, { ...sideboardVersion, _id: confirmedId }],
      cards: [solRing],
    }
    view.rerender(screen())
    expect(queryArgs.at(-1)).toEqual({ deckId: "deck-1", versionId: confirmedId })
    expect(view.getByText("Sol Ring")).toBeTruthy()
  })

  it("opens match entry for the version brought, and hides it without a live version", () => {
    const onAddMatch = jest.fn()
    const screen = () => (
      <ThemeProvider initialContext="light">
        <DeckDetailScreen
          deckId="deck-1"
          onBack={jest.fn()}
          access={offlineAccess}
          onAddMatch={onAddMatch}
        />
      </ThemeProvider>
    )
    const addResult = () => {
      fireEvent.press(view.getByTestId("deck-settings-button"))
      fireEvent.press(view.getByTestId("deck-action-addResult"))
    }
    const view = render(screen())
    addResult()
    expect(onAddMatch).toHaveBeenLastCalledWith("version-sideboard", "Existing Deck")

    mockDetail.value = {
      ...loadedDetail,
      deck: { ...loadedDetail.deck, bringingVersionId: "version-main" },
    }
    view.rerender(screen())
    addResult()
    expect(onAddMatch).toHaveBeenLastCalledWith("version-main", "Existing Deck")

    mockDetail.value = { ...loadedDetail, version: null, cards: [] }
    view.rerender(screen())
    fireEvent.press(view.getByTestId("deck-settings-button"))
    expect(view.queryByTestId("deck-action-addResult")).toBeNull()
  })
  it("adds an offline Lorcana name scan without taking a printing from the known-card cache", async () => {
    catalogDb.clearAll()
    const pack = encodeLocalCards("v1", [
      {
        cardId: "lantern",
        name: "Lantern",
        identityNamespace: "lorcanajson-card",
        category: "Item",
        printingId: "lantern-first",
        providerCardId: "lantern",
      },
    ])
    await syncLocalCards("lorcana", {
      fetcher: jest.fn().mockResolvedValue(new Response(pack)),
      now: Date.now(),
    })
    const lorcanaMeta = {
      ...cachedMetadata,
      deckId: "deck-1",
      name: "Lore",
      game: "lorcana",
      format: "core",
    }
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [lorcanaMeta]
    mockMetadataWriteState.metadata = [lorcanaMeta]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 0,
      cardQuantity: 0,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = []
    mockVersionCacheState.knownCards = {
      Lantern: {
        game: "lorcana",
        card: {
          name: "Lantern",
          quantity: 1,
          section: "main",
          game: "lorcana",
          cardId: "lantern",
          printingId: "lantern-enchanted",
          identityNamespace: "lorcanajson-card",
        },
      },
    }

    const view = renderDetailWithCards(offlineAccess)
    fireEvent.press(view.getByTestId("deck-add-cards"))
    fireEvent.press(await waitFor(() => view.getByTestId("card-scan-button")))
    const layout = { x: 0, y: 0, width: 400, height: 700 }
    for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
      fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
    await waitFor(() => expect(mockOnText).toBeDefined())
    const frame = { width: 960, height: 1280, lines: [] as CardPhotoText["lines"] }
    const lantern = {
      ...frame,
      lines: ["Lantern", "Item"].map((text, index) => ({
        text,
        x: 0,
        y: index * 20,
        width: 100,
        height: 20,
        angle: 0,
        confidence: 1,
      })),
    }
    jest.useFakeTimers()
    for (const nativeEvent of [lantern, lantern, frame, frame, frame, frame])
      act(() => {
        mockOnText?.({ nativeEvent })
        jest.advanceTimersByTime(0)
      })
    jest.useRealTimers()
    await act(async () => fireEvent.press(view.getByText("Done")))

    const added = loadAccountDraft("owner-a", "deck-1")?.draft.cards.find(
      (card) => card.name === "Lantern",
    )
    expect(added).toMatchObject({ cardId: "lantern", identityNamespace: "lorcanajson-card" })
    expect(added?.printingId).toBeUndefined()
  })

  it("allows offline adds from a rich local card pack even with no cached deck cards", async () => {
    catalogDb.clearAll()
    const pack = encodeLocalCards("1796991181 v1", [
      {
        cardId: "ST01-002",
        name: "Usopp",
        identityNamespace: "onepiece-card",
        category: "Character",
        printingId: "ST01-002",
        providerCardId: "ST01-002",
        setCode: "ST01",
        collectorNumber: "ST01-002",
        rarity: "Common",
      },
    ])
    await syncLocalCards("onepiece", {
      fetcher: jest.fn().mockResolvedValue(new Response(pack)),
      now: Date.now(),
    })

    const opMeta = {
      ...cachedMetadata,
      deckId: "deck-1",
      name: "Straw Hats",
      game: "onepiece",
      format: "constructed",
    }
    mockDeckSyncState.enabled = true
    mockDeckSyncState.metadata = [opMeta]
    mockMetadataWriteState.metadata = [opMeta]
    mockDetail.value = undefined
    mockConnectionState.isWebSocketConnected = false
    mockVersionCacheState.version = {
      deckId: "deck-1",
      versionId: "version-main",
      revision: 1,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "f1",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    }
    mockVersionCacheState.versions = [mockVersionCacheState.version]
    mockVersionCacheState.cards = [
      {
        _id: "card-leader",
        _creationTime: 0,
        deckVersionId: "version-main",
        name: "Monkey.D.Luffy",
        quantity: 1,
        section: "leader",
        game: "onepiece",
        cardId: "ST01-001",
        printingId: "ST01-001",
        identityNamespace: "onepiece-card",
      },
    ]
    mockVersionCacheState.knownCards = {}

    const view = renderDetailWithCards(offlineAccess)
    expect(view.getByTestId("deck-add-cards")).toBeEnabled()
    expect(
      view.queryByText("No offline cards yet. Open cards online and they'll be available here."),
    ).toBeNull()

    fireEvent.press(view.getByTestId("deck-add-cards"))
    fireEvent.changeText(view.getByTestId("card-search-input"), "usopp")
    await waitFor(() => expect(view.getByText("Usopp")).toBeTruthy())
    fireEvent.press(view.getByLabelText("Add Usopp to deck"))
    expect(view.queryByText("You’re offline. Cards already in your decks can be added.")).toBeNull()
    expect(view.getByText("Added Usopp.")).toBeTruthy()
  })

  describe("multi-select bulk actions", () => {
    const bolt = {
      name: "Lightning Bolt",
      quantity: 2,
      oracleId: "ora-bolt",
      scryfallId: "scry-bolt",
      section: "main",
      board: "main",
    }
    const solRing = {
      name: "Sol Ring",
      quantity: 1,
      oracleId: "ora-sol",
      scryfallId: "scry-sol",
      section: "main",
      board: "main",
    }

    beforeEach(() => {
      localCardDb.clearAll()
      catalogDb.clearAll()
      mockDetail.value = {
        ...loadedDetail,
        deck: {
          ...loadedDetail.deck,
          _id: "deck-1",
          deckKey: "deck-key-1",
          name: "Burn",
          game: "mtg",
          format: "commander",
          note: "",
        },
        version: { ...mainVersion, _id: "version-1", versionNumber: 1, name: "v1" },
        versions: [
          { ...mainVersion, _id: "version-1", versionNumber: 1, name: "v1", cardQuantity: 3 },
        ],
        cards: [bolt, solRing],
        capacity: { used: 2, limit: 5, premium: true, canCreate: true },
      }
    })

    it("enters via Select cards menu, scopes Mark owned to selected missing cards, and hides Mark owned when already owned", () => {
      catalogDb.replacePrintings(
        "mtg",
        [
          {
            game: "mtg",
            printingId: "scry-bolt",
            cardId: "ora-bolt",
            name: "Lightning Bolt",
            nameNormalized: "lightning bolt",
            setCode: "fdn",
            collectorNumber: "100",
            finishes: ["nonfoil"],
          },
        ],
        "v1",
      )
      const view = renderDetail()

      fireEvent.press(view.getByTestId("deck-settings-button"))
      fireEvent.press(view.getByTestId("deck-action-selectCards"))
      expect(view.getByTestId("deck-selection-done")).toBeTruthy()

      fireEvent.press(view.getByTestId("deck-card-row-main:scry-bolt"))
      expect(view.getByTestId("deck-selection-mark-owned")).toBeTruthy()
      fireEvent.press(view.getByTestId("deck-selection-mark-owned"))

      const sheet = view.getByTestId("deck-add-collection-sheet")
      expect(within(sheet).getByText("Add 2 selected cards")).toBeTruthy()
      fireEvent.press(within(sheet).getByTestId("deck-add-collection-confirm"))

      expect(listCollectionEntries({ game: "mtg" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      expect(view.queryByTestId("deck-selection-done")).toBeNull()

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      expect(view.queryByTestId("deck-selection-mark-owned")).toBeNull()
    })

    it("puts selected cards in To buy without touching collection and reports repeats", () => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "scry-sol",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 1,
      })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-card-row-main:scry-sol"))
      fireEvent.press(view.getByTestId("deck-selection-to-buy"))

      expect(view.getByTestId("deck-to-buy-notice")).toHaveTextContent("Saved 3 to To buy")
      expect(listToBuy("mtg")).toHaveLength(2)
      expect(listCollectionEntries({ game: "mtg" })).toEqual([
        expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
      ])

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-to-buy"))
      expect(view.getByTestId("deck-to-buy-notice")).toHaveTextContent("Already on To buy")
    })

    it("moves selected cards to another section in this deck and excludes Commander", () => {
      const view = renderDetail()

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))

      const sheet = within(view.getByTestId("deck-move-selected-sheet"))
      expect(sheet.getByText("In this deck")).toBeTruthy()
      expect(sheet.queryByTestId("deck-action-section-commander")).toBeNull()
      expect(sheet.queryByText("Other places")).toBeNull()

      fireEvent.press(sheet.getByTestId("deck-action-section-sideboard"))
      expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Sideboard")
      expect(view.getByTestId("deck-card-row-sideboard:scry-bolt")).toBeTruthy()
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
    })

    it("moves selected cards to another deck and transfers physical copies when both decks are built", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [
          {
            name: "Island",
            quantity: 4,
            scryfallId: "scry-island",
            section: "main",
            board: "main",
          },
        ],
      })
      const targetKey = targetLocal.deckKey ?? targetLocal.localId
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])
      buildDeck({ deckKey: targetKey, name: "Jeskai", game: "mtg" }, [])

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))

      const sheet = within(view.getByTestId("deck-move-selected-sheet"))
      expect(sheet.getByText("Another deck")).toBeTruthy()
      fireEvent.press(sheet.getByTestId(`deck-action-deck-local-${targetLocal.localId}`))

      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Jeskai"),
      )
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: "Lightning Bolt", quantity: 2 })]),
      )
      expect(listCollectionEntries({ game: "mtg", binderId: targetKey })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([])
    })

    it("moves selected cards to a synced target deck via revision-checked syncVersionWrite on both sides", async () => {
      mockDeckSyncState.enabled = true
      mockDeckSyncState.metadata = [
        {
          id: "deck-1",
          deckId: "deck-1",
          deckKey: "deck-key-1",
          revision: 1,
          name: "Burn",
          format: "commander",
          game: "mtg",
          note: "",
          deleted: false,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: "deck-2",
          deckId: "deck-2",
          deckKey: "deck-key-2",
          revision: 1,
          name: "Izzet",
          format: "modern",
          game: "mtg",
          note: "",
          deleted: false,
          createdAt: 1,
          updatedAt: 3,
        },
      ]
      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") return { decks: [] }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 4 },
            cards: [{ name: "Opt", quantity: 4, scryfallId: "scry-opt", section: "main" }],
          }
        }),
      }

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))

      const sheet = within(view.getByTestId("deck-move-selected-sheet"))
      fireEvent.press(sheet.getByTestId("deck-action-deck-synced-deck-2"))

      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Izzet"),
      )
      expect(mockSaveVersion).not.toHaveBeenCalled()
      expect(mockSyncVersionWrite).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          deckId: "deck-2",
          versionId: "v-2",
          expectedRevision: 4,
          returnConflict: true,
          cards: expect.arrayContaining([
            expect.objectContaining({ name: "Opt", quantity: 4 }),
            expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
          ]),
        }),
      )
      expect(mockSyncVersionWrite).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          deckId: "deck-1",
          versionId: "version-1",
          expectedRevision: 0,
          returnConflict: true,
          cards: [expect.objectContaining({ name: "Sol Ring", quantity: 1 })],
        }),
      )
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(view.queryByTestId("deck-draft-bar")).toBeNull()
    })

    it("does not resurrect moved cards when discarding an unrelated draft edit", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })

      const view = renderDetail()
      fireEvent.changeText(view.getByTestId("deck-note-input"), "Sideboard plan")
      expect(view.getByTestId("deck-draft-bar")).toBeTruthy()

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Jeskai"),
      )
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()

      fireEvent.press(view.getByTestId("deck-draft-discard"))
      fireEvent.press(view.getByTestId("deck-discard-confirm"))
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
    })

    it("rolls back destination on definitive source rejection and replays same sourceOperationId on unknown source error", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [{ name: "Island", quantity: 4, scryfallId: "scry-island", section: "main" }],
      })

      mockSyncVersionWrite.mockRejectedValueOnce(
        new ConvexError({ code: "invalid_revision", message: "Version changed" }),
      )

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() => expect(view.getByText("Version changed")).toBeTruthy())
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([
        expect.objectContaining({ name: "Island", quantity: 4 }),
      ])

      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") {
            return {
              decks: [
                {
                  _id: "deck-2",
                  deckKey: "deck-key-2",
                  name: "Izzet",
                  format: "modern",
                  game: "mtg",
                  updatedAt: 5,
                },
              ],
            }
          }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 2 },
            cards: [],
          }
        }),
      }
      mockSyncVersionWrite.mockClear()
      let sourceAttemptOpId: string | undefined
      mockSyncVersionWrite
        .mockResolvedValueOnce({
          deckId: "deck-2",
          versionId: "v-2",
          revision: 3,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 1,
          cardQuantity: 2,
          deleted: false,
          updatedAt: 1,
        })
        .mockImplementationOnce(async (args) => {
          sourceAttemptOpId = args.operationId
          throw new Error("Network lost")
        })

      fireEvent.press(view.getByTestId("deck-selection-done"))
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      await waitFor(() =>
        expect(mockConvexClient?.query).toHaveBeenCalledWith("decks.listMine", {}),
      )
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          "deck-action-deck-synced-deck-2",
        ),
      )

      await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())
      expect(mockSyncVersionWrite).toHaveBeenCalledTimes(2)
      expect(loadPersistedTransfer(accountTransferKey(undefined, "deck-1"))).toMatchObject({
        stage: "source_removal",
        sourceWriteUnknown: true,
        sourceOperationId: sourceAttemptOpId,
      })
      expect(view.getByTestId("deck-transfer-recovery")).toHaveTextContent(
        "Moved to Izzet, but couldn’t finish removing them from this deck.",
      )
      expect(view.queryByTestId("deck-draft-bar")).toBeNull()

      const callsBeforeRetry = mockSyncVersionWrite.mock.calls.length
      fireEvent.press(view.getByTestId("deck-transfer-retry"))
      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Izzet"),
      )
      expect(mockSyncVersionWrite.mock.calls.length).toBe(callsBeforeRetry + 1)
      expect(mockSyncVersionWrite).toHaveBeenLastCalledWith(
        expect.objectContaining({
          deckId: "deck-1",
          versionId: "version-1",
          operationId: sourceAttemptOpId,
        }),
      )
      expect(view.queryByTestId("deck-transfer-retry")).toBeNull()
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
    })

    it("aborts cleanly on destination revision conflict without modifying the source deck", async () => {
      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") {
            return {
              decks: [
                {
                  _id: "deck-2",
                  deckKey: "deck-key-2",
                  name: "Izzet",
                  format: "modern",
                  game: "mtg",
                  updatedAt: 5,
                },
              ],
            }
          }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 2 },
            cards: [],
          }
        }),
      }
      mockSyncVersionWrite.mockResolvedValueOnce({
        status: "conflict",
        version: {
          deckId: "deck-2",
          versionId: "v-2",
          revision: 3,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 1,
          cardQuantity: 1,
          deleted: false,
          updatedAt: 1,
        },
      })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      await waitFor(() =>
        expect(mockConvexClient?.query).toHaveBeenCalledWith("decks.listMine", {}),
      )
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          "deck-action-deck-synced-deck-2",
        ),
      )

      await waitFor(() =>
        expect(view.getByText("That deck changed on another device. Try again.")).toBeTruthy(),
      )
      expect(mockSyncVersionWrite).toHaveBeenCalledTimes(1)
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
    })

    it("rechecks local deck sync status before writing after the Move sheet is already open", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      let syncing = false
      const syncSpy = jest
        .spyOn(localDeckSync, "isLocalDeckSyncing")
        .mockImplementation((id) => syncing && id === targetLocal.localId)

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))

      syncing = true
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() => expect(view.getByText("Waiting for your changes to sync.")).toBeTruthy())
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([])
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
      syncSpy.mockRestore()
    })

    it("shows Other places only for a built deck with owned copies in its place and moves copies + commits source", async () => {
      const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 1,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 1 },
      ])

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-sol"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      expect(
        within(view.getByTestId("deck-move-selected-sheet")).queryByText("Other places"),
      ).toBeNull()
      fireEvent.press(view.getByTestId("deck-selection-done"))

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      const sheet = within(view.getByTestId("deck-move-selected-sheet"))
      expect(sheet.getByText("Other places")).toBeTruthy()
      expect(sheet.getByTestId("deck-action-place-unsorted")).toBeTruthy()
      expect(sheet.getByTestId("deck-action-place-new")).toBeTruthy()

      fireEvent.press(sheet.getByTestId(`deck-action-place-${binder.id}`))
      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 1 card to Trade Binder",
        ),
      )
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(view.queryByTestId("deck-draft-bar")).toBeNull()
      expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
      ])
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([])
    })

    it("handles collection write failure, zero-copy move, and source-commit rollback for Other places", async () => {
      const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))

      const moveSpy = jest
        .spyOn(collectionStore, "moveCollectionCopies")
        .mockImplementationOnce(() => {
          throw new Error("Disk full")
        })
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-place-${binder.id}`,
        ),
      )
      await waitFor(() =>
        expect(view.getByText("Couldn’t move those copies in your collection.")).toBeTruthy(),
      )
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toHaveLength(1)
      moveSpy.mockRestore()

      mockSyncVersionWrite.mockRejectedValueOnce(
        new ConvexError({ code: "invalid_revision", message: "Source failed" }),
      )
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-place-${binder.id}`,
        ),
      )
      await waitFor(() => expect(view.getByText("Source failed")).toBeTruthy())
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
      expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([])
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])

      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(view.getByTestId("deck-action-place-new"))
      collectionStore.moveCollectionCopies(
        listCollectionEntries({ game: "mtg", binderId: "deck-key-1" }).map((entry) => ({
          id: entry.id,
          quantity: entry.quantity,
        })),
        undefined,
      )
      fireEvent.changeText(view.getByTestId("place-name-input"), "Never Created")
      fireEvent.press(view.getByTestId("place-name-submit"))
      await waitFor(() =>
        expect(
          view.getByText("None of the selected cards are in this deck’s copies."),
        ).toBeTruthy(),
      )
      expect(listBinders("binder").find((b) => b.name === "Never Created")).toBeUndefined()
      expect(view.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
    })

    it("supports + New place inside Other places to create a binder and move cards into it", async () => {
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(view.getByTestId("deck-action-place-new"))

      fireEvent.changeText(view.getByTestId("place-name-input"), "Red Staples")
      fireEvent.press(view.getByTestId("place-name-submit"))

      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Red Staples",
        ),
      )
      const created = listBinders("binder").find((b) => b.name === "Red Staples")
      expect(created).toBeTruthy()
      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(listCollectionEntries({ game: "mtg", binderId: created?.id })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
    })

    it("does not rescan collection or rebuild ownership views on each selection toggle", () => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")

      const listSpy = jest.spyOn(collectionStore, "listCollectionEntries")
      const ownershipViewsSpy = jest.spyOn(deckOwnership, "computeDeckOwnershipViews")

      fireEvent.press(view.getByTestId("deck-card-row-main:scry-sol"))
      fireEvent.press(view.getByTestId("deck-card-row-main:scry-sol"))
      fireEvent.press(view.getByTestId("deck-card-row-main:scry-bolt"))

      expect(listSpy).not.toHaveBeenCalled()
      expect(ownershipViewsSpy).not.toHaveBeenCalled()
      listSpy.mockRestore()
      ownershipViewsSpy.mockRestore()
    })

    it("locks version switching during selection and clears selection when version changes", () => {
      mockDetail.value = {
        ...mockDetail.value,
        versions: [mainVersion, sideboardVersion],
        version: mainVersion,
      }
      const view = renderDetail()
      expect(view.getByTestId("deck-version-button").props.accessibilityRole).toBe("button")

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      expect(view.getByTestId("deck-version-button").props.accessibilityRole).toBeUndefined()

      mockDetail.value = {
        ...mockDetail.value,
        versions: [mainVersion, sideboardVersion],
        version: sideboardVersion,
      }
      view.rerender(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
        </ThemeProvider>,
      )
      expect(view.queryByTestId("deck-selection-done")).toBeNull()
    })

    it("removes selected cards from the deck draft while leaving collection untouched", () => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-remove"))

      expect(view.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(view.getByText("Undo")).toBeTruthy()
      expect(listCollectionEntries({ game: "mtg" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
    })

    it("persists the transfer record before the first write and resumes both interrupted destination and source removal across remount", async () => {
      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") {
            return {
              decks: [
                {
                  _id: "deck-2",
                  deckKey: "deck-key-2",
                  name: "Izzet",
                  format: "modern",
                  game: "mtg",
                  updatedAt: 5,
                },
              ],
            }
          }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 4 },
            cards: [],
          }
        }),
      }

      const key = accountTransferKey(undefined, "deck-1")
      let persistedBeforeDestWrite: ReturnType<typeof loadPersistedTransfer>
      let firstDestOpId: string | undefined
      mockSyncVersionWrite.mockImplementationOnce(async (args) => {
        persistedBeforeDestWrite = loadPersistedTransfer(key)
        firstDestOpId = args.operationId
        throw new Error("Connection dropped mid-destination")
      })

      const firstView = renderDetail()
      fireEvent(firstView.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      await waitFor(() =>
        expect(mockConvexClient?.query).toHaveBeenCalledWith("decks.listMine", {}),
      )
      fireEvent.press(firstView.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(firstView.getByTestId("deck-move-selected-sheet")).getByTestId(
          "deck-action-deck-synced-deck-2",
        ),
      )

      await waitFor(() => expect(firstView.getByTestId("deck-transfer-retry")).toBeTruthy())
      expect(persistedBeforeDestWrite).toMatchObject({
        stage: "destination",
        destinationVersionId: "v-2",
        destinationExpectedRevision: 4,
        destinationOperationId: firstDestOpId,
      })
      firstView.unmount()

      const reopened = renderDetail()
      expect(reopened.getByTestId("deck-transfer-recovery")).toHaveTextContent(
        "A move to Izzet was interrupted.",
      )
      expect(reopened.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish move")

      mockSyncVersionWrite
        .mockResolvedValueOnce({
          deckId: "deck-2",
          versionId: "v-2",
          revision: 5,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 1,
          cardQuantity: 2,
          deleted: false,
          updatedAt: 1,
        })
        .mockRejectedValueOnce(new Error("Source write failed after resume"))

      fireEvent.press(reopened.getByTestId("deck-transfer-retry"))
      await waitFor(() =>
        expect(reopened.getByTestId("deck-transfer-recovery")).toHaveTextContent(
          "Moved to Izzet, but couldn’t finish removing them from this deck.",
        ),
      )
      expect(mockSyncVersionWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          deckId: "deck-2",
          versionId: "v-2",
          operationId: firstDestOpId,
          expectedRevision: 4,
        }),
      )
      reopened.unmount()

      const thirdView = renderDetail()
      expect(thirdView.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish removing")
      fireEvent.press(thirdView.getByTestId("deck-transfer-retry"))
      await waitFor(() =>
        expect(thirdView.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Izzet",
        ),
      )
      expect(loadPersistedTransfer(key)).toBeUndefined()
      expect(thirdView.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
    })

    it("blocks cross-destination moves when the deck has unsaved card changes while keeping section moves enabled", () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])

      const view = renderDetail()
      changeCopies(view, "Sol Ring", "increment")
      expect(view.getByTestId("deck-draft-bar")).toBeTruthy()

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      const sheet = within(view.getByTestId("deck-move-selected-sheet"))

      const targetDeckRow = sheet.getByTestId(`deck-action-deck-local-${targetLocal.localId}`)
      const targetPlaceRow = sheet.getByTestId(`deck-action-place-${binder.id}`)
      expect(targetDeckRow.props.accessibilityState?.disabled).toBe(true)
      expect(targetPlaceRow.props.accessibilityState?.disabled).toBe(true)
      expect(sheet.getAllByText("Save or discard your card changes first.").length).toBeGreaterThan(
        0,
      )

      fireEvent.press(targetDeckRow)
      fireEvent.press(targetPlaceRow)
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([])
      expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([])

      fireEvent.press(sheet.getByTestId("deck-action-section-sideboard"))
      expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Sideboard")
      expect(view.getByTestId("deck-card-row-sideboard:scry-bolt")).toBeTruthy()
    })

    it("subtracts only the transferred quantities on retry when a concurrent edit raises the source quantity", async () => {
      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") {
            return {
              decks: [
                {
                  _id: "deck-2",
                  deckKey: "deck-key-2",
                  name: "Izzet",
                  format: "modern",
                  game: "mtg",
                  updatedAt: 5,
                },
              ],
            }
          }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 2 },
            cards: [],
          }
        }),
      }
      mockSyncVersionWrite
        .mockResolvedValueOnce({
          deckId: "deck-2",
          versionId: "v-2",
          revision: 3,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 1,
          cardQuantity: 2,
          deleted: false,
          updatedAt: 1,
        })
        .mockResolvedValueOnce({
          status: "conflict",
          version: {
            deckId: "deck-1",
            versionId: "version-1",
            revision: 2,
            versionNumber: 1,
            name: "Main",
            note: "",
            fingerprint: "fp",
            cardCount: 2,
            cardQuantity: 4,
            deleted: false,
            updatedAt: 1,
          },
        })
        .mockResolvedValueOnce({
          status: "conflict",
          version: {
            deckId: "deck-2",
            versionId: "v-2",
            revision: 4,
            versionNumber: 1,
            name: "Main",
            note: "",
            fingerprint: "fp",
            cardCount: 1,
            cardQuantity: 3,
            deleted: false,
            updatedAt: 2,
          },
        })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      await waitFor(() =>
        expect(mockConvexClient?.query).toHaveBeenCalledWith("decks.listMine", {}),
      )
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          "deck-action-deck-synced-deck-2",
        ),
      )

      await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())

      mockDetail.value = {
        ...mockDetail.value,
        version: {
          ...mainVersion,
          _id: "version-1",
          versionNumber: 1,
          name: "v1",
          syncRevision: 2,
        },
        cards: [{ ...bolt, quantity: 3 }, solRing],
      }
      view.rerender(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} />
        </ThemeProvider>,
      )

      fireEvent.press(view.getByTestId("deck-transfer-retry"))
      await waitFor(() =>
        expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Izzet"),
      )
      expect(mockSyncVersionWrite).toHaveBeenLastCalledWith(
        expect.objectContaining({
          deckId: "deck-1",
          versionId: "version-1",
          expectedRevision: 2,
          cards: [
            expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
            expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
          ],
        }),
      )
    })

    it("blocks cross-destination moves when the account source is offline or has queued version writes", () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      mockDeckSyncState.enabled = true
      mockVersionCardWriteState.pending = [
        {
          operationId: "op-pending",
          deckId: "deck-1",
          versionId: "version-1",
          expectedRevision: 0,
          cards: [bolt, solRing],
        },
      ]

      const access = {
        ready: true,
        loading: false,
        signedIn: true,
        ownerId: "owner-a",
        request: jest.fn(),
      }
      const view = render(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
        </ThemeProvider>,
      )

      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      const pendingSheet = within(view.getByTestId("deck-move-selected-sheet"))
      const localRowWhilePending = pendingSheet.getByTestId(
        `deck-action-deck-local-${targetLocal.localId}`,
      )
      expect(localRowWhilePending.props.accessibilityState?.disabled).toBe(true)
      expect(pendingSheet.getByText("Waiting for your changes to sync.")).toBeTruthy()
      fireEvent.press(localRowWhilePending)
      expect(mockVersionCardUpdate).not.toHaveBeenCalled()
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([])

      mockVersionCardWriteState.pending = []
      mockConnectionState.isWebSocketConnected = false
      view.rerender(
        <ThemeProvider initialContext="light">
          <DeckDetailScreen deckId="deck-1" onBack={jest.fn()} access={access} />
        </ThemeProvider>,
      )
      const offlineSheet = within(view.getByTestId("deck-move-selected-sheet"))
      const localRowWhileOffline = offlineSheet.getByTestId(
        `deck-action-deck-local-${targetLocal.localId}`,
      )
      expect(localRowWhileOffline.props.accessibilityState?.disabled).toBe(true)
      expect(offlineSheet.getByText("Reconnect to continue.")).toBeTruthy()
      fireEvent.press(localRowWhileOffline)
      expect(mockVersionCardUpdate).not.toHaveBeenCalled()
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([])
    })

    it("surfaces a persisted physical-copy retry notice when moving physical copies between built decks fails", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      const targetKey = targetLocal.deckKey ?? targetLocal.localId
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])
      buildDeck({ deckKey: targetKey, name: "Jeskai", game: "mtg" }, [])

      const physicalSpy = jest
        .spyOn(deckOwnership, "moveDeckCardsFromPlace")
        .mockImplementationOnce(() => {
          throw new Error("Collection locked")
        })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() =>
        expect(view.getByTestId("deck-transfer-physical-recovery")).toHaveTextContent(
          "Moved cards to Jeskai, but their physical copies are still in this deck.",
        ),
      )
      expect(view.queryByTestId("deck-moved-notice")).toBeNull()
      expect(view.getByTestId("deck-transfer-retry")).toHaveTextContent("Move copies")
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      physicalSpy.mockRestore()
      view.unmount()

      const reopened = renderDetail()
      expect(reopened.getByTestId("deck-transfer-physical-recovery")).toBeTruthy()
      fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

      await waitFor(() =>
        expect(reopened.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Jeskai",
        ),
      )
      expect(reopened.queryByTestId("deck-transfer-physical-recovery")).toBeNull()
      expect(listCollectionEntries({ game: "mtg", binderId: targetKey })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([])
    })

    it("aborts account transfer before touching any destination when journal persistence returns false", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      const saveSpy = jest.spyOn(storageUtils, "save").mockReturnValue(false)

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() => expect(view.getByText("Couldn’t move those cards.")).toBeTruthy())
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([])
      expect(mockSyncVersionWrite).not.toHaveBeenCalled()
      saveSpy.mockRestore()
    })

    it("advances interrupted local and place destination stages to source removal when local receipts already exist", async () => {
      const boltCard = { ...bolt, board: "main" as const }
      const targetLocal = saveGuestDeck(
        {
          name: "Jeskai",
          game: "mtg",
          format: "modern",
          cards: [
            { name: "Lightning Bolt", quantity: 2, scryfallId: "scry-bolt", section: "main" },
          ],
        },
        { operationId: "op-acc-dest-local" },
      )
      const key = accountTransferKey(undefined, "deck-1")
      savePersistedTransfer(key, {
        schemaVersion: 1,
        kind: "deck",
        stage: "destination",
        sourceVersionId: "version-1",
        sourceExpectedRevision: 0,
        sourceOperationId: "op-acc-src-local",
        destinationOperationId: "op-acc-dest-local",
        targetKind: "local",
        targetId: targetLocal.localId,
        targetDeckKey: targetLocal.deckKey,
        targetName: "Jeskai",
        deltas: [{ key: "main:scry-bolt", quantity: 2 }],
        movingCards: [boltCard],
        count: 2,
        createdAt: 100,
      })

      const localView = renderDetail()
      expect(localView.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish move")
      fireEvent.press(localView.getByTestId("deck-transfer-retry"))

      await waitFor(() =>
        expect(localView.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Jeskai",
        ),
      )
      expect(loadGuestDeck(targetLocal.localId)?.deck.cards).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      expect(localView.queryByTestId("deck-card-row-main:scry-bolt")).toBeNull()
      expect(loadPersistedTransfer(key)).toBeUndefined()
      localView.unmount()

      const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])
      collectionStore.moveCollectionCopies(
        [{ id: boltEntry.id, quantity: 2 }],
        binder.id,
        100,
        "op-acc-dest-place",
      )
      savePersistedTransfer(key, {
        schemaVersion: 1,
        kind: "place",
        stage: "destination",
        sourceVersionId: "version-1",
        sourceExpectedRevision: 0,
        sourceOperationId: "op-acc-src-place",
        destinationOperationId: "op-acc-dest-place",
        targetKind: "place",
        targetId: binder.id,
        targetName: "Trade Binder",
        deltas: [{ key: "main:scry-bolt", quantity: 2 }],
        movingCards: [boltCard],
        count: 2,
        createdAt: 200,
      })

      const placeView = renderDetail()
      fireEvent.press(placeView.getByTestId("deck-transfer-retry"))
      await waitFor(() =>
        expect(placeView.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Trade Binder",
        ),
      )
      expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
      ])
      expect(loadPersistedTransfer(key)).toBeUndefined()
    })

    it("persists rolling_back with deterministic rollbackOperationId on lost rollback ack and retries rollback without touching source", async () => {
      mockConvexClient = {
        query: jest.fn(async (ref: string) => {
          if (ref === "decks.listMine") {
            return {
              decks: [
                {
                  _id: "deck-2",
                  deckKey: "deck-key-2",
                  name: "Izzet",
                  format: "modern",
                  game: "mtg",
                  updatedAt: 5,
                },
              ],
            }
          }
          return {
            deck: {
              _id: "deck-2",
              deckKey: "deck-key-2",
              name: "Izzet",
              game: "mtg",
              format: "modern",
            },
            version: { _id: "v-2", versionNumber: 1, syncRevision: 2 },
            cards: [],
          }
        }),
      }
      let firstRollbackOpId: string | undefined
      mockSyncVersionWrite
        .mockResolvedValueOnce({
          deckId: "deck-2",
          versionId: "v-2",
          revision: 3,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 1,
          cardQuantity: 2,
          deleted: false,
          updatedAt: 1,
        })
        .mockResolvedValueOnce({
          status: "conflict",
          version: {
            deckId: "deck-1",
            versionId: "version-1",
            revision: 2,
            versionNumber: 1,
            name: "Main",
            note: "",
            fingerprint: "fp",
            cardCount: 2,
            cardQuantity: 3,
            deleted: false,
            updatedAt: 1,
          },
        })
        .mockImplementationOnce(async (args) => {
          firstRollbackOpId = args.operationId
          throw new Error("Rollback ack lost")
        })

      const key = accountTransferKey(undefined, "deck-1")
      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      await waitFor(() =>
        expect(mockConvexClient?.query).toHaveBeenCalledWith("decks.listMine", {}),
      )
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          "deck-action-deck-synced-deck-2",
        ),
      )

      await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())
      expect(firstRollbackOpId).toBeTruthy()
      expect(loadPersistedTransfer(key)).toMatchObject({
        stage: "rolling_back",
        rollbackOperationId: firstRollbackOpId,
        rollbackTargetVersionId: "v-2",
        rollbackExpectedRevision: 3,
      })
      view.unmount()

      mockSyncVersionWrite.mockClear()
      let retryRollbackOpId: string | undefined
      mockSyncVersionWrite.mockImplementationOnce(async (args) => {
        retryRollbackOpId = args.operationId
        return {
          deckId: "deck-2",
          versionId: "v-2",
          revision: 4,
          versionNumber: 1,
          name: "Main",
          note: "",
          fingerprint: "fp",
          cardCount: 0,
          cardQuantity: 0,
          deleted: false,
          updatedAt: 2,
        }
      })

      const reopened = renderDetail()
      expect(reopened.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish move")
      fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

      await waitFor(() => expect(retryRollbackOpId).toBe(firstRollbackOpId))
      expect(loadPersistedTransfer(key)).toBeUndefined()
      expect(reopened.queryByTestId("deck-transfer-recovery")).toBeNull()
      expect(mockSyncVersionWrite).toHaveBeenCalledTimes(1)
      expect(mockSyncVersionWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          deckId: "deck-2",
          versionId: "v-2",
          operationId: firstRollbackOpId,
          expectedRevision: 3,
          cards: [],
        }),
      )
      expect(reopened.getByTestId("deck-card-row-main:scry-bolt")).toBeTruthy()
    })

    it("replays physical_move idempotently on retry after SQLite commit without moving unselected copies", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      const targetKey = targetLocal.deckKey ?? targetLocal.localId
      const boltEntry = addCollectionCard({
        game: "mtg",
        cardId: "ora-bolt",
        printingId: "scry-bolt",
        name: "Lightning Bolt",
        setCode: "fdn",
        collectorNumber: "100",
        quantity: 2,
      })
      buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
        { id: boltEntry.id, quantity: 2 },
      ])
      buildDeck({ deckKey: targetKey, name: "Jeskai", game: "mtg" }, [])

      const movedOneBolt = { ...bolt, board: "main" as const, quantity: 1 }
      deckOwnership.moveDeckCardsFromPlace(
        "mtg",
        "deck-key-1",
        [movedOneBolt],
        targetKey,
        100,
        "op-phys-idemp-1",
      )
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
      ])
      expect(listCollectionEntries({ game: "mtg", binderId: targetKey })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
      ])

      const key = accountTransferKey(undefined, "deck-1")
      savePersistedTransfer(key, {
        schemaVersion: 1,
        kind: "deck",
        stage: "physical_move",
        sourceVersionId: "version-1",
        sourceOperationId: "op-src-done",
        destinationOperationId: "op-dest-done",
        physicalMoveOperationId: "op-phys-idemp-1",
        targetKind: "local",
        targetId: targetLocal.localId,
        targetDeckKey: targetKey,
        targetName: "Jeskai",
        deltas: [{ key: "main:scry-bolt", quantity: 1 }],
        movingCards: [movedOneBolt],
        count: 1,
        createdAt: 100,
      })

      const reopened = renderDetail()
      expect(reopened.getByTestId("deck-transfer-physical-recovery")).toBeTruthy()
      fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

      await waitFor(() =>
        expect(reopened.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 1 card to Jeskai",
        ),
      )
      expect(loadPersistedTransfer(key)).toBeUndefined()
      expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
      ])
      expect(listCollectionEntries({ game: "mtg", binderId: targetKey })).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
      ])
    })

    it("stops before source write when journal transition save fails and replays original sourceOperationId from destination retry", async () => {
      const targetLocal = saveGuestDeck({
        name: "Jeskai",
        game: "mtg",
        format: "modern",
        cards: [],
      })
      const realSave = storageUtils.save
      let saveCall = 0
      const saveSpy = jest.spyOn(storageUtils, "save").mockImplementation((key, value) => {
        saveCall += 1
        if (saveCall === 2) return false
        return realSave(key, value)
      })

      const view = renderDetail()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      fireEvent.press(view.getByTestId("deck-selection-move-to"))
      fireEvent.press(
        within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
          `deck-action-deck-local-${targetLocal.localId}`,
        ),
      )

      await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())
      expect(mockSyncVersionWrite).not.toHaveBeenCalled()
      const key = accountTransferKey(undefined, "deck-1")
      const persisted = loadPersistedTransfer(key)
      expect(persisted?.stage).toBe("destination")
      saveSpy.mockRestore()
      view.unmount()

      mockDetail.value = {
        ...mockDetail.value,
        version: {
          ...mainVersion,
          _id: "version-1",
          versionNumber: 1,
          name: "v1",
          syncRevision: 2,
        },
        cards: [solRing],
      }

      const reopened = renderDetail()
      fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

      await waitFor(() =>
        expect(reopened.getByTestId("deck-moved-notice")).toHaveTextContent(
          "Moved 2 cards to Jeskai",
        ),
      )
      expect(mockSyncVersionWrite).toHaveBeenCalledTimes(1)
      expect(mockSyncVersionWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          deckId: "deck-1",
          versionId: "version-1",
          expectedRevision: 0,
          operationId: persisted?.sourceOperationId,
        }),
      )
      expect(loadPersistedTransfer(key)).toBeUndefined()
    })

    it("clears pending transfer and unlocks the deck when the source version no longer exists", async () => {
      const key = accountTransferKey(undefined, "deck-1")
      const boltCard = { ...bolt, board: "main" as const }
      savePersistedTransfer(key, {
        schemaVersion: 1,
        kind: "deck",
        stage: "source_removal",
        sourceVersionId: "deleted-version-99",
        sourceExpectedRevision: 0,
        sourceOperationId: "op-src-missing-ver",
        destinationOperationId: "op-dest-missing-ver",
        targetKind: "local",
        targetId: "local-any",
        targetName: "Jeskai",
        deltas: [{ key: "main:scry-bolt", quantity: 2 }],
        movingCards: [boltCard],
        count: 2,
        createdAt: 100,
      })

      const view = renderDetail()
      expect(view.getByTestId("deck-transfer-recovery")).toBeTruthy()
      fireEvent.press(view.getByTestId("deck-transfer-retry"))

      await waitFor(() => expect(loadPersistedTransfer(key)).toBeUndefined())
      expect(view.queryByTestId("deck-transfer-recovery")).toBeNull()
      expect(view.queryByText("This deck changed while moving. No cards were moved.")).toBeNull()
      expect(mockSyncVersionWrite).not.toHaveBeenCalled()
      fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
      expect(view.getByTestId("deck-selection-done")).toBeTruthy()
    })
  })
})
