import type { ComponentProps } from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import type { ListProps } from "@/components/List"
import { Text } from "@/components/Text"
import { deckPlace, listCollectionEntries } from "@/features/collection/collectionStore"
import { collectionTotals } from "@/features/collection/collectionView"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import type { CardScanner } from "./CardScanner"
import { CardSearch, type CardSearchCollection } from "./CardSearchScreen"
import { textSearchKey } from "../../../convex/lib/magicDataset"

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
jest.mock("../../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../../modules/card-text-reader"),
  canReadCardText: true,
}))
let mockScanner: ComponentProps<typeof CardScanner> | undefined
jest.mock("./CardScanner", () => ({
  CardScanner: (props: ComponentProps<typeof CardScanner>) => {
    mockScanner = props
    return null
  },
}))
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
        {props.ListFooterComponent as never}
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

const page = (cards: readonly { name: string; scryfallId: string }[]) => ({
  cards,
  total: cards.length,
  hasMore: false,
})

async function search(query: string, game = "mtg") {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearch
        game={game}
        format={game === "mtg" ? "commander" : "core"}
        presentation="screen"
        collection={{
          ...collection,
          owned: { view: "all", places: [{ game }], sort: "name" },
        }}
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
  mockSearch.mockResolvedValue(page([{ name: "Opt", scryfallId: "p-0" }]))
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
  mockSearch.mockResolvedValue(page([]))
  const view = await search("opt usd>=1 usd<=5")
  expect(view.getAllByText("owned Opt")).toHaveLength(1)
})

it("keeps every loaded owned row after a tap on a catalog card", async () => {
  own(Array.from({ length: 250 }, () => ({ name: "Opt" })))
  mockSearch.mockResolvedValue(
    page([
      { name: "Opt", scryfallId: "p-0" },
      { name: "Brainstorm", scryfallId: "p-Brainstorm" },
    ]),
  )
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

it("adds the next page below without moving owned rows, and offers a retry when it fails", async () => {
  own([{ name: "Opt" }, { name: "Ponder" }])
  mockSearch.mockResolvedValueOnce({
    cards: [
      { name: "Opt", scryfallId: "p-0" },
      { name: "Brainstorm", scryfallId: "b" },
    ],
    total: 4,
    hasMore: true,
  })
  const view = await search("o:draw")
  expect(mockList.data).toMatchObject([{ kind: "owned" }, { count: 3 }, { name: "Brainstorm" }])
  const reachEnd = () =>
    act(async () => {
      mockList.onEndReached?.({ distanceFromEnd: 0 })
      await jest.advanceTimersByTimeAsync(0)
    })

  mockSearch.mockRejectedValueOnce(new Error("offline"))
  await reachEnd()
  expect(mockList.data).toHaveLength(3)
  expect(view.getByTestId("retry-more-cards")).toBeTruthy()

  mockSearch.mockResolvedValueOnce({
    cards: [
      { name: "Ponder", scryfallId: "p-1" },
      { name: "Preordain", scryfallId: "c" },
    ],
    total: 4,
    hasMore: false,
  })
  await reachEnd()
  expect(mockSearch).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ query: "o:draw", page: 2 }),
  )
  expect(mockList.data).toMatchObject([
    { kind: "owned", owned: { entry: { name: "Opt" } } },
    { count: 3 },
    { name: "Brainstorm" },
    { name: "Ponder" },
    { name: "Preordain" },
  ])
  expect(view.queryByTestId("retry-more-cards")).toBeNull()

  const calls = mockSearch.mock.calls.length
  await reachEnd()
  expect(mockSearch).toHaveBeenCalledTimes(calls)
})

