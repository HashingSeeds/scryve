import type { ReactNode } from "react"

import type {
  ConnectedFirstPlayer,
  ConnectedGameStatus,
  ConnectedMatch,
} from "@/features/connected/model"
import { SyncLatency } from "@/features/connected/syncLatency"
import { createTableActions, type TableRuntime } from "@/features/game/tableRuntime"
import { ThemeProvider } from "@/theme/context"

import type { PlayerGridLayoutVariant } from "../../convex/lib/layouts"
import type { TableState } from "../../convex/lib/table"

type ActiveConnectedGame = {
  publicId: string
  status: "lobby" | "active"
  ruleset: string
  playerCount?: number
  isHost?: boolean
  updatedAt?: number
}

type LobbyPlayer = {
  playerId?: string
  seat: number
  displayName: string
  color: string
  shape?: string
  proShape?: string
  foil?: boolean
  currentLife?: number
  controlledByMe?: boolean
  deckVersionId?: string
  eliminatedByCommanderDamage?: boolean
  partners?: boolean
  deckPartners?: boolean
}

type LobbyProjection = {
  system?: string
  publicId: string
  status: ConnectedGameStatus
  playerCount: number
  startingLife: number
  ruleset: string
  isHost: boolean
  deckRequired?: boolean
  invitation?: { token: string; manualCode: string } | null
  players: LobbyPlayer[]
  commanderDamage?: {
    totals: Array<{ fromPlayerId: string; toPlayerId: string; commander?: 1; total: number }>
    pendingClaims: Array<{
      claimId: string
      operationId: string
      fromPlayerId: string
      toPlayerId: string
      commander?: 1
      delta: number
      clientCreatedAt: number
      createdAt: number
    }>
    eliminatedPlayerIds: string[]
  }
}

type SeatDeck = {
  _id: string
  name: string
  versions: { _id: string; versionNumber: number; name?: string }[]
}

type RuntimePlayer = Required<Pick<LobbyPlayer, "playerId" | "controlledByMe" | "currentLife">> &
  Omit<LobbyPlayer, "playerId" | "controlledByMe" | "currentLife"> & {
    pendingDelta: number
  }

type RuntimeActionEvent = {
  type?: "life.changed" | "commanderDamage.submitted" | "commanderDamage.resolved"
  operationId: string
  gameId?: string
  clientCreatedAt?: number
  playerId?: string
  fromPlayerId?: string
  toPlayerId?: string
  delta?: number
  accepted?: boolean
}

export type MockConnectedRuntime = TableRuntime & {
  status: "loading" | "ready" | "unavailable"
  source: "cache" | "remote"
  message?: string
  projection: {
    schemaVersion: 1
    publicId: string
    status: ConnectedGameStatus
    playerCount: number
    startingLife: number
    ruleset: string
    system?: LobbyProjection["system"]
    isHost: boolean
    lifeEditing?: "anyone"
    layout?: PlayerGridLayoutVariant
    rematchPublicId?: string
    firstPlayer?: ConnectedFirstPlayer
    match?: ConnectedMatch
    allDeviceClaimed?: true
    minSetupPlayers?: number
    eventSequence: number
    preplayEventCount?: number
    serverUpdatedAt: number
    recentOperationIds: string[]
    commanderDamage?: LobbyProjection["commanderDamage"]
    invitation?: { token: string; manualCode: string; expiresAt: number }
    table: TableState
    players: RuntimePlayer[]
  }
  pending: Array<{ event: RuntimeActionEvent; queuedAt?: number }>
  failed: Array<{ action: { event: RuntimeActionEvent }; reason: string }>
  connectionStatus: "connected" | "offline" | "syncing"
  changeLife: jest.Mock
  undoLife: jest.Mock
  undoTable: jest.Mock
  submitCommanderDamage: jest.Mock
  finish: jest.Mock
  abandon: jest.Mock
  dismissFailed: jest.Mock
  changeError?: string
  finishError?: string
  finishing: boolean
  latency: SyncLatency
}

