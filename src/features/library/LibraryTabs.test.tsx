import type { ComponentProps } from "react"
import { router } from "expo-router"
import { act, render } from "@testing-library/react-native"

import type { AppTab } from "@/components/AppTabBar"
import type { DeckLibrary } from "@/features/decks/DeckLibrary"

import { LibraryTabs } from "./LibraryTabs"

type DeckSelection = Parameters<ComponentProps<typeof DeckLibrary>["onSelect"]>[0]

const mockFocusCallbacks = new Set<() => (() => void) | void>()
const mockDeckLibrary = jest.fn(
  (_props: { onAddDeck: () => void; onSelect: (deck: DeckSelection) => void }) => null,
)
const mockTabBar = jest.fn(
  (_props: { tab: AppTab; showEvents?: boolean; onSelect: (tab: AppTab) => void }) => null,
)
const mockHistoryTab = jest.fn((_props: { active?: boolean }) => null)
const mockEventsTab = jest.fn(() => null)
let mockEventsEntry: (() => void) | undefined

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), push: jest.fn() },
  useFocusEffect: (cb: () => (() => void) | void) => {
    mockFocusCallbacks.add(cb)
  },
}))

jest.mock("@/components/AppTabBar", () => ({
  AppTabBar: (props: { tab: AppTab; showEvents?: boolean; onSelect: (tab: AppTab) => void }) =>
    mockTabBar(props),
}))

jest.mock("@/components/AppUtilityMenu", () => ({
  AppUtilityHeaderButton: () => null,
}))

jest.mock("@/features/auth/useAccountEntry", () => ({
  useAccountEntry: () => ({ accountEntry: "sign-in", onAccount: jest.fn() }),
}))

jest.mock("@/features/events/openEvents", () => ({
  useEventsEntry: () => mockEventsEntry,
}))

jest.mock("@/features/history/HistoryTab", () => ({
  HistoryTab: (props: { active?: boolean }) => mockHistoryTab(props),
}))

jest.mock("@/features/events/EventsTab", () => ({
  EventsTab: () => mockEventsTab(),
}))

type CollectionProps = {
  surface?: "myCards" | "search"
  game: string
  onGameChange: (game: string) => void
  onSelectDeck?: (deck: DeckSelection) => void
  onAddDeck?: () => void
}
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
    mockTabBar.mockClear()
    mockHistoryTab.mockClear()
    mockEventsTab.mockClear()
    mockEventsEntry = undefined
  })

  it("uses router.navigate and ignores duplicate taps until focus returns", () => {
    render(<LibraryTabs initial="cards" back={{ label: "Back", onPress: jest.fn() }} />)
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

  it("mounts History and Events tabs lazily on selection and passes showEvents", () => {
    mockEventsEntry = jest.fn()
    render(<LibraryTabs initial="cards" back={{ label: "Back", onPress: jest.fn() }} />)
    expect(mockTabBar.mock.lastCall?.[0].showEvents).toBe(true)
    expect(mockHistoryTab).not.toHaveBeenCalled()
    expect(mockEventsTab).not.toHaveBeenCalled()

    act(() => mockTabBar.mock.lastCall?.[0].onSelect("history"))
    expect(mockHistoryTab).toHaveBeenCalled()
    expect(mockEventsTab).not.toHaveBeenCalled()

    act(() => mockTabBar.mock.lastCall?.[0].onSelect("events"))
    expect(mockEventsTab).toHaveBeenCalled()
  })

  it("opens Search visibly when a focus shortcut switches tabs on an already-mounted LibraryTabs", () => {
    mockPrerelease = true
    try {
      const view = render(
        <LibraryTabs
          initial="cards"
          focus="1"
          back={{ label: "Back", onPress: jest.fn() }}
          cardsGame="pokemon"
        />,
      )
      expect(mockTabBar.mock.lastCall?.[0].tab).toBe("cards")

      view.rerender(
        <LibraryTabs
          initial="search"
          focus="2"
          back={{ label: "Back", onPress: jest.fn() }}
          cardsGame="pokemon"
        />,
      )

      expect(mockTabBar.mock.lastCall?.[0].tab).toBe("search")
      const latestSearch = [...mockCollection.mock.calls]
        .reverse()
        .find(([props]) => props.surface === "search")?.[0]
      expect(latestSearch).toEqual(expect.objectContaining({ surface: "search", game: "pokemon" }))
    } finally {
      mockPrerelease = false
    }
  })
})

// why: the scanner lives in the collection; remounting it per game dismissed and re-presented the scanner Modal.
test("switching the cards game keeps the collection mounted", () => {
  mockCollection.mockClear()
  mockCollectionMounted.mockClear()
  mockPrerelease = true
  try {
    render(
      <LibraryTabs initial="cards" back={{ label: "Back", onPress: jest.fn() }} cardsGame="mtg" />,
    )
    const myCardsCall = mockCollection.mock.calls.find(
      ([props]) => props.surface === "myCards",
    )?.[0]
    expect(myCardsCall?.game).toBe("mtg")

    act(() => myCardsCall?.onGameChange("pokemon"))

    const latestMyCards = [...mockCollection.mock.calls]
      .reverse()
      .find(([props]) => props.surface === "myCards")?.[0]
    expect(latestMyCards?.game).toBe("pokemon")
    expect(mockCollectionMounted).toHaveBeenCalledTimes(1)
  } finally {
    mockPrerelease = false
  }
})