describe("scanning into a deck", () => {
  const onAdd = jest.fn<string | undefined, [unknown]>(() => undefined)

  function openDeck(game: string, deckKey: string) {
    mockScanner = undefined
    onAdd.mockClear()
    catalogDb.replacePrintings(
      game,
      ["lob", "sdk"].map((setCode) => ({
        game,
        printingId: `${setCode}-1`,
        cardId: "card-1",
        name: "Dark Magician",
        nameNormalized: "dark magician",
        setCode,
        collectorNumber: "1",
        finishes: ["nonfoil"],
      })),
      "v1",
    )
    return render(
      <ThemeProvider initialContext="dark">
        <CardSearch
          game={game}
          format="standard"
          deckCards={[]}
          deckKey={deckKey}
          deckName="Spellcasters"
          onAdd={onAdd}
          onRemove={jest.fn()}
          onReplace={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
  }

  async function tap(view: ReturnType<typeof openDeck>, testID: string) {
    await act(async () => {
      fireEvent.press(view.getByTestId(testID))
      await jest.advanceTimersByTimeAsync(1_000)
    })
  }

  const scanExact = () =>
    act(async () => {
      await mockScanner?.addCards(
        ["Dark Magician"],
        [{ scanId: 1, printingId: "sdk-1", finish: "nonfoil", condition: "NM", language: "en" }],
      )
    })

  it("asks once, and a list takes the card without a printing or an owned copy", async () => {
    const view = openDeck("ygo", "deck-list")
    await tap(view, "card-scan-button")
    expect(mockScanner).toBeUndefined()
    await tap(view, "deck-action-scan-list")
    expect(mockScanner).toMatchObject({ namesOnly: true, deck: undefined })

    await act(async () => {
      await mockScanner?.addCards(
        ["Dark Magician"],
        [{ scanId: 1, finish: "nonfoil", condition: "NM", language: "en" }],
      )
    })
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ cardId: "card-1", printingId: undefined }),
    )
    expect(listCollectionEntries({ game: "ygo" })).toEqual([])
    expect(deckPlace("deck-list")).toBeUndefined()
    view.unmount()

    const again = openDeck("ygo", "deck-list")
    await tap(again, "card-scan-button")
    expect(mockScanner).toMatchObject({ namesOnly: true })
  })

  it("keeps the first answer when a second tap lands while the question closes", async () => {
    const view = openDeck("ygo", "deck-twice")
    await tap(view, "card-scan-button")
    const own = view.getByTestId("deck-action-scan-own")
    const list = view.getByTestId("deck-action-scan-list")
    await act(async () => {
      fireEvent.press(list)
      fireEvent.press(own)
      await jest.advanceTimersByTimeAsync(1_000)
    })
    expect(mockScanner).toMatchObject({ namesOnly: true, deck: undefined })
    expect(deckPlace("deck-twice")).toBeUndefined()
  })

  it("marks the deck built for owned cards and keeps the scanned printing", async () => {
    const view = openDeck("ygo", "deck-own")
    await tap(view, "card-scan-button")
    await tap(view, "deck-action-scan-own")
    expect(mockScanner?.namesOnly).toBe(false)
    expect(deckPlace("deck-own")).toMatchObject({ name: "Spellcasters", game: "ygo" })
    await scanExact()
    expect(listCollectionEntries({ game: "ygo" })).toEqual([
      expect.objectContaining({ printingId: "sdk-1", binderId: "deck-own" }),
    ])
  })

  it("keeps reading the printing in a list when one name covers several cards", async () => {
    const view = openDeck("onepiece", "deck-op")
    await tap(view, "card-scan-button")
    await tap(view, "deck-action-scan-list")
    expect(mockScanner?.namesOnly).toBe(false)
    await scanExact()
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ printingId: "sdk-1" }))
  })
})

const facet = (values: Record<string, string>) =>
  JSON.stringify(Object.entries(values).map(([key, value]) => ({ key, value })))

async function seedCardFile(
  game: string,
  cards: readonly { cardId: string; name: string; facets: string }[],
) {
  jest.useRealTimers()
  await catalogDb.replaceLocalCardsAsync(
    game,
    cards.map((card) => ({
      cardId: card.cardId,
      nameKey: textSearchKey(card.name),
      json: JSON.stringify({ ...card, category: "Character", identityNamespace: `${game}-card` }),
    })),
    "v1",
  )
  jest.useFakeTimers()
  catalogDb.setMeta(`localCards:${game}:rich`, "1")
  catalogDb.setMeta(`localCards:${game}:checkedAt`, String(Date.now()))
}

function ownCards(
  game: string,
  cards: readonly { cardId: string; name: string; collectorNumber: string }[],
) {
  localCardDb.upsertCollectionEntries(
    cards.map((card, i) => ({
      ...card,
      id: `entry-${i}`,
      game,
      printingId: `p-${i}`,
      setCode: "1",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      createdAt: i,
      updatedAt: i,
    })),
  )
}