export const mockClaimSeat = jest.fn(
  async (): Promise<{ publicId: string; seat: number; guestToken?: string } | null> => ({
    publicId: "game-public",
    seat: 2,
  }),
)
export const mockClaimGuestSeat = jest.fn(async () => ({
  publicId: "game-public",
  status: "claimed" as const,
}))
export const mockClaimableSeats = jest.fn(
  async (): Promise<
    { publicId: string; mode: string; seats: number[] } | { invalid: true; seats: number[] }
  > => ({ publicId: "game-public", mode: "connected", seats: [] }),
)
export const mockLookupInvite = jest.fn(
  async (): Promise<
    | { found: true; system?: string; format: string; playerCount: number }
    | { found: false; updateRequired?: true; message?: string }
  > => ({ found: true, system: "mtg", format: "commander", playerCount: 4 }),
)
export const mockSyncUser = jest.fn(async () => "user")
export const mockStart = jest.fn(async () => ({ publicId: "game-public" }))
export const mockLeave = jest.fn(async () => ({ publicId: "game-public", left: true }))
export const mockEndMatch = jest.fn(async () => ({ publicId: "game-public" }))
export const mockAbandon = jest.fn(async () => ({ publicId: "game-public" }))
export const mockUpdateLobbySettings = jest.fn(async () => undefined)
export const mockUpdateGameSetup = jest.fn(async () => ({ publicId: "game-public" }))
export const mockSetAppearance = jest.fn(async () => ({ color: "#41476E", shape: "square" }))
export const mockSetSeatPartners = jest.fn(async () => null)
export const mockSelectDeck = jest.fn(async () => undefined)
export const mockCreateLobby = jest.fn(async () => ({
  publicId: "new-game",
  inviteToken: "A".repeat(43),
  manualCode: "AB12CD",
}))
export const mockMigrate = jest.fn(async () => ({ isDone: true, continueCursor: "done" }))
export const mockReportPlayer = jest.fn(async () => ({ blocked: true, held: false }))
export const mockBlockPlayer = jest.fn(async () => ({ blocked: true }))
export const mockChangeLife = jest.fn()
export const mockUndoLife = jest.fn()
export const mockSubmitCommanderDamage = jest.fn(async () => undefined)
export const mockDismissFailed = jest.fn()
export const mockFinish = jest.fn(async () => true)
export const mockRuntimeAbandon = jest.fn(async () => true)

function defaultProjection(): LobbyProjection {
  return {
    publicId: "game-public",
    status: "active",
    playerCount: 2,
    startingLife: 40,
    ruleset: "commander",
    system: "mtg",
    isHost: false,
    players: [
      { seat: 1, displayName: "Ada", color: "#7C3AED", currentLife: 40 },
      { seat: 2, displayName: "Grace", color: "#2563EB", currentLife: 40 },
    ],
  }
}

function defaultRuntime(): MockConnectedRuntime {
  const { invitation: _lobbyInvitation, ...projection } = defaultProjection()
  return {
    status: "ready",
    source: "remote",
    projection: {
      schemaVersion: 1,
      ...projection,
      eventSequence: 0,
      serverUpdatedAt: 1,
      recentOperationIds: [],
      table: { designations: {}, players: {} },
      players: [
        {
          playerId: "player-1",
          seat: 1,
          displayName: "Ada",
          color: "#7C3AED",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: true,
        },
        {
          playerId: "player-2",
          seat: 2,
          displayName: "Grace",
          color: "#2563EB",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: false,
        },
      ],
    },
    pending: [],
    failed: [],
    connectionStatus: "connected",
    changeLife: mockChangeLife,
    undoLife: mockUndoLife,
    undoTable: jest.fn(),
    submitCommanderDamage: mockSubmitCommanderDamage,
    finish: mockFinish,
    abandon: mockRuntimeAbandon,
    dismissFailed: mockDismissFailed,
    finishing: false,
    latency: new SyncLatency({ transport: "cloud" }),
    table: { designations: {}, players: {} },
    tableRules: { counters: [], designations: [] },
    ...createTableActions(
      () => null,
      () => false,
    ),
  }
}

export const connectedHarness: {
  activeGames: ActiveConnectedGame[]
  activeGamesStatus: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted"
  paginatedError?: Error
  paginatedArgs: unknown[]
  queryErrors: Set<string>
  projection: LobbyProjection
  runtime: MockConnectedRuntime
  socketConnected: boolean
  convexAuthenticated: boolean
  convexLoading: boolean
  userId?: string
  userLoaded: boolean
  decks: SeatDeck[] | undefined
} = {
  activeGames: [],
  activeGamesStatus: "Exhausted",
  paginatedArgs: [],
  queryErrors: new Set<string>(),
  projection: defaultProjection(),
  runtime: defaultRuntime(),
  socketConnected: true,
  convexAuthenticated: true,
  convexLoading: false,
  userId: "user-a",
  userLoaded: true,
  decks: [],
}

