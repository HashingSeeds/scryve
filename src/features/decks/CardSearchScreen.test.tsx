import { act, fireEvent, render } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { CardSearch, type CardSearchCollection } from "./CardSearchScreen"

const mockSearch = jest.fn()
jest.mock("convex/react", () => ({
  useConvex: () => mockConvex,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
const mockConvex = { action: (...args: unknown[]) => mockSearch(...args), query: jest.fn() }
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
jest.mock("@/features/decks/useCardNameIndex", () => ({ useCardNameIndex: () => undefined }))
jest.mock("@/features/decks/useMagicCards", () => ({ useMagicCards: () => undefined }))

const collection: CardSearchCollection = {
  summary: null,
  owned: { view: "all", places: [{ game: "mtg" }], sort: "name" },
  renderEntry: ({ entry }) => <Text text={`owned ${entry.name}`} />,
  catalogDetail: () => undefined,
  catalogAction: () => null,
}

beforeEach(() => {
  jest.useFakeTimers()
  localCardDb.clearAll()
  localCardDb.upsertCollectionEntries(
    ["Opt", "Sol Ring"].map((name, i) => ({
      id: `entry-${i}`,
      game: "mtg",
      cardId: `card-${i}`,
      printingId: `p-${i}`,
      name,
      setCode: "fdn",
      collectorNumber: String(i),
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      createdAt: i,
      updatedAt: i,
    })),
  )
})
afterEach(() => jest.useRealTimers())

it.each(["o:draw", "set:fdn"])("shows the owned cards a %s search finds", async (query) => {
  mockSearch.mockResolvedValue([
    { name: "Opt", scryfallId: "p-0", setCode: "fdn", collectorNumber: "0" },
  ])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearch
        game="mtg"
        format="commander"
        presentation="screen"
        collection={collection}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByText("owned Sol Ring")).toBeTruthy()

  fireEvent.changeText(view.getByTestId("card-search-input"), query)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1_000)
  })

  expect(view.getByText("owned Opt")).toBeTruthy()
  expect(view.queryByText("owned Sol Ring")).toBeNull()
})
