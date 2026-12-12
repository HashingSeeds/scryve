import { act, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import type { LocalConnectFeed } from "@/screens/NewGameScreen"

import { LocalGamePublishSource } from "./LocalGamePublishSource"

const mockPublish = jest.fn()
const mockQuery = jest.fn()
let mockConvex: { url: string; query: typeof mockQuery } | undefined
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => ({ configured: true }) }))
jest.mock("convex/react", () => ({
  useMutation: () => mockPublish,
  useConvex: () => mockConvex,
}))
const mockSeatCommanders = jest.fn<{ name?: string; power?: number }[], [unknown]>(() => [])
jest.mock("@/features/decks/seatCommander", () => ({
  ...jest.requireActual("@/features/decks/seatCommander"),
  useSeatCommanders: (deck: unknown) => mockSeatCommanders(deck),
}))
const mockCreateLobbyIdentifiers = jest.fn()
jest.mock("./identifiers", () => ({
  createLobbyIdentifiers: (...args: unknown[]) => mockCreateLobbyIdentifiers(...args),
}))
jest.mock("@/features/game/localPersistence", () => ({
  LocalGameRepository: jest.fn(() => ({ getDeviceId: () => "device-1" })),
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: {
    games: { publishLocalGame: "games.publishLocalGame" },
    decks: { versionCards: "decks.versionCards" },
  },
}))

const identifiers = {
  inviteToken: "t".repeat(43),
  publicId: "published-game-id-00001",
  manualCodeCandidates: ["ABC234"],
}

function publishableGame() {
  return createLocalGame({
    players: [
      { name: "Ada", color: "#FF0000" },
      { name: "Grace", color: "#00FF00" },
    ],
    startingLife: 20,
  })
}

function renderSource(onPublished: jest.Mock, game = publishableGame()) {
  let feed!: LocalConnectFeed
  const ui = (nextGame = game) => (
    <LocalGamePublishSource game={nextGame} onPublished={onPublished}>
      {(next) => {
        feed = next
        return null
      }}
    </LocalGamePublishSource>
  )
  const view = render(ui())
  return {
    publish: () => feed.publish(game.players[0].id),
    rerender: (nextGame = game) => view.rerender(ui(nextGame)),
    get feed() {
      return feed
    },
  }
}

describe("LocalGamePublishSource", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockConvex = undefined
    mockSeatCommanders.mockReturnValue([])
    mockCreateLobbyIdentifiers.mockResolvedValue(identifiers)
    mockPublish.mockResolvedValue({ publicId: identifiers.publicId, manualCode: "ABC234" })
  })

  it("retries with fresh identifiers after a failed generation", async () => {
    mockCreateLobbyIdentifiers
      .mockRejectedValueOnce(new Error("no entropy"))
      .mockResolvedValue(identifiers)
    const onPublished = jest.fn()
    const source = renderSource(onPublished)

    await act(async () => {
      source.publish()
    })
    expect(source.feed.error).toBe("no entropy")
    expect(onPublished).not.toHaveBeenCalled()

    await act(async () => {
      source.publish()
    })
    expect(mockCreateLobbyIdentifiers).toHaveBeenCalledTimes(2)
    expect(onPublished).toHaveBeenCalledWith({
      publicId: identifiers.publicId,
      manualCode: "ABC234",
    })
  })

  it("reuses identifiers when the mutation itself fails", async () => {
    mockPublish.mockRejectedValueOnce(new Error("boom"))
    const onPublished = jest.fn()
    const source = renderSource(onPublished)

    await act(async () => {
      source.publish()
    })
    expect(source.feed.error).toBe("boom")

    await act(async () => {
      source.publish()
    })
    expect(mockCreateLobbyIdentifiers).toHaveBeenCalledTimes(1)
    expect(mockPublish).toHaveBeenCalledTimes(2)
    expect(onPublished).toHaveBeenCalledTimes(1)
  })

  it("carries partners onto the account seat when its local commander deck has two attacking commanders", async () => {
    mockSeatCommanders.mockReturnValue([{ name: "Tymna" }, { name: "Kraum" }])
    const base = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const game = {
      ...base,
      account: {
        ownerId: "user-1",
        mePlayerId: base.players[0].id,
        deckKey: "deck-1",
        deckFingerprint: "fp-1",
      },
    }
    const onPublished = jest.fn()
    const source = renderSource(onPublished, game)

    await act(async () => {
      source.publish()
    })
    expect(mockPublish).toHaveBeenCalledWith(
      expect.objectContaining({
        players: [
          expect.objectContaining({ localId: base.players[0].id, partners: true }),
          expect.not.objectContaining({ partners: true }),
        ],
      }),
    )
  })

  it("loads an uncached account deck version before building the snapshot and keeps the first snapshot on retry", async () => {
    mockConvex = { url: "https://test.convex.cloud", query: mockQuery }
    mockQuery.mockResolvedValueOnce({
      revision: 1,
      cards: [
        { name: "Tymna the Weaver", quantity: 1, section: "commander" },
        { name: "Kraum, Ludevic's Opus", quantity: 1, section: "commander" },
      ],
    })
    const base = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const game = {
      ...base,
      account: {
        ownerId: "user-cold",
        mePlayerId: base.players[0].id,
        deckVersionId: "deck-version-1",
      },
    }
    mockPublish.mockRejectedValueOnce(new Error("network lost"))
    const onPublished = jest.fn()
    const source = renderSource(onPublished, game)

    await act(async () => {
      source.publish()
    })
    expect(mockQuery).toHaveBeenCalledWith("decks.versionCards", { versionId: "deck-version-1" })
    const firstPayload = mockPublish.mock.calls[0][0]
    expect(firstPayload.players[0]).toMatchObject({ localId: base.players[0].id, partners: true })

    mockSeatCommanders.mockReturnValue([])
    source.rerender(game)
    await act(async () => {
      source.publish()
    })
    expect(mockPublish).toHaveBeenCalledTimes(2)
    expect(mockPublish.mock.calls[1][0]).toEqual(firstPayload)
    expect(onPublished).toHaveBeenCalledTimes(1)
  })
})