export const mockUseConnectedGame = jest.fn(
  (_publicId: string, _ownerId?: string) => connectedHarness.runtime,
)

export function resetConnectedHarness() {
  jest.clearAllMocks()
  mockClaimSeat.mockReset().mockResolvedValue({ publicId: "game-public", seat: 2 })
  mockClaimGuestSeat.mockReset().mockResolvedValue({ publicId: "game-public", status: "claimed" })
  mockClaimableSeats
    .mockReset()
    .mockResolvedValue({ publicId: "game-public", mode: "connected", seats: [] })
  mockLookupInvite
    .mockReset()
    .mockResolvedValue({ found: true, system: "mtg", format: "commander", playerCount: 4 })
  mockSyncUser.mockReset().mockResolvedValue("user")
  mockStart.mockReset().mockResolvedValue({ publicId: "game-public" })
  mockLeave.mockReset().mockResolvedValue({ publicId: "game-public", left: true })
  mockAbandon.mockReset().mockResolvedValue({ publicId: "game-public" })
  mockEndMatch.mockReset().mockResolvedValue({ publicId: "game-public" })
  mockUpdateLobbySettings.mockReset().mockResolvedValue(undefined)
  mockUpdateGameSetup.mockReset().mockResolvedValue({ publicId: "game-public" })
  mockSetAppearance.mockReset().mockResolvedValue({ color: "#41476E", shape: "square" })
  mockSetSeatPartners.mockReset().mockResolvedValue(null)
  mockSelectDeck.mockReset().mockResolvedValue(undefined)
  mockCreateLobby.mockReset().mockResolvedValue({
    publicId: "new-game",
    inviteToken: "A".repeat(43),
    manualCode: "AB12CD",
  })
  mockMigrate.mockReset().mockResolvedValue({ isDone: true, continueCursor: "done" })
  mockReportPlayer.mockReset().mockResolvedValue({ blocked: true, held: false })
  mockBlockPlayer.mockReset().mockResolvedValue({ blocked: true })
  mockChangeLife.mockReset()
  mockSubmitCommanderDamage.mockReset().mockResolvedValue(undefined)
  mockDismissFailed.mockReset()
  mockFinish.mockReset().mockResolvedValue(true)
  mockRuntimeAbandon.mockReset().mockResolvedValue(true)
  mockUseConnectedGame.mockReset().mockImplementation(() => connectedHarness.runtime)
  connectedHarness.activeGames = []
  connectedHarness.activeGamesStatus = "Exhausted"
  connectedHarness.paginatedError = undefined
  connectedHarness.paginatedArgs = []
  connectedHarness.queryErrors.clear()
  connectedHarness.projection = defaultProjection()
  connectedHarness.runtime = defaultRuntime()
  connectedHarness.socketConnected = true
  connectedHarness.convexAuthenticated = true
  connectedHarness.convexLoading = false
  connectedHarness.userId = "user-a"
  connectedHarness.userLoaded = true
  connectedHarness.decks = []
}

export function createClerkMock() {
  return {
    useUser: () => ({
      isLoaded: connectedHarness.userLoaded,
      user: connectedHarness.userId
        ? {
            id: connectedHarness.userId,
            fullName: "Ada",
            username: "ada_lovelace",
            imageUrl: "https://example.test/a.png",
          }
        : null,
    }),
  }
}

