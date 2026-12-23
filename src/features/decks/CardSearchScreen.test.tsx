import { act, fireEvent, render } from "@testing-library/react-native"

import type { ListProps } from "@/components/List"
import { Text } from "@/components/Text"
import { collectionTotals } from "@/features/collection/collectionView"
import { catalogDb } from "@/storage/catalogDb"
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

let mockList: ListProps<unknown>
jest.mock("@/components/List", () => ({
  List: (props: ListProps<unknown>) => {
    const { Fragment } = jest.requireActual<typeof import("react")>("react")
    const { Text: RowText } = jest.requireActual<typeof import("react-native")>("react-native")
    mockList = props
    return (
      <Fragment>
        <RowText>{`${props.data?.length} rows`}</RowText>
        {props.data?.map((item, index) => (
          <Fragment key={props.keyExtractor?.(item, index)}>
            {props.renderItem?.({ item, index } as never) as never}
          </Fragment>
        ))}
      </Fragment>
    )
  },
}))

const collection: CardSearchCollection = {
  summary: null,
  owned: { view: "all", places: [{ game: "mtg" }], sort: "name" },
  renderEntry: ({ entry }) => <Text text={`owned ${entry.name}`} />,
  catalogDetail: () => undefined,
  catalogAction: () => null,
}

function own(cards: readonly { name: string; setCode?: string }[]) {
  localCardDb.upsertCollectionEntries(
    cards.map(({ name, setCode = "fdn" }, i) => ({
      id: `entry-${i}`,
      game: "mtg",
      cardId: `card-${name}`,
      printingId: `p-${i}`,
      name,
      setCode,
      collectorNumber: String(i),
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      createdAt: i,
      updatedAt: i,
    })),
  )
}

async function search(query: string) {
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
  fireEvent.changeText(view.getByTestId("card-search-input"), query)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1_000)
  })
  return view
}

beforeEach(() => {
  jest.useFakeTimers()
  localCardDb.clearAll()
  catalogDb.clearAll()
})
afterEach(() => jest.useRealTimers())

it("shows every owned copy of a card a rules search finds, and only the found printing of a set search", async () => {
  own([{ name: "Opt" }, { name: "Opt", setCode: "xln" }, { name: "Sol Ring" }])
  mockSearch.mockResolvedValue([{ name: "Opt", scryfallId: "p-0" }])
  const rules = await search("o:draw")
  expect(rules.getAllByText("owned Opt")).toHaveLength(2)
  expect(rules.queryByText("owned Sol Ring")).toBeNull()
  rules.unmount()

  const set = await search("set:fdn")
  expect(set.getAllByText("owned Opt")).toHaveLength(1)
})

it("filters owned cards by the price of the owned printing", async () => {
  own([{ name: "Opt" }, { name: "Opt" }, { name: "Opt" }])
  catalogDb.replacePrices(
    "mtg",
    [0.5, 5, 50].map((usd, i) => ({
      game: "mtg",
      printingId: `p-${i}`,
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: usd * 100,
      updatedAt: "2026-12-01T00:00:00Z",
    })),
  )
  collectionTotals(["mtg"])
  mockSearch.mockResolvedValue([])
  const view = await search("opt usd>=1 usd<=5")
  expect(view.getAllByText("owned Opt")).toHaveLength(1)
})

it("keeps every loaded owned row after a tap on a catalog card", async () => {
  own(Array.from({ length: 250 }, () => ({ name: "Opt" })))
  mockSearch.mockResolvedValue([
    { name: "Opt", scryfallId: "p-0" },
    { name: "Brainstorm", scryfallId: "p-Brainstorm" },
  ])
  const view = await search("o:draw")
  expect(view.getByText("200 rows")).toBeTruthy()
  act(() => mockList.onEndReached?.({ distanceFromEnd: 0 }))
  expect(view.getByText("252 rows")).toBeTruthy()

  await act(async () => {
    fireEvent.press(view.getByText("Brainstorm"))
    await jest.advanceTimersByTimeAsync(1_000)
  })
  expect(view.getByText("252 rows")).toBeTruthy()
})
