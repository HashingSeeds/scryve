import { render } from "@testing-library/react-native"

import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { addCollectionCard, createBinder } from "./collectionStore"
import { PlaceScreen } from "./PlaceScreen"

type SearchProps = {
  game: string
  onGameChange?: (game: string) => void
  collection: { headerTitle?: string; headerTitleActions?: readonly unknown[] }
}
const mockCardSearch = jest.fn((_: SearchProps) => null)

jest.mock("@/features/decks/CardSearchScreen", () => ({
  CardSearch: (props: SearchProps) => mockCardSearch(props),
}))
jest.mock("./CollectionScanner", () => ({ CollectionScanner: () => null, scanStart: jest.fn() }))
jest.mock("./CollectionClaimPrompt", () => ({ CollectionClaimPrompt: () => null }))
jest.mock("./catalogSync", () => ({ useCatalogSync: () => ({ version: 0, syncing: false }) }))
jest.mock("convex/react", () => ({
  useAction: () => jest.fn(),
  useConvex: () => undefined,
  useConvexConnectionState: () => undefined,
}))
jest.mock("expo-router", () => ({ router: {} }))
jest.mock("expo-router/react-navigation", () => ({
  NavigationContext: jest.requireActual("react").createContext(undefined),
  NavigationRouteContext: jest.requireActual("react").createContext(undefined),
  useIsFocused: () => true,
}))

const addCard = (game: string, binderId: string) =>
  addCollectionCard({
    game,
    binderId,
    cardId: `${game}-card`,
    printingId: `${game}-printing`,
    name: "Card",
    setCode: "set",
    collectorNumber: "1",
  })

function openBinder(binderId: string) {
  mockCardSearch.mockClear()
  render(
    <ThemeProvider>
      <PlaceScreen view={{ kind: "place", binderId }} system="all" startsUnconfirmed={false} />
    </ThemeProvider>,
  )
  return mockCardSearch.mock.lastCall![0]
}

describe("PlaceScreen", () => {
  beforeEach(() => localCardDb.clearAll())

  it("offers other games in a mixed binder's header, and none when its cards are all one game", () => {
    const binder = createBinder({ kind: "binder", name: "Box" })
    addCard("mtg", binder.id)

    const oneGame = openBinder(binder.id)
    expect(oneGame.game).toBe("mtg")
    expect(oneGame.collection.headerTitle).toBe("")
    expect(oneGame.collection.headerTitleActions).toEqual([])
    expect(oneGame.onGameChange).toBeUndefined()

    addCard("pokemon", binder.id)
    const mixed = openBinder(binder.id)
    expect(mixed.collection.headerTitle).toBe("All")
    expect(mixed.collection.headerTitleActions).not.toHaveLength(0)
    expect(mixed.onGameChange).toBeDefined()
  })
})
