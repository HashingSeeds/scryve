import { act, render } from "@testing-library/react-native"

import { clearCardDetails } from "@/features/decks/cardDetailsCache"
import { createLocalGame } from "@/features/game/domain"
import type { LocalConnectFeed } from "@/screens/NewGameScreen"

import { LocalGamePublishSource } from "./LocalGamePublishSource"

const mockPublish = jest.fn()
const mockQuery = jest.fn()
const mockAction = jest.fn()
let mockConvex: { url: string; query: typeof mockQuery; action: typeof mockAction } | undefined
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => ({ configured: true }) }))
jest.mock("convex/react", () => ({
  useMutation: () => mockPublish,
  useConvex: () => mockConvex,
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
    cards: { byId: "cards.byId" },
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
    clearCardDetails()
    mockConvex = undefined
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

  it("resolves an uncached two-commander deck version and card types before publishing, and recovers after an offline failure", async () => {
    mockConvex = { url: "https://test.convex.cloud", query: mockQuery, action: mockAction }
    mockQuery.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      revision: 1,
      cards: [
        { name: "Tymna the Weaver", scryfallId: "tymna-1", quantity: 1, section: "commander" },
        {
          name: "Kraum, Ludevic's Opus",
          scryfallId: "kraum-1",
          quantity: 1,
          section: "commander",
        },
      ],
    })
    mockAction.mockImplementation(async (_ref, { scryfallId }: { scryfallId: string }) => ({
      scryfallId,
      typeLine: "Legendary Creature — Human",
    }))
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
    mockPublish.mockRejectedValueOnce(new Error("offline"))
    const onPublished = jest.fn()
    const source = renderSource(onPublished, game)

    await act(async () => {
      source.publish()
    })
    expect(mockPublish.mock.calls[0][0].players[0].partners).toBeUndefined()

    await act(async () => {
      source.publish()
    })
    expect(mockPublish).toHaveBeenCalledTimes(2)
    expect(mockPublish.mock.calls[1][0].players[0]).toMatchObject({
      localId: base.players[0].id,
      partners: true,
    })
    expect(mockPublish.mock.calls[1][0].players[1].partners).toBeUndefined()
    expect(onPublished).toHaveBeenCalledTimes(1)
  })

  it("does not mark a Choose-a-Background deck or unresolved commander types as partners", async () => {
    mockConvex = { url: "https://test.convex.cloud", query: mockQuery, action: mockAction }
    mockQuery.mockResolvedValueOnce({
      revision: 1,
      cards: [
        {
          name: "Wilson, Refined Grizzly",
          scryfallId: "wilson-1",
          quantity: 1,
          section: "commander",
        },
        { name: "Raised by Giants", scryfallId: "bg-1", quantity: 1, section: "commander" },
      ],
    })
    mockAction.mockImplementation(async (_ref, { scryfallId }: { scryfallId: string }) => ({
      scryfallId,
      typeLine:
        scryfallId === "bg-1"
          ? "Legendary Enchantment — Background"
          : "Legendary Creature — Bear Warrior",
    }))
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
        ownerId: "user-bg",
        mePlayerId: base.players[0].id,
        deckVersionId: "deck-version-bg",
      },
    }
    const onPublished = jest.fn()
    const source = renderSource(onPublished, game)

    await act(async () => {
      source.publish()
    })
    expect(mockPublish.mock.calls[0][0].players[0].partners).toBeUndefined()

    mockQuery.mockResolvedValueOnce({
      revision: 1,
      cards: [
        { name: "Unknown One", scryfallId: "missing-1", quantity: 1, section: "commander" },
        { name: "Unknown Two", scryfallId: "missing-2", quantity: 1, section: "commander" },
      ],
    })
    mockAction.mockRejectedValue(new Error("detail lookup failed"))
    const unresolvedBase = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const unresolvedSource = renderSource(jest.fn(), {
      ...unresolvedBase,
      account: {
        ownerId: "user-unresolved",
        mePlayerId: unresolvedBase.players[0].id,
        deckVersionId: "deck-version-unresolved",
      },
    })
    await act(async () => {
      unresolvedSource.publish()
    })
    expect(mockPublish.mock.calls[1][0].players[0].partners).toBeUndefined()
  })
})
