import type { ComponentProps } from "react"
import { router } from "expo-router"
import { act, render } from "@testing-library/react-native"

import type { DeckLibrary } from "@/features/decks/DeckLibrary"

import { LibraryTabs } from "./LibraryTabs"

type DeckSelection = Parameters<ComponentProps<typeof DeckLibrary>["onSelect"]>[0]

const mockFocusCallbacks = new Set<() => (() => void) | void>()
const mockDeckLibrary = jest.fn(
  (_props: { onAddDeck: () => void; onSelect: (deck: DeckSelection) => void }) => null,
)

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), push: jest.fn() },
  useFocusEffect: (cb: () => (() => void) | void) => {
    mockFocusCallbacks.add(cb)
  },
}))

jest.mock("@/components/AppTabBar", () => ({
  AppTabBar: () => null,
}))

jest.mock("@/features/auth/useAccountEntry", () => ({
  useAccountEntry: () => ({ accountEntry: "sign-in", onAccount: jest.fn() }),
}))

type CollectionProps = { game: string; onGameChange: (game: string) => void }
const mockCollection = jest.fn((_props: CollectionProps) => undefined)
const mockCollectionMounted = jest.fn()
jest.mock("@/features/collection/CardsCollection", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react")
  function CardsCollection(props: CollectionProps) {
    mockCollection(props)
    useEffect(() => mockCollectionMounted(), [])
    return null
  }
  return { CardsCollection }
})

jest.mock("@/features/decks/CardSearchScreen", () => ({
  CardSearch: () => null,
}))

jest.mock("@/features/decks/DeckLibrary", () => ({
  DeckLibrary: (props: { onAddDeck: () => void; onSelect: (deck: DeckSelection) => void }) =>
    mockDeckLibrary(props),
}))

jest.mock("@/features/game/localPersistence", () => ({
  localGameRepository: { loadActiveGame: () => null },
}))

let mockPrerelease = false
jest.mock("@/features/updates/appUpdate", () => ({
  prereleaseBuild: () => mockPrerelease,
}))

jest.mock("@/utils/analytics", () => ({
  captureAnalytics: jest.fn(),
}))

function simulateFocusCycle() {
  const cleanups: (() => void)[] = []
  for (const cb of mockFocusCallbacks) {
    const cleanup = cb()
    if (typeof cleanup === "function") cleanups.push(cleanup)
  }
  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}

const sampleDeck: DeckSelection = {
  deckId: "deck-1",
  name: "Atraxa",
  game: "mtg",
  format: "commander",
  cardQuantity: 100,
}

describe("LibraryTabs deck navigation", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFocusCallbacks.clear()
    mockDeckLibrary.mockClear()
  })

  it("uses router.navigate and ignores duplicate taps until focus returns", () => {
    render(<LibraryTabs initial="decks" back={{ label: "Back", onPress: jest.fn() }} />)
    const blur = simulateFocusCycle()
    const props = mockDeckLibrary.mock.lastCall?.[0]
    expect(props).toBeDefined()

    act(() => {
      props?.onSelect(sampleDeck)
      props?.onSelect(sampleDeck)
      props?.onSelect({ ...sampleDeck, deckId: "deck-2" })
      props?.onAddDeck()
    })

    expect(router.push).not.toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalledTimes(1)
    expect(router.navigate).toHaveBeenCalledWith({
      pathname: "/connected/decks/[deckId]",
      params: {
        deckId: "deck-1",
        deckName: "Atraxa",
        deckGame: "mtg",
        deckFormat: "commander",
        deckCardQuantity: "100",
      },
    })

    act(() => {
      blur()
      simulateFocusCycle()
      props?.onSelect({ ...sampleDeck, deckId: "deck-2" })
    })

    expect(router.navigate).toHaveBeenCalledTimes(2)
    expect(router.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pathname: "/connected/decks/[deckId]",
        params: expect.objectContaining({ deckId: "deck-2" }),
      }),
    )
  })
})

// why: the scanner lives in the collection; remounting it per game dismissed and re-presented the scanner Modal.
test("switching the cards game keeps the collection mounted", () => {
  mockPrerelease = true
  try {
    render(
      <LibraryTabs initial="cards" back={{ label: "Back", onPress: jest.fn() }} cardsGame="mtg" />,
    )
    act(() => mockCollection.mock.lastCall?.[0].onGameChange("pokemon"))

    expect(mockCollection.mock.lastCall?.[0].game).toBe("pokemon")
    expect(mockCollectionMounted).toHaveBeenCalledTimes(1)
  } finally {
    mockPrerelease = false
  }
})