export function createConvexReactMock() {
  return {
    useAction: () => jest.fn(),
    useConvex: () => undefined,
    useConvexAuth: () => ({
      isAuthenticated: connectedHarness.convexAuthenticated,
      isLoading: connectedHarness.convexLoading,
    }),
    useConvexConnectionState: () => ({
      isWebSocketConnected: connectedHarness.socketConnected,
    }),
    useMutation: (reference: unknown) => {
      const name = String(reference)
      if (name.includes("claimableSeats")) return mockClaimableSeats
      if (name.includes("lookupInvite")) return mockLookupInvite
      if (name.includes("claimGuestSeat")) return mockClaimGuestSeat
      if (name.includes("claimSeat")) return mockClaimSeat
      if (name.includes("startGame")) return mockStart
      if (name.includes("leaveMyGame")) return mockLeave
      if (name.includes("endMatch")) return mockEndMatch
      if (name.includes("abandonGame")) return mockAbandon
      if (name.includes("updateLobbySettings")) return mockUpdateLobbySettings
      if (name.includes("updateGameSetup")) return mockUpdateGameSetup
      if (name.includes("setMyAppearance")) return mockSetAppearance
      if (name.includes("setSeatPartners")) return mockSetSeatPartners
      if (name.includes("selectForSeat")) return mockSelectDeck
      if (name.includes("createLobby")) return mockCreateLobby
      if (name.includes("migrateMyGameMemberships") || name.includes("migrateMyHistoryEntries"))
        return mockMigrate
      if (name.includes("reportPlayer")) return mockReportPlayer
      if (name.includes("blockPlayer")) return mockBlockPlayer
      return mockSyncUser
    },
    useQuery: (reference: unknown) => {
      const name = String(reference)
      if (connectedHarness.queryErrors.has(name)) throw new Error(`${name} failed`)
      if (name.includes("listMine"))
        return connectedHarness.decks === undefined ? undefined : { decks: connectedHarness.decks }
      if (name.includes("totalsByKey")) return []
      if (name.includes("integrationManifest.list")) return undefined
      if (name.includes("entitlements.current"))
        return { fullHistory: false, unlimitedDecks: false, deckAnalytics: false }
      return connectedHarness.projection
    },
    usePaginatedQuery: (_reference: unknown, args: unknown) => {
      connectedHarness.paginatedArgs.push(args)
      if (args !== "skip" && connectedHarness.paginatedError) throw connectedHarness.paginatedError
      return {
        results: args === "skip" ? [] : connectedHarness.activeGames,
        status: args === "skip" ? "LoadingFirstPage" : connectedHarness.activeGamesStatus,
        loadMore: jest.fn(),
      }
    },
  }
}

export function createConnectedGameMock() {
  return {
    useConnectedGame: (publicId: string, ownerId?: string) =>
      mockUseConnectedGame(publicId, ownerId),
  }
}

export function createAuthConfigMock() {
  return {
    readPublicCloudConfig: () => ({
      configured: true,
      value: {
        clerkPublishableKey: "public-test-key",
        convexUrl: "https://example.convex.cloud",
        inviteOrigin: "https://play.count.example",
      },
    }),
  }
}

const connectedApi = {
  users: {
    syncCurrent: "users.syncCurrent",
    ensureUsername: "users.ensureUsername",
    setUsername: "users.setUsername",
  },
  games: {
    claimSeat: "games.claimSeat",
    claimGuestSeat: "games.claimGuestSeat",
    claimableSeats: "games.claimableSeats",
    lookupInvite: "games.lookupInvite",
    startGame: "games.startGame",
    leaveMyGame: "games.leaveMyGame",
    endMatch: "games.endMatch",
    abandonGame: "games.abandonGame",
    updateLobbySettings: "games.updateLobbySettings",
    updateGameSetup: "games.updateGameSetup",
    setMyAppearance: "games.setMyAppearance",
    setSeatPartners: "games.setSeatPartners",
    migrateMyGameMemberships: "games.migrateMyGameMemberships",
    activeConnectedGames: "games.activeConnectedGames",
    createLobby: "games.createLobby",
    lobbyProjection: "games.lobbyProjection",
    connectedHistory: "games.connectedHistory",
    migrateMyHistoryEntries: "games.migrateMyHistoryEntries",
  },
  cards: {
    byId: "cards.byId",
    byCatalogId: "cards.byCatalogId",
    byPokemonReference: "cards.byPokemonReference",
    search: "cards.search",
    searchPrintings: "cards.searchPrintings",
  },
  decks: {
    listMine: "decks.listMine",
    selectForSeat: "decks.selectForSeat",
    changesSince: "decks.changesSince",
    syncHead: "decks.syncHead",
  },
  deckStats: { totalsByKey: "deckStats.totalsByKey" },
  moderation: {
    reportPlayer: "moderation.reportPlayer",
    blockPlayer: "moderation.blockPlayer",
  },
  entitlements: { current: "entitlements.current" },
  integrationManifest: { list: "integrationManifest.list" },
}

export function createGeneratedApiMock() {
  return { api: connectedApi }
}

export function createQrCodeMock() {
  return {
    __esModule: true,
    default: ({
      value,
      quietZone,
      size,
      ecl,
    }: {
      value: string
      quietZone: number
      size: number
      ecl: string
    }) => {
      const NativeText = jest.requireActual<typeof import("react-native")>("react-native").Text
      return (
        <NativeText
          testID="invite-qr"
          accessibilityHint={`size-${size}-quiet-zone-${quietZone}-ecl-${ecl}`}
        >
          {value}
        </NativeText>
      )
    },
  }
}

export function themed(children: ReactNode) {
  return <ThemeProvider initialContext="light">{children}</ThemeProvider>
}
