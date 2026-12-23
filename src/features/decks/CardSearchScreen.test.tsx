import { act, fireEvent, render } from "@testing-library/react-native"

import type { ListProps } from "@/components/List"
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

function own(names: readonly string[]) {
  localCardDb.upsertCollectionEntries(
    names.map((name, i) => ({
      id: `entry-${i}`,
      game: "mtg",
      cardId: `card-${name}`,
      printingId: `p-${name}`,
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
})
afterEach(() => jest.useRealTimers())

it.each(["o:draw", "set:fdn"])("shows the owned cards a %s search finds", async (query) => {
  own(["Opt", "Sol Ring"])
  mockSearch.mockResolvedValue([{ name: "Opt", scryfallId: "p-Opt" }])
  const view = await search(query)
  expect(view.getByText("owned Opt")).toBeTruthy()
  expect(view.queryByText("owned Sol Ring")).toBeNull()
})

it("keeps every loaded owned row after a tap on a catalog card", async () => {
  own(Array.from({ length: 250 }, () => "Opt"))
  mockSearch.mockResolvedValue([
    { name: "Opt", scryfallId: "p-Opt" },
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