it("filters a Lorcana collection and its catalog by the card file's own stats, without a catalog request", async () => {
  await seedCardFile("lorcana", [
    { cardId: "1", name: "Elsa - Snow Queen", facets: facet({ color: "Amethyst", cost: "4" }) },
    { cardId: "2", name: "Genie - On the Job", facets: facet({ color: "Amethyst", cost: "6" }) },
    { cardId: "3", name: "Mixed - Inks", facets: facet({ color: "Amber-Amethyst", cost: "3" }) },
    { cardId: "4", name: "Hades - Lord", facets: facet({ color: "Steel", cost: "4" }) },
  ])
  ownCards("lorcana", [
    { cardId: "1", name: "Elsa - Snow Queen", collectorNumber: "41" },
    { cardId: "4", name: "Hades - Lord", collectorNumber: "42" },
    // why: an import knows only the name.
    { cardId: "name:mixed", name: "Mixed - Inks", collectorNumber: "" },
  ])
  mockSearch.mockClear()
  const view = await search("ink:amethyst cost<=4", "lorcana")
  expect(view.getByText("owned Elsa - Snow Queen")).toBeTruthy()
  expect(view.getByText("owned Mixed - Inks")).toBeTruthy()
  expect(view.queryByText("owned Hades - Lord")).toBeNull()

  fireEvent.changeText(view.getByTestId("card-search-input"), "ink:amethyst")
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1_000)
  })
  expect(view.getByText("Genie - On the Job")).toBeTruthy()
  expect(mockSearch).not.toHaveBeenCalled()
})

it("looks a Japanese name up online and keeps only what the filters allow", async () => {
  await seedCardFile("fab", [
    { cardId: "1", name: "Snatch", facets: facet({ color: "Red", types: "Action" }) },
    { cardId: "2", name: "Sink Below", facets: facet({ color: "Blue" }) },
    { cardId: "3", name: "Scar for a Scar", facets: facet({ color: "Red", types: "Action" }) },
  ])
  mockSearch.mockClear()
  mockSearch.mockResolvedValue([
    { game: "fab", cardId: "1", name: "Snatch", facets: [], faces: [] },
    { game: "fab", cardId: "2", name: "Sink Below", facets: [], faces: [] },
  ])
  const view = await search("t:action スナッチ Scar", "fab")
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1_000)
  })
  expect(mockSearch).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ game: "fab", query: "スナッチ Scar" }),
  )
  expect(view.getByText("Snatch")).toBeTruthy()
  expect(view.queryByText("Sink Below")).toBeNull()
  expect(view.queryByText("Scar for a Scar")).toBeNull()
})

it("tells owned One Piece cards that share a name apart by their number", async () => {
  await seedCardFile("onepiece", [
    { cardId: "OP01-001", name: "Ain", facets: facet({ color: "Red" }) },
    { cardId: "OP02-002", name: "Ain", facets: facet({ color: "Blue" }) },
  ])
  // why: an import without a set takes the id of the first card with that name.
  ownCards("onepiece", [{ cardId: "OP01-001", name: "Ain", collectorNumber: "op02-002" }])
  const red = await search("c:red", "onepiece")
  expect(red.queryByText("owned Ain")).toBeNull()
  red.unmount()
  expect((await search("c:blue", "onepiece")).getByText("owned Ain")).toBeTruthy()
})

it("shows a system's filters while its card file downloads, and none when the download fails", async () => {
  let fail = (_cause: Error) => {}
  const download = jest
    .spyOn(globalThis, "fetch")
    .mockReturnValue(new Promise((_resolve, reject) => (fail = reject)))
  const view = await search("", "fab")
  await act(async () => fireEvent.press(view.getByTestId("collection-filter-button")))
  expect(view.getByTestId("card-filter-pitch-Red")).toBeTruthy()
  expect(view.getByTestId("card-filter-search-keyword")).toBeTruthy()

  await act(async () => fail(new Error("offline")))
  expect(view.queryByTestId("card-filter-pitch-Red")).toBeNull()
  download.mockRestore()
})

it("filters Gundam's catalog by its card file and shows the printing it knows", async () => {
  await seedCardFile("gundam", [
    { cardId: "GD01-001", name: "Gundam", facets: facet({ color: "Blue" }) },
    { cardId: "GD01-044", name: "Zaku II", facets: facet({ color: "Green" }) },
  ])
  catalogDb.replacePrintings(
    "gundam",
    [
      { cardId: "GD01-001", name: "Gundam" },
      { cardId: "GD01-044", name: "Zaku II" },
    ].map((card, i) => ({
      ...card,
      game: "gundam",
      printingId: `tcg:${i}`,
      nameNormalized: card.name.toLowerCase(),
      setCode: "gd01",
      collectorNumber: card.cardId,
      finishes: ["nonfoil"],
    })),
    "v1",
  )
  const view = await search("c:green", "gundam")
  expect(view.getByText("Zaku II")).toBeTruthy()
  expect(view.queryByText("Gundam")).toBeNull()
})
