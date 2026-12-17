import { StyleSheet } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
import { ConvexError } from "convex/values"
import type { ReactTestInstance } from "react-test-renderer"

import { Text } from "@/components/Text"
import { resolveCardPrinting } from "@/features/collection/cardPricing"
import { addCollectionCard } from "@/features/collection/collectionStore"
import { OFFLINE_AFTER_MS } from "@/features/connected/boardSyncSignal"
import { syncLocalCards } from "@/features/rules/localCards"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { colors as darkColors } from "@/theme/colorsDark"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"

import { clearCardDetails, loadCardDetails, saveCardDetails } from "./cardDetailsCache"
import { cardNameIndex, type CardNameIndex } from "./cardNameMatch"
import { CardSearch, CardSearchScreen, scryfallQuery } from "./CardSearchScreen"
import type { DeckCard } from "./deckCards"
import type { KnownCardEntry } from "./deckVersionsCache"
import { parseMagicCards, type MagicCards } from "./localMagicSearch"
import { applyDeckEdit } from "./useDeckEditor"
import { encodeLocalCards } from "../../../convex/lib/localCards"

const mockDetailsAction = jest.fn()
const mockAction = jest.fn()
const mockQuery = jest.fn()
const mockClient = { action: mockAction, query: mockQuery }
const mockConnection = { isWebSocketConnected: true }
let mockManifest:
  | Array<{
      id: string
      capabilities: Record<string, { technical: string; release: string }>
    }>
  | undefined
jest.mock("@legendapp/list/react-native", () =>
  require("../../../test/support/legendListAsFlatList"),
)
jest.mock("convex/react", () => ({
  useConvex: () => mockClient,
  useAction: () => mockDetailsAction,
  useQuery: () => mockManifest,
  useConvexConnectionState: () => mockConnection,
}))

function barText(view: { getByTestId: (id: string) => ReactTestInstance }) {
  const read = (node: ReactTestInstance | string): string =>
    typeof node === "string" ? node : node.children.map(read).join("")
  return read(view.getByTestId("card-search-input"))
}

jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))

let mockNameIndex: CardNameIndex | undefined
jest.mock("./useCardNameIndex", () => ({ useCardNameIndex: () => mockNameIndex }))
let mockMagicCards: MagicCards | undefined
jest.mock("./useMagicCards", () => ({ useMagicCards: () => mockMagicCards }))

const eligible = {
  commanderEligibility: "eligible",
  commanderLegality: "legal",
  pauperCommanderLegality: "not_legal",
  colorIdentity: "U",
  commanderRulesUpdatedAt: new Date().toISOString(),
}
const deck = [
  { name: "Talrand", quantity: 1, scryfallId: "talrand", oracleId: "talrand-oracle" },
  { name: "Sol Ring", quantity: 1, scryfallId: "ring" },
  { name: "Unknown", quantity: 1, scryfallId: "unknown" },
]
const searchCard = {
  ...eligible,
  name: "Baral",
  scryfallId: "baral",
  oracleId: "baral-oracle",
  typeLine: "Legendary Creature",
}

function chooser(cards = deck, onAdd = jest.fn()) {
  return render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="commander"
        commanderCards={cards}
        onAdd={onAdd}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
}

async function pickColors(view: ReturnType<typeof render>, ...colors: string[]) {
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  for (const color of colors) fireEvent.press(view.getByTestId(`card-color-${color}`))
  fireEvent.press(view.getByText("Done"))
}

beforeEach(() => {
  jest.clearAllMocks()
  mockNameIndex = undefined
  mockMagicCards = undefined
  mockManifest = undefined
  clearCardDetails()
  mockDetailsAction.mockResolvedValue({
    ...eligible,
    commanderRulesUpdatedAt: new Date().toISOString(),
  })
  mockConnection.isWebSocketConnected = true
  mockQuery.mockResolvedValue([])
  mockAction.mockResolvedValue([])
})

it("hides unknown, ineligible, and banned deck cards and hydrates eligibility", async () => {
  saveCardDetails({
    talrand: eligible,
    ring: { commanderEligibility: "ineligible", commanderLegality: "legal" },
  })
  mockQuery.mockResolvedValue([
    { key: "unknown", details: { ...eligible, commanderLegality: "banned" } },
  ])
  const view = chooser()
  await act(async () => {})
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Sol Ring as commander")).toBeNull()
  expect(view.queryByText("Unknown")).toBeNull()
  expect(view.queryByText("Check eligibility")).toBeNull()
  expect(view.queryByText("Add to")).toBeNull()
  await waitFor(() => expect(view.queryByText("Checking commander eligibility…")).toBeNull())
  expect(view.queryByText("Unknown")).toBeNull()
})

it("refreshes old metadata and reveals eligible deck cards without listing unknown cards first", async () => {
  saveCardDetails({ unknown: { typeLine: "Legendary Creature" } })
  mockAction.mockResolvedValue([{ scryfallId: "unknown", details: eligible }])
  const view = chooser([deck[2]])
  expect(view.queryByLabelText("Preview Unknown as commander")).toBeNull()
  await waitFor(() => expect(view.getByLabelText("Preview Unknown as commander")).toBeTruthy())
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    scryfallIds: ["unknown"],
    deviceId: expect.any(String),
  })
})

it("searches Scryfall for legal commanders beyond the cache and removes deck duplicates", async () => {
  jest.useFakeTimers()
  saveCardDetails({ talrand: eligible })
  mockAction.mockResolvedValue([
    searchCard,
    { ...searchCard, name: "Talrand reprint", oracleId: "talrand-oracle" },
    { ...searchCard, name: "Banned", commanderLegality: "banned" },
  ])
  const view = chooser([deck[0]])
  fireEvent.changeText(view.getByTestId("card-search-input"), "ar")
  await act(async () => {
    jest.advanceTimersByTime(400)
  })
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "(ar) is:commander f:commander",
  })
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Talrand reprint as commander")).toBeNull()
  expect(view.queryByLabelText("Preview Banned as commander")).toBeNull()
  jest.useRealTimers()
})

it("shows the uncommon printing a common reprint would shadow in Pauper Commander", async () => {
  jest.useFakeTimers()
  const maw = {
    ...searchCard,
    name: "Abundant Maw",
    typeLine: "Creature — Nightmare",
    oracleId: "maw-oracle",
  }
  const common = { ...maw, scryfallId: "maw-common", rarity: "common" }
  const uncommon = { ...maw, scryfallId: "maw-uncommon", rarity: "uncommon" }
  mockNameIndex = cardNameIndex(["Abundant Maw"])
  // why: the card file holds the uncommon printing's rarity, so only the result's own rarity can turn the common away.
  mockMagicCards = parseMagicCards(
    JSON.stringify({ version: "1", cards: [{ ...uncommon, scryfallId: "maw-dataset" }] }),
  )
  mockAction.mockImplementation(async (_action, args: { names?: string[] }) =>
    args.names ? { cards: [common], lookupFailed: false } : [uncommon],
  )
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="paupercommander"
        initialSection="commander"
        commanderCards={[]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.changeText(view.getByTestId("card-search-input"), "abundant")
  await act(async () => {
    jest.advanceTimersByTime(400)
  })
  expect(view.getByLabelText("Preview Abundant Maw as commander")).toBeTruthy()
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "(abundant) is:paupercommander r:uncommon",
  })
  jest.useRealTimers()
})

it("previews an in-deck uncommon printing when the card file holds its common reprint", () => {
  mockMagicCards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        {
          name: "Abundant Maw",
          scryfallId: "maw-dataset",
          oracleId: "maw-oracle",
          rarity: "common",
          typeLine: "Creature — Nightmare",
          commanderEligibility: "ineligible",
        },
      ],
    }),
  )
  saveCardDetails({
    "maw-uncommon": {
      ...eligible,
      typeLine: "Creature — Nightmare",
      rarity: "uncommon",
    },
  })
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="paupercommander"
        initialSection="commander"
        commanderCards={[
          { name: "Abundant Maw", quantity: 1, scryfallId: "maw-uncommon", oracleId: "maw-oracle" },
        ]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByLabelText("Preview Abundant Maw as commander")).toBeTruthy()
})

it("pairs only an uncommon Background when a Choose a Background commander leads in Pauper Commander", () => {
  const abdel = {
    ...eligible,
    typeLine: "Legendary Creature — Human Noble",
    rarity: "uncommon",
    keywords: "Choose a background (You can have a Background as a second commander.)",
    colorIdentity: "W",
  }
  const sage = {
    ...eligible,
    typeLine: "Enchantment — Background",
    rarity: "common",
    colorIdentity: "W",
  }
  const hermit = {
    ...eligible,
    typeLine: "Enchantment — Background",
    rarity: "uncommon",
    colorIdentity: "G",
  }
  saveCardDetails({ abdel, sage, hermit })
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="paupercommander"
        initialSection="commander"
        commanderCards={[
          { name: "Abdel Adrian", quantity: 1, scryfallId: "abdel", section: "commander" },
          { name: "Candlekeep Sage", quantity: 1, scryfallId: "sage" },
          { name: "Cloakwood Hermit", quantity: 1, scryfallId: "hermit" },
          { name: "Squadron Hawk", quantity: 1, scryfallId: "hawk" },
        ]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByLabelText("Preview Cloakwood Hermit as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Candlekeep Sage as commander")).toBeNull()
  expect(view.queryByLabelText("Preview Squadron Hawk as commander")).toBeNull()
})

it("does not unlock Backgrounds when a Choose a Background creature is only in the main deck", () => {
  const abdel = {
    ...eligible,
    typeLine: "Legendary Creature — Human Noble",
    rarity: "uncommon",
    keywords: "Choose a background (You can have a Background as a second commander.)",
    colorIdentity: "W",
  }
  const hermit = {
    ...eligible,
    commanderEligibility: "ineligible",
    typeLine: "Legendary Enchantment — Background",
    rarity: "uncommon",
    colorIdentity: "G",
  }
  saveCardDetails({ abdel, hermit })
  const pdhView = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="paupercommander"
        initialSection="commander"
        commanderCards={[
          { name: "Abdel Adrian", quantity: 1, scryfallId: "abdel", section: "main" },
          { name: "Cloakwood Hermit", quantity: 1, scryfallId: "hermit", section: "main" },
        ]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(pdhView.queryByLabelText("Preview Cloakwood Hermit as commander")).toBeNull()
  pdhView.unmount()

  const edhView = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="commander"
        commanderCards={[
          { name: "Abdel Adrian", quantity: 1, scryfallId: "abdel", section: "commander" },
          { name: "Cloakwood Hermit", quantity: 1, scryfallId: "hermit", section: "main" },
        ]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(edhView.getByLabelText("Preview Cloakwood Hermit as commander")).toBeTruthy()
})

it("includes eligible Backgrounds in offline commander search when a Choose a Background commander leads", () => {
  mockConnection.isWebSocketConnected = false
  const abdel = {
    ...eligible,
    typeLine: "Legendary Creature — Human Noble",
    rarity: "uncommon",
    oracleText: "Choose a Background",
    colorIdentity: "W",
  }
  const hermit = {
    ...eligible,
    commanderEligibility: "ineligible",
    typeLine: "Legendary Enchantment — Background",
    rarity: "uncommon",
    colorIdentity: "G",
  }
  saveCardDetails({ abdel, hermit })
  try {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="paupercommander"
          initialSection="commander"
          commanderCards={[
            { name: "Abdel Adrian", quantity: 1, scryfallId: "abdel", section: "commander" },
          ]}
          offlineCandidates={[
            {
              game: "mtg",
              card: { name: "Cloakwood Hermit", quantity: 1, scryfallId: "hermit" },
            },
          ]}
          onAdd={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "Cloakwood")
    expect(view.getByLabelText("Preview Cloakwood Hermit as commander")).toBeTruthy()
  } finally {
    mockConnection.isWebSocketConnected = true
  }
})

it("uses only cached eligible cards offline without provider requests", () => {
  mockConnection.isWebSocketConnected = false
  saveCardDetails({ talrand: eligible })
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="commander"
        commanderCards={deck}
        offlineCandidates={[]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
  expect(view.queryByText("Unknown")).toBeNull()
  expect(mockQuery).not.toHaveBeenCalled()
  expect(mockAction).not.toHaveBeenCalled()
})

it("matches a quoted commander name in cached cards offline", () => {
  mockConnection.isWebSocketConnected = false
  saveCardDetails({ talrand: eligible })
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="commander"
        commanderCards={[]}
        offlineCandidates={[{ card: deck[0], game: "mtg" }]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.changeText(view.getByTestId("card-search-input"), '"Talrand"')
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
})

it("keeps required color-choice commanders out of the colorless filter", async () => {
  mockConnection.isWebSocketConnected = false
  saveCardDetails({
    talrand: { ...eligible, colorIdentity: "" },
    ring: { ...eligible, commanderEligibility: "color-choice", colorIdentity: "" },
  })
  const view = chooser(deck.slice(0, 2))
  await pickColors(view, "C")
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Sol Ring as commander")).toBeNull()
})

afterEach(() => jest.useRealTimers())

function cardSearch(offlineCandidates?: KnownCardEntry[]) {
  return render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="main"
        offlineCandidates={offlineCandidates}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
}

it("keeps a text match excerpt when Oracle details are cold", async () => {
  const textKey =
    "if an effect would put counters on a permanent it puts twice that many of those counters on that permanent instead"
  const cards = [
    {
      ...searchCard,
      name: "Doubling Season",
      scryfallId: "doubling",
      commanderEligibility: "ineligible" as const,
      legalFormats: ["commander"],
      textKey,
    },
  ]
  const { magicTextIndex } = jest.requireActual<typeof import("../../../convex/lib/magicDataset")>(
    "../../../convex/lib/magicDataset",
  )
  mockMagicCards = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex: magicTextIndex(cards) }),
  )
  const view = cardSearch()
  fireEvent.changeText(view.getByTestId("card-search-input"), "double counters")
  await waitFor(() => expect(view.getByText(/twice that many of those counters/)).toBeTruthy())
  expect(loadCardDetails()).toEqual({})
  expect(mockAction).not.toHaveBeenCalled()
})

it("keeps the last results on screen while the next search is pending", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([searchCard])
  const view = cardSearch()
  fireEvent.changeText(view.getByTestId("card-search-input"), "bar")
  await act(async () => jest.advanceTimersByTime(400))
  expect(view.getByText("Baral")).toBeTruthy()
  fireEvent.changeText(view.getByTestId("card-search-input"), "bara")
  expect(view.getByText("Baral")).toBeTruthy()
  expect(view.getByLabelText("Searching…")).toBeTruthy()
  await act(async () => jest.advanceTimersByTime(400))
  expect(view.queryByLabelText("Searching…")).toBeNull()
})

it("searches within the commander's colors until the player clears them", async () => {
  jest.useFakeTimers()
  saveCardDetails({ talrand: { ...eligible, colorIdentity: "UR" } })
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="main"
        commanderCards={[{ ...deck[0], section: "commander" }, deck[1]]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).not.toHaveBeenCalled()
  expect(barText(view)).toBe("f:commander id<=ur ")
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:commander id<=ur bolt")
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenLastCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "(bolt) id<=ur f:commander",
  })
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  const selected = (color: string) =>
    view.getByTestId(`card-color-${color}`).props.accessibilityState.selected
  expect(["W", "U", "B", "R", "G"].map(selected)).toEqual([false, true, false, true, false])
  fireEvent.press(view.getByText("Clear all"))
  await act(async () => jest.advanceTimersByTime(400))
  expect(selected("U")).toBe(false)
  expect(mockAction).toHaveBeenLastCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "(bolt) f:commander",
  })
})

it("keeps the deck's format and commander color-identity filter when clearing search", async () => {
  jest.useFakeTimers()
  saveCardDetails({ talrand: { ...eligible, colorIdentity: "UR" } })
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="mtg"
        format="commander"
        initialSection="main"
        commanderCards={[{ ...deck[0], section: "commander" }, deck[1]]}
        onAdd={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(barText(view)).toBe("f:commander id<=ur ")
  expect(view.queryByTestId("card-search-input-clear")).toBeNull()
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:commander id<=ur bolt")
  expect(view.getByTestId("card-search-input-clear")).toBeTruthy()
  fireEvent.press(view.getByTestId("card-search-input-clear"))
  expect(barText(view)).toBe("f:commander id<=ur ")
  expect(view.queryByTestId("card-search-input-clear")).toBeNull()
})

it("keeps the format filter when clearing commander chooser search", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([])
  const view = chooser()
  expect(barText(view)).toBe("f:commander ")
  expect(view.queryByTestId("card-search-input-clear")).toBeNull()
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:commander baral")
  fireEvent.press(view.getByTestId("card-search-input-clear"))
  expect(barText(view)).toBe("f:commander ")
  expect(view.queryByTestId("card-search-input-clear")).toBeNull()
})

it("filters cached cards by color identity offline", async () => {
  mockConnection.isWebSocketConnected = false
  saveCardDetails({
    talrand: eligible,
    ring: { ...eligible, colorIdentity: "" },
    unknown: { ...eligible, commanderEligibility: "color-choice", colorIdentity: "" },
  })
  const view = cardSearch(deck.map((card) => ({ card, game: "mtg" })))
  await pickColors(view, "C")
  expect(view.getByText("Sol Ring")).toBeTruthy()
  expect(view.getByText("Unknown")).toBeTruthy()
  expect(view.queryByText("Talrand")).toBeNull()
  expect(mockAction).not.toHaveBeenCalled()
})

it("previews a result without assigning it, preserves search filters on dismiss, and confirms explicitly", async () => {
  jest.useFakeTimers()
  mockAction.mockImplementation((_ref, args) =>
    Promise.resolve("query" in args ? [searchCard] : ["Flying"]),
  )
  const onAdd = jest.fn()
  const view = chooser([], onAdd)
  await pickColors(view, "U")
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:commander id=u ar")
  await act(async () => jest.advanceTimersByTime(400))
  fireEvent.press(view.getByText("Baral"))
  await act(async () => {})
  expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
  expect(onAdd).not.toHaveBeenCalled()
  fireEvent.press(view.getByTestId("card-focus-close"))
  expect(view.queryByTestId("card-focus-dialog")).toBeNull()
  expect(barText(view)).toBe("f:commander id=u ar")
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
  fireEvent.press(view.getByLabelText("Preview Baral as commander"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("set-commander"))
  expect(onAdd).toHaveBeenCalledTimes(1)
  expect(onAdd).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Baral",
      scryfallId: "baral",
      quantity: 1,
      section: "commander",
      board: "commander",
    }),
  )
  expect(view.queryByTestId("card-focus-dialog")).toBeNull()
})

it("requires the exact selected identity by default and optionally allows additional colors", async () => {
  jest.useFakeTimers()
  saveCardDetails({
    talrand: eligible,
    ring: { ...eligible, colorIdentity: "UB" },
    unknown: { ...eligible, colorIdentity: "UBR" },
  })
  mockAction.mockImplementation((_ref, args) =>
    Promise.resolve("query" in args ? [{ ...searchCard, colorIdentity: "UBR" }] : ["Flying"]),
  )
  const view = chooser()
  await pickColors(view, "U", "B")
  expect(view.queryByLabelText("Preview Talrand as commander")).toBeNull()
  expect(view.getByLabelText("Preview Sol Ring as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Unknown as commander")).toBeNull()
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: 'is:commander f:commander (id=ub or o:"choose a color")',
  })
  expect(view.queryByLabelText("Preview Baral as commander")).toBeNull()
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("card-color-match-additional"))
  fireEvent.press(view.getByLabelText("Dismiss commander filters"))
  expect(view.getByLabelText("Preview Sol Ring as commander")).toBeTruthy()
  expect(view.getByLabelText("Preview Unknown as commander")).toBeTruthy()
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: 'is:commander f:commander (id>=ub or o:"choose a color")',
  })
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
})

it("lists keywords from the card file, combines picked keywords, and works offline", async () => {
  jest.useFakeTimers()
  const bird = (name: string, keywords: string) => ({
    name,
    scryfallId: name,
    oracleId: name,
    commanderEligibility: "ineligible",
    keywords,
  })
  mockMagicCards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        bird("Bird A", "Flying\nWard"),
        bird("Bird B", "Flying\nWard"),
        bird("Bird C", "Flying\nWard"),
        bird("Bird D", "Flying"),
        bird("Bird E", "Choose a background"),
      ],
    }),
  )
  saveCardDetails({
    talrand: { ...eligible, keywords: "Flying\nWard" },
    ring: { ...eligible, keywords: "Flying" },
  })
  mockAction.mockImplementation((_ref, args) =>
    Promise.resolve("query" in args ? [{ ...searchCard, keywords: "Flying\nWard" }] : []),
  )
  const view = chooser(deck.slice(0, 2))
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  fireEvent.changeText(view.getByLabelText("Search keywords"), "fly")
  expect(view.getByLabelText("Flying")).toBeTruthy()
  expect(view.queryByLabelText("Ward")).toBeNull()
  fireEvent.press(view.getByLabelText("Flying"))
  fireEvent.changeText(view.getByLabelText("Search keywords"), "ward")
  fireEvent.press(view.getByLabelText("Ward"))
  fireEvent.press(view.getByLabelText("Dismiss commander filters"))
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
  expect(view.queryByLabelText("Preview Sol Ring as commander")).toBeNull()
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "is:commander f:commander kw:flying kw:ward",
  })
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
  view.unmount()
  mockConnection.isWebSocketConnected = false
  mockAction.mockClear()
  mockQuery.mockClear()
  const offlineView = chooser(deck.slice(0, 2))
  fireEvent.press(offlineView.getByTestId("card-filters-button"))
  fireEvent.press(offlineView.getByLabelText("Ward"))
  fireEvent.press(offlineView.getByLabelText("Dismiss commander filters"))
  expect(offlineView.getByLabelText("Preview Talrand as commander")).toBeTruthy()
  expect(offlineView.queryByLabelText("Preview Sol Ring as commander")).toBeNull()
  expect(mockAction).not.toHaveBeenCalled()
  expect(mockQuery).not.toHaveBeenCalled()
})

it("keeps a picked keyword in its place so the pills beside it stay put", async () => {
  const bird = (name: string, keywords: string) => ({
    name,
    scryfallId: name,
    oracleId: name,
    commanderEligibility: "ineligible",
    keywords,
  })
  mockMagicCards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        bird("Bird A", "Flying\nWard"),
        bird("Bird B", "Flying"),
        bird("Bird C", "Vigilance"),
      ],
    }),
  )
  mockAction.mockResolvedValue([])
  const view = chooser(deck.slice(0, 2))
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  const keywords = () =>
    view.getAllByLabelText(/^(Flying|Ward|Vigilance)$/).map((pill) => pill.props.accessibilityLabel)
  const before = keywords()

  fireEvent.press(view.getByLabelText(before[1]))

  expect(keywords()).toEqual(before)
})

it("trusts Scryfall's commander results for a filter the device can't check", async () => {
  jest.useFakeTimers()
  mockAction.mockImplementation((_ref, args) =>
    Promise.resolve("query" in args ? [searchCard] : eligible),
  )
  const view = chooser([])
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("card-filter-manaValue-2"))
  fireEvent.press(view.getByLabelText("Dismiss commander filters"))
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    deviceId: expect.any(String),
    game: "mtg",
    query: "is:commander f:commander mv=2",
  })
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
})

it("a price step asks Scryfall for cards at or under it, with no exact price", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([searchCard])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen game="mtg" format="constructed" onAdd={jest.fn()} onClose={jest.fn()} />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("card-filter-price-5"))
  expect(view.getByTestId("card-filter-price-<=").props.accessibilityState.selected).toBe(true)
  expect(view.queryByTestId("card-filter-price-=")).toBeNull()
  fireEvent.press(view.getByText("Done"))
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ game: "mtg", query: "usd<=5" }),
  )
})

it.each(["commander", "main"])(
  "counts down a paused %s search and retries the latest query without requests during cooldown",
  async (section) => {
    jest.useFakeTimers()
    const failure = new ConvexError({
      code: "scryfall_rate_limited",
      message: "Scryfall requests are paused. Try again shortly.",
      retryAfterMs: 3000,
    })
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="commander"
          initialSection={section}
          commanderCards={[]}
          onAdd={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    if (section === "commander") await pickColors(view, "U")
    const filters = section === "commander" ? "f:commander id=u" : "f:commander"
    mockAction.mockClear()
    mockAction.mockRejectedValueOnce(failure).mockResolvedValue([searchCard])
    fireEvent.changeText(view.getByTestId("card-search-input"), `${filters} bar`)
    await act(async () => jest.advanceTimersByTime(400))
    expect(view.getByText("Retrying in 3s")).toBeTruthy()
    expect(view.getByTestId("retry-card-search")).toBeDisabled()
    fireEvent.changeText(view.getByTestId("card-search-input"), `${filters} baral`)
    await act(async () => jest.advanceTimersByTime(1000))
    expect(view.getByText("Retrying in 2s")).toBeTruthy()
    expect(mockAction).toHaveBeenCalledTimes(1)
    await act(async () => jest.advanceTimersByTime(2000))
    await act(async () => jest.advanceTimersByTime(400))
    expect(mockAction).toHaveBeenCalledTimes(2)
    expect(mockAction).toHaveBeenLastCalledWith(expect.anything(), {
      deviceId: expect.any(String),
      game: "mtg",
      query:
        section === "commander"
          ? '(baral) is:commander f:commander (id=u or o:"choose a color")'
          : "(baral) f:commander",
    })
    expect(view.queryByText(failure.data.message)).toBeNull()
  },
)

it("offers manual retry for search errors without a cooldown", async () => {
  jest.useFakeTimers()
  mockAction.mockRejectedValueOnce(new Error("network failed")).mockResolvedValue([searchCard])
  const view = chooser([])
  fireEvent.changeText(view.getByTestId("card-search-input"), "baral")
  await act(async () => jest.advanceTimersByTime(400))
  expect(view.getByTestId("retry-card-search")).toBeEnabled()
  fireEvent.press(view.getByTestId("retry-card-search"))
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction).toHaveBeenCalledTimes(2)
  expect(view.getByLabelText("Preview Baral as commander")).toBeTruthy()
})

it("counts down a paused eligibility lookup and hydrates after its retry", async () => {
  jest.useFakeTimers()
  mockAction
    .mockRejectedValueOnce(
      new ConvexError({
        code: "scryfall_rate_limited",
        message: "Scryfall requests are paused. Try again shortly.",
        retryAfterMs: 3000,
      }),
    )
    .mockResolvedValue([{ scryfallId: "unknown", details: eligible }])
  const view = chooser([deck[2]])
  await act(async () => {})
  expect(view.getByText("Retrying in 3s")).toBeTruthy()
  expect(view.getByTestId("retry-commander-eligibility")).toBeDisabled()
  await act(async () => jest.advanceTimersByTime(1000))
  expect(view.getByText("Retrying in 2s")).toBeTruthy()
  expect(mockAction).toHaveBeenCalledTimes(1)
  await act(async () => jest.advanceTimersByTime(2000))
  expect(mockAction).toHaveBeenCalledTimes(2)
  expect(view.getByLabelText("Preview Unknown as commander")).toBeTruthy()
})

it.each([
  { commanderEligibility: "ineligible", commanderLegality: "legal" },
  { commanderEligibility: "eligible", commanderLegality: "banned" },
])(
  "refreshes expired hidden Commander rules despite a complete expired server batch",
  async (rules) => {
    const expired = {
      ...eligible,
      ...rules,
      commanderRulesUpdatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    }
    saveCardDetails({ unknown: expired })
    mockQuery.mockResolvedValue([{ key: "unknown", details: expired }])
    mockAction.mockResolvedValue([
      {
        scryfallId: "unknown",
        details: { ...eligible, commanderRulesUpdatedAt: new Date().toISOString() },
      },
    ])
    const view = chooser([deck[2]])
    expect(view.queryByLabelText("Preview Unknown as commander")).toBeNull()
    await act(async () => {})
    expect(mockQuery).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      items: [{ key: "unknown", scryfallId: "unknown" }],
    })
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: ["unknown"],
      deviceId: expect.any(String),
    })
    expect(view.getByLabelText("Preview Unknown as commander")).toBeTruthy()
  },
)

it("rechecks only legendary cards once their Commander rules expire", async () => {
  const expired = {
    ...eligible,
    commanderEligibility: "ineligible",
    commanderRulesUpdatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
  }
  saveCardDetails({
    talrand: { ...expired, typeLine: "Legendary Creature — Human Wizard" },
    ring: { ...expired, typeLine: "Artifact" },
  })
  mockAction.mockResolvedValue([
    {
      scryfallId: "talrand",
      details: { ...eligible, typeLine: "Legendary Creature — Human Wizard" },
    },
  ])
  const view = chooser(deck.slice(0, 2))
  await act(async () => {})
  expect(mockQuery).toHaveBeenCalledWith(expect.anything(), {
    game: "mtg",
    items: [{ key: "talrand", scryfallId: "talrand" }],
  })
  expect(mockAction).toHaveBeenCalledTimes(1)
  expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
    scryfallIds: ["talrand"],
    deviceId: expect.any(String),
  })
  expect(view.getByLabelText("Preview Talrand as commander")).toBeTruthy()
})

const filters: Parameters<typeof scryfallQuery>[0] = {
  text: "",
  commander: false,
  colors: [],
  colorMatch: "exact",
  filters: {},
}

it.each<[string, Partial<typeof filters>, string]>([
  ["plain text", { text: "bar" }, "bar"],
  ["colors alone", { colors: ["U", "B"] }, "id=ub"],
  [
    "text with additional colors allowed",
    { text: 'o:"draw a card" or t:wizard', colors: ["U", "B"], colorMatch: "additional" },
    '(o:"draw a card" or t:wizard) id>=ub',
  ],
  ["colors within a commander's identity", { colors: ["U", "R"], colorMatch: "within" }, "id<=ur"],
  ["colorless", { text: "sol", colors: ["C", "U"] }, "(sol) id:c"],
  ["a commander name", { text: "ar", commander: true }, "(ar) is:commander f:commander"],
  [
    "commander colors exactly",
    { commander: true, colors: ["U", "B"] },
    'is:commander f:commander (id=ub or o:"choose a color")',
  ],
  [
    "commander colors or more",
    { commander: true, colors: ["U", "B"], colorMatch: "additional" },
    'is:commander f:commander (id>=ub or o:"choose a color")',
  ],
  ["colorless commanders", { commander: true, colors: ["C"] }, "is:commander f:commander id:c"],
  [
    "keywords with quotes and backslashes stripped",
    { commander: true, filters: { keyword: ["Flying", 'W"a\\rd'] } },
    "is:commander f:commander kw:flying kw:ward",
  ],
  [
    "every picked type, and an exact mana value",
    { filters: { type: ["Legendary", "Artifact", "Creature"], manaValue: [">=2", "<=2"] } },
    "t:legendary t:artifact t:creature mv=2",
  ],
  [
    "a minimum power and a maximum toughness",
    { filters: { power: [">=4"], toughness: ["<=5"] } },
    "pow>=4 tou<=5",
  ],
  [
    "every picked format",
    { text: "bolt", filters: { format: ["modern", "legacy"] } },
    "(bolt) f:modern f:legacy",
  ],
  [
    "a commander pick, legal once",
    { text: "ar", commander: true, filters: { format: ["commander"] } },
    "(ar) is:commander f:commander",
  ],
  [
    "a long commander name, cut to 80 characters without quotes or parentheses",
    { text: `"Talrand" (${"x".repeat(100)})`, commander: true },
    `(Talrand   ${"x".repeat(69)}) is:commander f:commander`,
  ],
  ["a one-letter commander name", { text: "a", commander: true }, "is:commander f:commander"],
  [
    "a price bound, cheapest first",
    { text: "elf", filters: { price: ["<=5"] }, priceOrder: "asc" as const },
    "(elf) usd<=5 order:usd direction:asc",
  ],
  [
    "a Pauper Commander name",
    { text: "Crackling Drake", commander: true, commanderFormat: "paupercommander" },
    "(Crackling Drake) is:paupercommander r:uncommon",
  ],
  [
    "Pauper Commander colors without choose-a-color fallback",
    { commander: true, commanderFormat: "paupercommander", colors: ["U", "R"] },
    "is:paupercommander r:uncommon id=ur",
  ],
  [
    "rarity filters",
    { text: "drake", filters: { rarity: ["common", "uncommon"] } },
    "(drake) (r:common or r:uncommon)",
  ],
])("builds the Scryfall query for %s", (_name, input, expected) => {
  expect(scryfallQuery({ ...filters, ...input })).toBe(expected)
})

describe("with the device's card name list", () => {
  const bolt = { ...searchCard, name: "Lightning Bolt", scryfallId: "bolt", colorIdentity: "R" }
  const blow = { ...searchCard, name: "Lightning Blow", scryfallId: "blow", colorIdentity: "W" }
  const axe = { ...searchCard, name: "Lightning Axe", scryfallId: "axe", colorIdentity: "R" }

  function adder(format = "constructed") {
    mockNameIndex = cardNameIndex(["Lightning Axe", "Lightning Blow", "Lightning Bolt"])
    mockAction.mockImplementation(async (_action, args: { names?: string[] }) =>
      args.names ? { cards: [blow, bolt], lookupFailed: false } : [axe, bolt],
    )
    return render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format={format} onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
  }

  async function search(view: ReturnType<typeof adder>, text: string) {
    jest.useFakeTimers()
    fireEvent.changeText(view.getByTestId("card-search-input"), text)
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    return view.getAllByLabelText(/^Add .* to deck$/).map((row) => row.props.accessibilityLabel)
  }

  it("leads with the closest names to a misspelled query, then Scryfall's results", async () => {
    const view = adder()
    expect(await search(view, "lightnig bolt")).toEqual([
      "Add Lightning Bolt to deck",
      "Add Lightning Blow to deck",
      "Add Lightning Axe to deck",
    ])
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      names: ["Lightning Bolt", "Lightning Blow", "Lightning Axe"],
      deviceId: expect.any(String),
    })
  })

  it("reports a search once, and each card picked from it with its rank and the search text", async () => {
    const view = adder()
    await search(view, "id=r lightnig bolt")
    fireEvent.press(view.getByLabelText("Add Lightning Axe to deck"))
    fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
    fireEvent.changeText(view.getByTestId("card-search-input"), "id=r lightnig bolts")
    expect(view.getByLabelText("Searching…")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
    view.unmount()
    const query = "lightnig bolt"
    expect(jest.mocked(captureAnalytics).mock.calls).toEqual([
      [
        "card_search",
        { system: "mtg", result_count: 2, query, mid_game: false, search_surface: "cards" },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 2,
          pick_count: 1,
          card: "Lightning Axe",
          query,
          mid_game: false,
          search_surface: "cards",
        },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 1,
          pick_count: 2,
          card: "Lightning Bolt",
          query,
          mid_game: false,
          search_surface: "cards",
        },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 1,
          pick_count: 3,
          card: "Lightning Bolt",
          query,
          mid_game: false,
          search_surface: "cards",
        },
      ],
    ])
  })

  it("drops a search the player typed past, even while the next one is still loading", async () => {
    const view = adder()
    await search(view, "lightnig bolt")
    mockAction.mockImplementation(() => new Promise(() => {}))
    jest.useFakeTimers()
    fireEvent.changeText(view.getByTestId("card-search-input"), "lightnig bolts")
    await act(async () => jest.advanceTimersByTime(2000))
    jest.useRealTimers()
    view.unmount()
    expect(captureAnalytics).not.toHaveBeenCalled()
  })

  it("reports a pick from a filter-only search without an earlier search's text", async () => {
    const view = adder()
    await search(view, "lightnig bolt")
    await search(view, "id=r")
    fireEvent.press(view.getByLabelText("Add Lightning Axe to deck"))
    view.unmount()
    expect(jest.mocked(captureAnalytics).mock.calls).toEqual([
      [
        "card_search",
        { system: "mtg", result_count: 2, query: "", mid_game: false, search_surface: "cards" },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 1,
          pick_count: 1,
          card: "Lightning Axe",
          query: "",
          mid_game: false,
          search_surface: "cards",
        },
      ],
    ])
  })

  it("reports the same search again after the player clears it", async () => {
    const view = adder()
    await search(view, "lightnig bolt")
    fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
    fireEvent.changeText(view.getByTestId("card-search-input"), "")
    await search(view, "lightnig bolt")
    fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
    view.unmount()
    const query = "lightnig bolt"
    const searched = [
      "card_search",
      { system: "mtg", result_count: 3, query, mid_game: false, search_surface: "cards" },
    ]
    const picked = [
      "card_picked",
      {
        system: "mtg",
        rank: 1,
        pick_count: 1,
        card: "Lightning Bolt",
        query,
        mid_game: false,
        search_surface: "cards",
      },
    ]
    expect(jest.mocked(captureAnalytics).mock.calls).toEqual([searched, picked, searched, picked])
  })

  it("still reports a search typed past when the player picks from its results", async () => {
    const view = adder()
    await search(view, "lightnig bolt")
    mockAction.mockImplementation(() => new Promise(() => {}))
    fireEvent.changeText(view.getByTestId("card-search-input"), "lightnig bolts")
    fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
    view.unmount()
    const query = "lightnig bolt"
    expect(jest.mocked(captureAnalytics).mock.calls).toEqual([
      [
        "card_search",
        { system: "mtg", result_count: 3, query, mid_game: false, search_surface: "cards" },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 1,
          pick_count: 1,
          card: "Lightning Bolt",
          query,
          mid_game: false,
          search_surface: "cards",
        },
      ],
    ])
  })

  it("drops name matches whose legality in the deck's format the device can't confirm", async () => {
    const view = adder("modern")
    expect(await search(view, "f:modern lightnig bolt")).toEqual([
      "Add Lightning Axe to deck",
      "Add Lightning Bolt to deck",
    ])
  })

  it("keeps name matches to the picked colors", async () => {
    const view = adder()
    await pickColors(view, "R")
    expect(await search(view, "id=r lightnig bolt")).toEqual([
      "Add Lightning Bolt to deck",
      "Add Lightning Axe to deck",
    ])
  })

  it.each(["lightning bolt and zzzz", "lightning OR bolt", "-t:instant lightning"])(
    "leaves Scryfall syntax like %s to Scryfall",
    async (text) => {
      const view = adder()
      await search(view, text)
      expect(mockAction).toHaveBeenCalledTimes(1)
    },
  )
})

describe("with the device's Magic card file", () => {
  const { commanderRulesUpdatedAt: _, ...withoutRules } = searchCard
  const shivan = {
    ...withoutRules,
    name: "Shivan Dragon",
    scryfallId: "shivan",
    colorIdentity: "R",
    typeLine: "Creature — Dragon",
    legalFormats: ["modern"],
  }

  async function searchFor(text: string, version = "1") {
    mockMagicCards = parseMagicCards(JSON.stringify({ version, cards: [shivan] }))
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="modern" onAdd={onAdd} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    jest.useFakeTimers()
    fireEvent.changeText(view.getByTestId("card-search-input"), `f:modern ${text}`)
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    return { view, onAdd }
  }

  it("answers on the device, and an added card fetches its rules text", async () => {
    mockAction.mockResolvedValue({
      ...shivan,
      oracleText: "Flying",
      commanderRulesUpdatedAt: "now",
    })
    const { view, onAdd } = await searchFor("dragon")
    fireEvent.press(view.getByLabelText("Add Shivan Dragon to deck"))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ scryfallId: "shivan" }))
    expect(mockAction).toHaveBeenCalledTimes(1)
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      scryfallId: "shivan",
      deviceId: expect.any(String),
    })
    await waitFor(() => expect(loadCardDetails().shivan?.oracleText).toBe("Flying"))
  })

  it("shows results as card images, and a card's sheet adds it", async () => {
    const { view, onAdd } = await searchFor("dragon")
    fireEvent.press(view.getByLabelText("Show card images"))
    fireEvent.press(view.getByLabelText("Show Shivan Dragon"))
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.press(await view.findByTestId("card-focus-add"))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ scryfallId: "shivan" }))
    fireEvent.press(view.getByLabelText("Show as list"))
    expect(view.getByLabelText("Add Shivan Dragon to deck")).toBeTruthy()
  })

  it("keeps a card's sheet open with the deck's reason when it can't be added", async () => {
    const { view, onAdd } = await searchFor("dragon")
    onAdd.mockReturnValue("Shivan Dragon is already in this deck.")
    fireEvent.press(view.getByLabelText("Show card images"))
    fireEvent.press(view.getByLabelText("Show Shivan Dragon"))
    fireEvent.press(await view.findByTestId("card-focus-add"))
    expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
    expect(view.getAllByText("Shivan Dragon is already in this deck.").length).toBeGreaterThan(0)
    fireEvent.press(view.getByTestId("card-focus-close"))
    fireEvent.press(view.getByLabelText("Show as list"))
  })

  it("asks Scryfall for a name the device's file doesn't have yet", async () => {
    mockAction.mockResolvedValue([])
    await searchFor("Ancestral")
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      deviceId: expect.any(String),
      query: "(Ancestral) f:modern",
    })
  })

  it("waits out a pause when a name the file lacks gets rate limited", async () => {
    mockAction.mockRejectedValue(
      new ConvexError({
        code: "scryfall_rate_limited",
        message: "Scryfall requests are paused. Try again shortly.",
        retryAfterMs: 3000,
      }),
    )
    const { view } = await searchFor("Ancestral")
    jest.useFakeTimers()
    await act(async () => jest.advanceTimersByTime(1500))
    jest.useRealTimers()
    expect(view.getByText(/Retrying in/)).toBeTruthy()
    expect(mockAction).toHaveBeenCalledTimes(1)
  })

  it("keeps a card's saved rules text when its device-file copy is added", async () => {
    saveCardDetails({
      shivan: { ...shivan, oracleText: "Flying", commanderRulesUpdatedAt: "now" },
    })
    const { view } = await searchFor("dragon")
    fireEvent.press(view.getByLabelText("Add Shivan Dragon to deck"))
    expect(loadCardDetails().shivan?.oracleText).toBe("Flying")
    expect(mockAction).not.toHaveBeenCalled()
  })

  it("preserves cached rules text while refreshing a stale non-legal card from Scryfall when added from the device file", async () => {
    const refreshedAt = "2026-12-12T23:30:00.000Z"
    let resolveById!: (value: unknown) => void
    saveCardDetails({
      shivan: {
        ...shivan,
        oracleText: "Flying",
        commanderLegality: "not_legal",
        commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
      },
    })
    mockAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveById = resolve
        }),
    )
    const { view } = await searchFor("dragon", "2026-12-07T00:00:00.000Z")
    fireEvent.press(view.getByLabelText("Add Shivan Dragon to deck"))
    expect(loadCardDetails().shivan).toMatchObject({
      oracleText: "Flying",
      commanderLegality: "legal",
    })
    expect(mockAction).toHaveBeenCalledTimes(1)
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      scryfallId: "shivan",
      deviceId: expect.any(String),
    })

    await act(async () => {
      resolveById({
        ...shivan,
        oracleText: "Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.",
        commanderLegality: "legal",
        commanderRulesUpdatedAt: refreshedAt,
      })
    })
    await waitFor(() =>
      expect(loadCardDetails().shivan).toMatchObject({
        oracleText: "Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.",
        commanderLegality: "legal",
        commanderRulesUpdatedAt: refreshedAt,
      }),
    )
  })

  it("keeps newer cached legality instead of copying an older device file value", async () => {
    saveCardDetails({
      shivan: {
        ...shivan,
        oracleText: "Flying",
        commanderLegality: "banned",
        commanderRulesUpdatedAt: "2026-12-11T00:00:00.000Z",
      },
    })
    mockMagicCards = parseMagicCards(
      JSON.stringify({ version: "2026-12-07T00:00:00.000Z", cards: [shivan] }),
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearch game="mtg" format="commander" onClose={jest.fn()} />
      </ThemeProvider>,
    )
    jest.useFakeTimers()
    fireEvent.changeText(view.getByTestId("card-search-input"), "dragon")
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    mockAction.mockImplementation(() => new Promise(() => {}))
    fireEvent.press(view.getByLabelText("Show Shivan Dragon"))
    expect(loadCardDetails().shivan).toMatchObject({
      oracleText: "Flying",
      commanderLegality: "banned",
      commanderRulesUpdatedAt: "2026-12-11T00:00:00.000Z",
    })
  })

  it("suggests how to finish a term while the player types it", async () => {
    const { view } = await searchFor("")
    const input = view.getByTestId("card-search-input")
    fireEvent.changeText(input, "f:modern t:dra")
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    expect(mockAction).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId("card-search-suggestion-t:dragon"))
    expect(barText(view)).toBe("f:modern t:dragon ")
    expect(view.queryByTestId("card-search-suggestion-t:dragon")).toBeNull()
  })

  it("answers syntax it can read on the device", async () => {
    const { view } = await searchFor("t:dragon")
    expect(view.getByLabelText("Add Shivan Dragon to deck")).toBeTruthy()
    expect(mockAction).not.toHaveBeenCalled()
  })

  it("looks up rules on the device offline, and says which syntax needs a connection", async () => {
    jest.useFakeTimers()
    try {
      mockConnection.isWebSocketConnected = false
      mockMagicCards = parseMagicCards(JSON.stringify({ version: "1", cards: [shivan] }))
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearch game="mtg" format="modern" onClose={jest.fn()} />
        </ThemeProvider>,
      )
      const input = view.getByTestId("card-search-input")
      fireEvent.changeText(input, "t:dragon")
      await act(async () => {})
      expect(view.getByLabelText("Show Shivan Dragon")).toBeTruthy()
      expect(view.queryByText("You’re offline. Searching the card list on this device.")).toBeNull()
      act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS))
      expect(view.getByText("You’re offline. Searching the card list on this device.")).toBeTruthy()
      const texts = view.UNSAFE_getAllByType(Text).map((node) => node.props.text ?? node.props.tx)
      expect(texts.indexOf("Shivan Dragon")).toBeLessThan(
        texts.indexOf("decks:cardSearch.offlineCardFile"),
      )
      fireEvent.changeText(input, "t:dragon o:flying")
      await act(async () => {})
      expect(
        view.getByText("You’re offline. Some of these search terms need a connection."),
      ).toBeTruthy()
      expect(view.queryByLabelText("Show Shivan Dragon")).toBeNull()
      expect(mockAction).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("says a format needs a connection offline when the card file predates legality", async () => {
    mockConnection.isWebSocketConnected = false
    const { legalFormats: _, ...unknownLegality } = shivan
    mockMagicCards = parseMagicCards(JSON.stringify({ version: "1", cards: [unknownLegality] }))
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearch game="mtg" format="modern" onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "f:modern dragon")
    expect(
      await view.findByText("You’re offline. Some of these search terms need a connection."),
    ).toBeTruthy()
  })

  it("sends syntax the device can't read to Scryfall", async () => {
    mockAction.mockResolvedValue([])
    await searchFor("o:flying")
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      deviceId: expect.any(String),
      query: "(o:flying) f:modern",
    })
  })
})

it("starts a deck's search on its format and lets the player pick other formats or none", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen game="mtg" format="modern" onAdd={jest.fn()} onClose={jest.fn()} />
    </ThemeProvider>,
  )
  const lastQuery = async () => {
    await act(async () => jest.advanceTimersByTime(400))
    return mockAction.mock.lastCall?.[1].query
  }
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  expect(view.getByTestId("card-filter-format-modern").props.accessibilityState.selected).toBe(true)
  expect(view.getByText("Pauper")).toBeTruthy()
  // why: the card file hasn't loaded, so Type offers the basic types.
  expect(view.getByTestId("card-filter-type-Creature")).toBeTruthy()
  fireEvent.press(view.getByTestId("card-filter-manaValue-2"))
  fireEvent.press(view.getByTestId("card-filter-manaValue-2"))
  expect(await lastQuery()).toBeUndefined()
  expect(view.queryByTestId("card-filter-power->=")).toBeNull()
  fireEvent.press(view.getByTestId("card-filter-power-1"))
  fireEvent.press(view.getByTestId("card-filter-power->="))
  expect(await lastQuery()).toBe("f:modern pow>=1")
  expect(barText(view)).toBe("f:modern pow>=1 ")
  fireEvent.press(view.getByTestId("card-filter-format-legacy"))
  expect(await lastQuery()).toBe("f:modern f:legacy pow>=1")
  fireEvent.press(view.getByTestId("card-filter-format-modern"))
  fireEvent.press(view.getByTestId("card-filter-format-legacy"))
  fireEvent.press(view.getByText("Done"))
  expect(await lastQuery()).toBe("pow>=1")
})

it("lights up the filters a player types as syntax", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen game="mtg" format="modern" onAdd={jest.fn()} onClose={jest.fn()} />
    </ThemeProvider>,
  )
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:modern t:creature mv<=2 bolt")
  await act(async () => jest.advanceTimersByTime(400))
  expect(mockAction.mock.lastCall?.[1].query).toBe("(bolt) f:modern t:creature mv<=2")
  fireEvent.press(view.getByTestId("card-filters-button"))
  await act(async () => {})
  expect(view.getByTestId("card-filter-type-Creature").props.accessibilityState.selected).toBe(true)
  expect(view.getByTestId("card-filter-manaValue-2").props.accessibilityState.selected).toBe(true)
  expect(view.getByTestId("card-filter-manaValue-<=").props.accessibilityState.selected).toBe(true)
  const color = (text: string) => StyleSheet.flatten(view.getByText(text).props.style).color
  expect(color("t:creature")).toBe(color("Type"))
  expect(color("Creature")).toBe(color("Type"))
  expect(color("mv<=2")).toBe(color("Cost"))
  expect(color("t:creature")).not.toBe(color("mv<=2"))
  expect(color("bolt")).toBe(darkColors.text)
  fireEvent.press(view.getByTestId("card-filter-type-Creature"))
  expect(barText(view)).toBe("f:modern mv<=2 bolt")
})

it("looks cards up without a deck: no adding, and a tapped card opens its sheet", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([{ ...searchCard, oracleText: "Counterspells cost less." }])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearch game="mtg" format="commander" presentation="screen" onClose={jest.fn()} />
    </ThemeProvider>,
  )
  expect(view.getByText("Cards")).toBeTruthy()
  expect(view.queryByText("Add to")).toBeNull()
  fireEvent.changeText(view.getByTestId("card-search-input"), "baral")
  await act(async () => jest.advanceTimersByTime(400))
  jest.useRealTimers()
  expect(view.queryByLabelText("Add Baral to deck")).toBeNull()
  expect(mockAction).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ query: "baral" }),
  )
  fireEvent.press(view.getByLabelText("Show Baral"))
  await waitFor(() => expect(view.getByTestId("card-focus-image")).toBeTruthy())
  expect(view.queryByTestId("set-commander")).toBeNull()
  expect(view.queryByTestId("card-focus-quantity")).toBeNull()
})

describe("adding into a deck's draft", () => {
  async function searchDeck(props: { game: string; format: string; deckCards: DeckCard[] }) {
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearch {...props} presentation="screen" onAdd={onAdd} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    jest.useFakeTimers()
    fireEvent.changeText(view.getByTestId("card-search-input"), "is")
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    return { view, onAdd }
  }

  it("adds a Magic result to Main or Side without a section picker, and lists deck matches", async () => {
    mockAction.mockResolvedValue([{ ...searchCard, name: "Isochron Scepter", scryfallId: "iso" }])
    const island = { name: "Island", quantity: 2, scryfallId: "island", section: "main" }
    const { view, onAdd } = await searchDeck({
      game: "mtg",
      format: "modern",
      deckCards: [island],
    })

    expect(view.queryByTestId("card-search-section")).toBeNull()
    fireEvent.press(view.getByLabelText("Add Isochron Scepter to deck"))
    fireEvent.press(view.getByLabelText("Add Isochron Scepter to Sideboard"))
    expect(view.getByText("In this deck")).toBeTruthy()
    expect(view.getByText("2 in Main deck")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Add another Island"))
    expect(onAdd.mock.calls.map(([card]) => [card.name, card.section, card.quantity])).toEqual([
      ["Isochron Scepter", "main", 1],
      ["Isochron Scepter", "sideboard", 1],
      ["Island", "main", 1],
    ])
  })

  it("shows a result already in the deck once, with its count inline", async () => {
    mockAction.mockResolvedValue([{ ...searchCard, name: "Isochron Scepter", scryfallId: "iso" }])
    const scepter = { name: "Isochron Scepter", quantity: 2, scryfallId: "iso", section: "main" }
    const sideScepter = {
      name: "Isochron Scepter",
      quantity: 1,
      scryfallId: "iso",
      section: "sideboard",
    }
    const { view, onAdd } = await searchDeck({
      game: "mtg",
      format: "modern",
      deckCards: [scepter, sideScepter],
    })

    expect(view.queryByText("In this deck")).toBeNull()
    expect(view.getAllByText("Isochron Scepter")).toHaveLength(1)
    expect(view.getByText("2 in Main deck")).toBeTruthy()
    expect(view.getByText("1 in Sideboard")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Add Isochron Scepter to deck"))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Isochron Scepter", quantity: 1 }),
    )
  })

  it("keeps the in-deck section in grid mode, where tiles cannot show the count", async () => {
    mockAction.mockResolvedValue([{ ...searchCard, name: "Isochron Scepter", scryfallId: "iso" }])
    const scepter = { name: "Isochron Scepter", quantity: 1, scryfallId: "iso", section: "main" }
    const { view } = await searchDeck({
      game: "mtg",
      format: "modern",
      deckCards: [scepter],
    })

    expect(view.queryByText("In this deck")).toBeNull()
    fireEvent.press(view.getByTestId("card-view-button"))
    expect(view.getByText("In this deck")).toBeTruthy()
    expect(view.getByText("1 in Main deck")).toBeTruthy()
    fireEvent.press(view.getByTestId("card-view-button"))
  })

  it("keeps the section picker where Main and Side do not reach every section", async () => {
    mockAction.mockResolvedValue([
      { game: "ygo", cardId: "dragon", name: "Isolde", typeLabel: "Fusion Monster" },
    ])
    const { view, onAdd } = await searchDeck({ game: "ygo", format: "advanced", deckCards: [] })

    fireEvent.press(view.getByTestId("card-search-section"))
    await waitFor(() => expect(view.getByTestId("card-search-section-option-extra")).toBeTruthy())
    fireEvent.press(view.getByTestId("card-search-section-option-extra"))
    fireEvent.press(view.getByLabelText("Add Isolde to deck"))
    fireEvent.press(view.getByLabelText("Add Isolde to Side Deck"))
    expect(onAdd.mock.calls.map(([card]) => card.section)).toEqual(["extra", "side"])
  })

  it("adds a Riftbound Legend, Battlefield, or Rune to its own section unless one is picked", async () => {
    const card = (name: string, category: string) => ({
      game: "riftbound",
      cardId: name,
      name,
      category,
      facets: [],
    })
    mockAction.mockResolvedValue([
      card("Annie, Dark Child", "Legend"),
      card("Void Gate", "Battlefield"),
      card("Fury Rune", "Rune"),
      card("Annie, Fiery", "Unit"),
    ])
    const { view, onAdd } = await searchDeck({
      game: "riftbound",
      format: "constructed",
      deckCards: [],
    })

    for (const name of ["Annie, Dark Child", "Void Gate", "Fury Rune", "Annie, Fiery"])
      fireEvent.press(view.getByLabelText(`Add ${name} to deck`))
    fireEvent.press(view.getByLabelText("Add Fury Rune to Sideboard"))
    fireEvent.press(view.getByTestId("card-search-section"))
    await waitFor(() =>
      expect(view.getByTestId("card-search-section-option-champion")).toBeTruthy(),
    )
    fireEvent.press(view.getByTestId("card-search-section-option-champion"))
    fireEvent.press(view.getByLabelText("Add Annie, Dark Child to deck"))
    expect(onAdd.mock.calls.map(([added]) => [added.name, added.section])).toEqual([
      ["Annie, Dark Child", "legend"],
      ["Void Gate", "battlefields"],
      ["Fury Rune", "runes"],
      ["Annie, Fiery", "main"],
      ["Fury Rune", "sideboard"],
      ["Annie, Dark Child", "champion"],
    ])
  })

  it("keeps the picker for Brawl, whose Commander has no commander flow", async () => {
    mockAction.mockResolvedValue([])
    const { view } = await searchDeck({ game: "mtg", format: "brawl", deckCards: [] })

    fireEvent.press(view.getByTestId("card-search-section"))
    await waitFor(() =>
      expect(view.getByTestId("card-search-section-option-commander")).toBeTruthy(),
    )
  })
})

describe("Pauper Commander and rarity filters", () => {
  const cracklingDrake = {
    name: "Crackling Drake",
    scryfallId: "drake",
    oracleId: "drake-oracle",
    typeLine: "Creature — Drake",
    rarity: "uncommon",
    commanderEligibility: "ineligible",
    commanderLegality: "legal",
    pauperCommanderLegality: "not_legal",
    colorIdentity: "UR",
    commanderRulesUpdatedAt: new Date().toISOString(),
  }

  it("finds and sets a non-legendary uncommon creature in Choose commander for Pauper Commander", async () => {
    jest.useFakeTimers()
    mockDetailsAction.mockResolvedValue(cracklingDrake)
    mockAction.mockResolvedValue([cracklingDrake])
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="paupercommander"
          initialSection="commander"
          commanderCards={[]}
          onAdd={onAdd}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(barText(view)).toBe("")
    fireEvent.changeText(view.getByTestId("card-search-input"), "Crackling Drake")
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      deviceId: expect.any(String),
      game: "mtg",
      query: "(Crackling Drake) is:paupercommander r:uncommon",
    })
    fireEvent.press(view.getByLabelText("Preview Crackling Drake as commander"))
    await act(async () => {})
    fireEvent.press(view.getByTestId("set-commander"))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Crackling Drake",
        section: "commander",
        board: "commander",
      }),
    )
  })

  it("hydrates non-legendary creatures already in a Pauper Commander deck for Choose commander", async () => {
    saveCardDetails({ drake: { typeLine: "Creature — Drake" } })
    mockAction.mockResolvedValue([{ scryfallId: "drake", details: cracklingDrake }])
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="paupercommander"
          initialSection="commander"
          commanderCards={[{ name: "Crackling Drake", quantity: 1, scryfallId: "drake" }]}
          onAdd={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    await waitFor(() =>
      expect(view.getByLabelText("Preview Crackling Drake as commander")).toBeTruthy(),
    )
  })

  it("prefills f:paupercommander and commander colors when adding cards to the 99", async () => {
    saveCardDetails({ drake: cracklingDrake })
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="paupercommander"
          initialSection="main"
          commanderCards={[
            { name: "Crackling Drake", quantity: 1, scryfallId: "drake", section: "commander" },
          ]}
          onAdd={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(barText(view)).toBe("f:paupercommander id<=ur ")
  })

  it("offers Common, Uncommon, Rare, and Mythic in the Filters UI and updates the query", async () => {
    jest.useFakeTimers()
    mockAction.mockResolvedValue([])
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="constructed" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("card-filters-button"))
    await act(async () => {})
    expect(view.getByText("Rarity")).toBeTruthy()
    for (const label of ["Common", "Uncommon", "Rare", "Mythic"])
      expect(view.getByLabelText(label)).toBeTruthy()
    fireEvent.press(view.getByTestId("card-filter-rarity-common"))
    expect(barText(view)).toBe("r:common ")
    fireEvent.press(view.getByTestId("card-filter-rarity-uncommon"))
    expect(barText(view)).toBe("(r:common or r:uncommon) ")
    fireEvent.press(view.getByText("Done"))
    await act(async () => jest.advanceTimersByTime(400))
    jest.useRealTimers()
    expect(mockAction).toHaveBeenLastCalledWith(expect.anything(), {
      deviceId: expect.any(String),
      game: "mtg",
      query: "(r:common or r:uncommon)",
    })
  })

  it("offers Keywords and Type in the sheet before the card file loads", async () => {
    mockAction.mockResolvedValue([])
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="constructed" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("card-filters-button"))
    await act(async () => {})
    expect(view.getByLabelText("Search keywords")).toBeTruthy()
    for (const option of ["Flying", "First Strike", "Creature"]) {
      expect(view.getByLabelText(option)).toBeTruthy()
    }
  })
})

describe("per-card prices and owned badges in card search", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    catalogDb.setMeta("mtg:printings_variants1_checked_at", String(Date.now()))
    catalogDb.setMeta("mtg:prices_cond1_checked_at", String(Date.now()))
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-cmm",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "bolt-fdn",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "fdn",
          collectorNumber: "100",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "rift-cmm",
          cardId: "ora-rift",
          name: "Cyclonic Rift",
          nameNormalized: "cyclonic rift",
          setCode: "cmm",
          collectorNumber: "84",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 250,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "bolt-fdn",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 150,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "rift-cmm",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 3499,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])
  })

  afterEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("answers a set-filtered search from the printing catalog without a network round trip", async () => {
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Sol Ring",
            scryfallId: "sol-other-set",
            oracleId: "ora-sol",
            typeLine: "Artifact",
            commanderEligibility: "ineligible",
          },
        ],
      }),
    )
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="commander"
          onAdd={onAdd}
          onClose={jest.fn()}
          collection={{
            summary: null,
            actions: null,
            entries: [],
            renderEntry: () => <></>,
            // why: the real collection resolves the row's printing by the result's scryfall id, so this proves the set answer claims the searched set.
            catalogDetail: (card) => {
              const printing = resolveCardPrinting("mtg", {
                name: card.name,
                scryfallId: "scryfallId" in card ? card.scryfallId : undefined,
              }).printing
              return printing
                ? `${printing.setCode.toUpperCase()} • #${printing.collectorNumber}`
                : undefined
            },
            catalogAction: () => null,
          }}
        />
      </ThemeProvider>,
    )
    const setReads = jest.spyOn(catalogDb, "findPrintingsBySet")
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:cmm so")
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:cmm sol")
    expect(setReads).toHaveBeenCalledTimes(1)
    setReads.mockRestore()
    await act(async () => {})
    expect(view.getByText("Sol Ring")).toBeTruthy()
    expect(view.getByText("CMM • #410")).toBeTruthy()
    expect(mockAction).not.toHaveBeenCalled()
    expect(view.queryByText(/Card data on this device/)).toBeNull()
    await act(async () => {
      fireEvent.press(view.getByLabelText("Add Sol Ring to deck"))
    })
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ scryfallId: "sol-cmm", oracleId: "ora-sol" }),
    )
  })

  it("does not call an offline set answer's terms unanswerable", async () => {
    jest.useFakeTimers()
    try {
      mockConnection.isWebSocketConnected = false
      mockMagicCards = parseMagicCards(
        JSON.stringify({
          version: "1",
          cards: [
            {
              name: "Sol Ring",
              scryfallId: "sol-other-set",
              oracleId: "ora-sol",
              typeLine: "Artifact",
              commanderEligibility: "ineligible",
            },
          ],
        }),
      )
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearch game="mtg" format="commander" onClose={jest.fn()} />
        </ThemeProvider>,
      )
      fireEvent.changeText(view.getByTestId("card-search-input"), "s:cmm sol")
      await act(async () => {})
      expect(view.getByText("Sol Ring")).toBeTruthy()
      act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS))
      expect(view.getByText("You’re offline. Searching the card list on this device.")).toBeTruthy()
      expect(
        view.queryByText("You’re offline. Some of these search terms need a connection."),
      ).toBeNull()
    } finally {
      jest.useRealTimers()
      mockConnection.isWebSocketConnected = true
    }
  })

  it("warns when a locally answered set search rides on an old catalog", async () => {
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Sol Ring",
            scryfallId: "sol-other-set",
            oracleId: "ora-sol",
            typeLine: "Artifact",
            commanderEligibility: "ineligible",
          },
        ],
      }),
    )
    catalogDb.setMeta("printings:mtg:version", new Date(Date.now() - 3 * 86_400_000).toISOString())
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="commander" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:cmm sol")
    await act(async () => {})
    expect(
      view.getByText("Card data on this device is 3 days old, so newer printings may be missing."),
    ).toBeTruthy()
  })

  it("keeps an unknown set on the network", async () => {
    jest.useFakeTimers()
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Sol Ring",
            scryfallId: "sol-other-set",
            oracleId: "ora-sol",
            typeLine: "Artifact",
            commanderEligibility: "ineligible",
          },
        ],
      }),
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="commander" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:trk sol")
    await act(async () => {
      jest.advanceTimersByTime(400)
    })
    expect(mockAction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ query: "s:trk sol" }),
    )
    jest.useRealTimers()
  })

  it("drops stale faceDetails when claiming a different printing of a double-faced card", async () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "delver-isd",
          cardId: "ora-delver",
          name: "Delver of Secrets // Insectile Aberration",
          nameNormalized: "delver of secrets // insectile aberration",
          setCode: "isd",
          setName: "Innistrad",
          collectorNumber: "51",
          finishes: ["nonfoil"],
          imageUrl: "https://img.example/delver-isd.jpg",
          smallImageUrl: "https://img.example/delver-isd-sm.jpg",
        },
      ],
      "v1",
    )
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Delver of Secrets // Insectile Aberration",
            scryfallId: "delver-inr",
            oracleId: "ora-delver",
            typeLine: "Creature — Human Wizard // Creature — Human Insect",
            commanderEligibility: "ineligible",
            faceDetails: JSON.stringify([
              { name: "Delver of Secrets", imageUrl: "https://img.example/delver-inr-front.jpg" },
              { name: "Insectile Aberration", imageUrl: "https://img.example/delver-inr-back.jpg" },
            ]),
          },
        ],
      }),
    )
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="commander" onAdd={onAdd} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:isd delver")
    await act(async () => {})
    await act(async () => {
      fireEvent.press(view.getByLabelText("Add Delver of Secrets // Insectile Aberration to deck"))
    })
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        scryfallId: "delver-isd",
        imageUrl: "https://img.example/delver-isd.jpg",
      }),
    )
    expect(loadCardDetails()["delver-isd"]).toBeDefined()
    expect(loadCardDetails()["delver-isd"]?.faceDetails).toBeUndefined()
  })

  it("falls back to Scryfall online when a set has cards missing from the weekly card file", async () => {
    jest.useFakeTimers()
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-new",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "new",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
        ...["Alpha", "Beta", "Gamma", "Delta"].map((name, index) => ({
          game: "mtg",
          printingId: `new-${index + 2}`,
          cardId: `ora-new-${index + 2}`,
          name,
          nameNormalized: name.toLowerCase(),
          setCode: "new",
          collectorNumber: String(index + 2),
          finishes: ["nonfoil"],
        })),
      ],
      "v1",
    )
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Sol Ring",
            scryfallId: "sol-other-set",
            oracleId: "ora-sol",
            typeLine: "Artifact",
            commanderEligibility: "ineligible",
          },
        ],
      }),
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="commander" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("card-search-input"), "s:new")
    await act(async () => {
      jest.advanceTimersByTime(400)
    })
    expect(mockAction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ query: "s:new" }),
    )
    jest.useRealTimers()
  })

  it("shows formatted prices and owned badges in list, grid, and in-deck matches without extra queries on add or keystrokes", async () => {
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "sol-cmm",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "bolt-fdn",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 3,
    })

    mockAction.mockResolvedValue([
      {
        ...searchCard,
        name: "Sol Ring",
        scryfallId: "sol-cmm",
        oracleId: "ora-sol",
        typeLine: "Artifact",
      },
      {
        ...searchCard,
        name: "Lightning Bolt",
        scryfallId: "bolt-fdn",
        oracleId: "ora-bolt",
        typeLine: "Instant",
      },
      {
        ...searchCard,
        name: "Cyclonic Rift",
        scryfallId: "rift-cmm",
        oracleId: "ora-rift",
        typeLine: "Instant",
      },
    ])

    const deckCards = [
      {
        name: "Sol Ring",
        quantity: 1,
        oracleId: "ora-sol",
        scryfallId: "sol-cmm",
        section: "main",
      },
    ]
    const onAdd = jest.fn()
    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const perRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearch
            game="mtg"
            format="modern"
            presentation="screen"
            deckCards={deckCards}
            onAdd={onAdd}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )

      jest.useFakeTimers()
      const input = view.getByTestId("card-search-input")
      fireEvent.changeText(input, "so")
      await act(async () => jest.advanceTimersByTime(400))

      expect(view.getAllByText("$2.50")).toHaveLength(1)
      expect(view.getByText("1 in Main deck")).toBeTruthy()
      expect(view.getAllByText("Owned")).toHaveLength(1)
      expect(view.getByText("$1.50")).toBeTruthy()
      expect(view.getByText("3 owned")).toBeTruthy()
      expect(view.getByText("$34.99")).toBeTruthy()
      expect(perRowSpy).not.toHaveBeenCalled()

      expect(batchSpy.mock.calls).toEqual([
        ["mtg", ["sol-cmm"]],
        ["mtg", ["sol-cmm", "bolt-fdn", "rift-cmm"]],
      ])
      fireEvent.press(view.getByLabelText("Add Cyclonic Rift to deck"))
      expect(batchSpy).toHaveBeenCalledTimes(2)

      fireEvent.changeText(input, "sol")
      expect(view.getAllByText("$2.50")).toHaveLength(1)
      expect(view.getByText("1 in Main deck")).toBeTruthy()
      expect(batchSpy).toHaveBeenCalledTimes(2)

      fireEvent.changeText(input, "cyc")
      expect(batchSpy).toHaveBeenCalledTimes(2)

      fireEvent.press(view.getByTestId("card-view-button"))
      expect(view.getByLabelText("Show Lightning Bolt, $1.50, 3 owned")).toBeTruthy()
      expect(view.getByText("$1.50")).toBeTruthy()
      expect(view.getByText("3 owned")).toBeTruthy()
      expect(view.getByText("$34.99")).toBeTruthy()
      fireEvent.press(view.getByTestId("card-view-button"))
    } finally {
      jest.useRealTimers()
      batchSpy.mockRestore()
      perRowSpy.mockRestore()
    }
  })

  it("shows prices and owned badges for offline cached search results", () => {
    mockConnection.isWebSocketConnected = false
    addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "bolt-fdn",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })

    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearchScreen
            game="mtg"
            format="modern"
            initialSection="main"
            offlineCandidates={[
              {
                game: "mtg",
                card: {
                  name: "Lightning Bolt",
                  quantity: 4,
                  oracleId: "ora-bolt",
                  scryfallId: "bolt-fdn",
                },
              },
            ]}
            onAdd={jest.fn()}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )

      fireEvent.changeText(view.getByTestId("card-search-input"), "bolt")
      expect(view.getByText("$1.50")).toBeTruthy()
      expect(view.getByText("2 owned")).toBeTruthy()
      const callsAfterMatch = batchSpy.mock.calls.length
      fireEvent.press(view.getByLabelText("Add Lightning Bolt to deck"))
      expect(batchSpy).toHaveBeenCalledTimes(callsAfterMatch)
    } finally {
      batchSpy.mockRestore()
    }
  })

  it("lets a common reprint returned by is:paupercommander be picked and committed with an empty printing catalog", async () => {
    const commonMaw = {
      ...searchCard,
      name: "Abundant Maw",
      scryfallId: "maw-m3c-common",
      oracleId: "ora-maw",
      typeLine: "Creature — Eldrazi Leech",
      oracleText: "Emerge {6}{B}",
      rarity: "common",
      commanderLegality: "legal",
      pauperCommanderLegality: "legal",
      colorIdentity: "B",
    }
    mockAction.mockResolvedValue([commonMaw])
    let draft = { cards: [] as DeckCard[] }
    const onAdd = jest.fn((card: DeckCard) => {
      const next = applyDeckEdit(
        draft,
        { type: "add", card },
        { game: "mtg", format: "paupercommander" },
      )
      if ("error" in next) return next.error
      draft = next
      return undefined
    })

    jest.useFakeTimers()
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearchScreen
            game="mtg"
            format="paupercommander"
            initialSection="commander"
            deckCards={draft.cards}
            onAdd={onAdd}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent.changeText(view.getByTestId("card-search-input"), "abundant maw")
      await act(async () => jest.advanceTimersByTime(400))

      fireEvent.press(view.getByText("Abundant Maw"))
      fireEvent.press(view.getByTestId("set-commander"))
      expect(onAdd).toHaveBeenCalledTimes(1)
      expect(draft.cards).toEqual([
        expect.objectContaining({ name: "Abundant Maw", section: "commander" }),
      ])
      expect(loadCardDetails()["maw-m3c-common"]?.hasUncommonPrinting).toBe("true")
    } finally {
      jest.useRealTimers()
    }
  })

  it("does not tag common-only main-deck Pauper Commander search results with hasUncommonPrinting", async () => {
    const squadronHawk = {
      ...searchCard,
      name: "Squadron Hawk",
      scryfallId: "hawk-common",
      oracleId: "ora-hawk",
      typeLine: "Creature — Bird",
      oracleText: "Flying",
      rarity: "common",
      commanderEligibility: "ineligible",
      commanderLegality: "legal",
      pauperCommanderLegality: "legal",
      colorIdentity: "W",
    }
    mockAction.mockResolvedValue([squadronHawk])
    let draft = { cards: [] as DeckCard[] }
    const onAdd = jest.fn((card: DeckCard) => {
      const next = applyDeckEdit(
        draft,
        { type: "add", card },
        { game: "mtg", format: "paupercommander" },
      )
      if ("error" in next) return next.error
      draft = next
      return undefined
    })

    jest.useFakeTimers()
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardSearchScreen
            game="mtg"
            format="paupercommander"
            initialSection="main"
            deckCards={draft.cards}
            onAdd={onAdd}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent.changeText(view.getByTestId("card-search-input"), "f:paupercommander squadron hawk")
      await act(async () => jest.advanceTimersByTime(400))

      fireEvent.press(view.getByLabelText("Add Squadron Hawk to deck"))
      expect(onAdd).toHaveBeenCalledTimes(1)
      expect(loadCardDetails()["hawk-common"]?.hasUncommonPrinting).toBeUndefined()
      const promoted = applyDeckEdit(
        draft,
        { type: "chooseCommander", card: draft.cards[0] },
        { game: "mtg", format: "paupercommander" },
      )
      expect(promoted).toHaveProperty("error")
    } finally {
      jest.useRealTimers()
    }
  })

  it("batches stale commander candidate refreshes through byIds while skipping fresh and non-leading cards", async () => {
    const expiredAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    const freshAt = new Date().toISOString()
    const staleCards = Array.from({ length: 76 }, (_, index) => ({
      name: `Candidate ${index}`,
      quantity: 1,
      scryfallId: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
    }))
    const freshCommander = {
      name: "Fresh Commander",
      quantity: 1,
      scryfallId: "22222222-2222-4222-8222-000000000001",
    }
    const staleInstant = {
      name: "Opt",
      quantity: 1,
      scryfallId: "33333333-3333-4333-8333-000000000001",
    }
    saveCardDetails({
      ...Object.fromEntries(
        staleCards.map((card) => [
          card.scryfallId,
          {
            typeLine: "Creature — Drake",
            commanderEligibility: "ineligible",
            commanderLegality: "legal",
            pauperCommanderLegality: "not_legal",
            colorIdentity: "U",
            rarity: "uncommon",
            commanderRulesUpdatedAt: expiredAt,
          },
        ]),
      ),
      [freshCommander.scryfallId]: {
        typeLine: "Creature — Drake",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "U",
        rarity: "uncommon",
        commanderRulesUpdatedAt: freshAt,
      },
      [staleInstant.scryfallId]: {
        typeLine: "Instant",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "legal",
        colorIdentity: "U",
        rarity: "common",
        commanderRulesUpdatedAt: expiredAt,
      },
    })
    mockAction.mockImplementation(async (_ref, args: { scryfallIds: string[] }) =>
      args.scryfallIds.map((scryfallId) => ({
        scryfallId,
        details: {
          typeLine: "Creature — Drake",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "not_legal",
          colorIdentity: "U",
          rarity: "uncommon",
          commanderRulesUpdatedAt: freshAt,
        },
      })),
    )

    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="paupercommander"
          initialSection="commander"
          commanderCards={[...staleCards, freshCommander, staleInstant]}
          onAdd={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(2))
    expect(
      mockAction.mock.calls.map(([, args]) => (args as { scryfallIds: string[] }).scryfallIds),
    ).toEqual([
      staleCards.slice(0, 75).map((card) => card.scryfallId),
      staleCards.slice(75).map((card) => card.scryfallId),
    ])
    expect(
      mockAction.mock.calls.every(
        ([, args]) => typeof (args as { deviceId?: string }).deviceId === "string",
      ),
    ).toBe(true)
    expect(view.getByLabelText("Preview Candidate 0 as commander")).toBeTruthy()
    expect(view.getByLabelText("Preview Fresh Commander as commander")).toBeTruthy()
  })
})

describe("collection catalog matching", () => {
  function ownedEntry(overrides: {
    id: string
    printingId: string
    name?: string
    setCode: string
    collectorNumber: string
    retailCents?: number
  }) {
    return {
      entry: {
        id: overrides.id,
        game: "mtg",
        cardId: "ora-sol",
        printingId: overrides.printingId,
        name: overrides.name ?? "Sol Ring",
        setCode: overrides.setCode,
        collectorNumber: overrides.collectorNumber,
        finish: "nonfoil",
        condition: "NM",
        language: "en",
        quantity: 1,
        createdAt: 0,
        updatedAt: 0,
      },
      retailCents: overrides.retailCents ?? 250,
      buylistCents: 0,
    }
  }

  function catalogCard(overrides: {
    scryfallId: string
    name?: string
    setCode: string
    collectorNumber: string
  }) {
    return {
      scryfallId: overrides.scryfallId,
      oracleId: "ora-sol",
      name: overrides.name ?? "Sol Ring",
      setCode: overrides.setCode,
      collectorNumber: overrides.collectorNumber,
      typeLine: "Artifact",
    }
  }

  function renderCollectionSearch(
    owned: ReturnType<typeof ownedEntry>[],
    catalog: ReturnType<typeof catalogCard>[],
    game: "mtg" | "gundam" = "mtg",
  ) {
    mockAction.mockResolvedValue(catalog)
    return render(
      <ThemeProvider initialContext="dark">
        <CardSearch
          game={game}
          format="commander"
          presentation="screen"
          onClose={jest.fn()}
          collection={{
            actions: null,
            summary: <Text>summary</Text>,
            entries: owned,
            renderEntry: ({ entry }) => (
              <Text>
                OWNED {entry.name} {entry.setCode} #{entry.collectorNumber}
              </Text>
            ),
            catalogDetail: (card) =>
              "setCode" in card && card.setCode
                ? `CATALOG ${card.setCode} #${card.collectorNumber}`
                : card.name,
            catalogAction: () => null,
          }}
        />
      </ThemeProvider>,
    )
  }

  async function search(view: ReturnType<typeof render>, text: string) {
    jest.useFakeTimers()
    try {
      fireEvent.changeText(view.getByTestId("card-search-input"), text)
      await act(async () => jest.advanceTimersByTime(400))
    } finally {
      jest.useRealTimers()
    }
  }

  it("shows one row per unowned Gundam code even when the names match", async () => {
    catalogDb.clearAll()
    mockNameIndex = cardNameIndex(["Amuro Ray"])
    catalogDb.replacePrintings(
      "gundam",
      ["GD05-085", "ST01-010", "ST01-010"].map((cardId, i) => ({
        game: "gundam",
        printingId: `tcg:${i}`,
        cardId,
        name: "Amuro Ray",
        nameNormalized: "amuro ray",
        setCode: cardId.split("-")[0].toLowerCase(),
        collectorNumber: cardId,
        finishes: ["nonfoil"],
      })),
      "v1",
    )
    const owned = ownedEntry({
      id: "owned-amuro",
      printingId: "tcg:0",
      name: "Amuro Ray",
      setCode: "gd05",
      collectorNumber: "GD05-085",
    })
    owned.entry.game = "gundam"
    owned.entry.cardId = "GD05-085"
    const view = renderCollectionSearch([owned], [], "gundam")
    await search(view, "amuro ray")
    expect(view.getByText("OWNED Amuro Ray gd05 #GD05-085")).toBeTruthy()
    expect(view.queryByText("CATALOG gd05 #gd05-085")).toBeNull()
    expect(view.getByText("CATALOG st01 #st01-010")).toBeTruthy()
  })

  it("matches an owned TRC printing for sol ring s:trc and hides it from Catalog", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-trc",
          printingId: "trc-499",
          setCode: "trc",
          collectorNumber: "499",
        }),
      ],
      [catalogCard({ scryfallId: "trc-499", setCode: "trc", collectorNumber: "499" })],
    )
    await search(view, "sol ring s:trc")
    expect(view.getByText("OWNED Sol Ring trc #499")).toBeTruthy()
    expect(view.queryByText("CATALOG trc #499")).toBeNull()
  })

  it("does not match an unrelated owned printing for sol ring s:trc", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-cmm",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
        }),
      ],
      [catalogCard({ scryfallId: "trc-499", setCode: "trc", collectorNumber: "499" })],
    )
    await search(view, "sol ring s:trc")
    expect(view.queryByText("OWNED Sol Ring cmm #410")).toBeNull()
    expect(view.getByText("CATALOG trc #499")).toBeTruthy()
  })

  it("hides only the owned printing when s:40k returns two printings", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-249",
          printingId: "40k-249",
          setCode: "40k",
          collectorNumber: "249",
        }),
      ],
      [
        catalogCard({ scryfallId: "40k-249", setCode: "40k", collectorNumber: "249" }),
        catalogCard({ scryfallId: "40k-250", setCode: "40k", collectorNumber: "250" }),
      ],
    )
    await search(view, "sol ring s:40k")
    expect(view.getByText("OWNED Sol Ring 40k #249")).toBeTruthy()
    expect(view.queryByText("CATALOG 40k #249")).toBeNull()
    expect(view.getByText("CATALOG 40k #250")).toBeTruthy()
  })

  it("matches an owned card by name for card-level syntax even with a different catalog printing", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-cmm",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
        }),
      ],
      [catalogCard({ scryfallId: "lea-1", setCode: "lea", collectorNumber: "1" })],
    )
    await search(view, 'sol ring o:"Add {C}{C}"')
    expect(view.getByText("OWNED Sol Ring cmm #410")).toBeTruthy()
    expect(view.queryByText("CATALOG lea #1")).toBeNull()
  })

  it("treats negated and parenthesized set terms, is:fullart, and cn comparisons as printing-scoped", async () => {
    const owned = [
      ownedEntry({
        id: "owned-trc",
        printingId: "trc-499",
        setCode: "trc",
        collectorNumber: "499",
      }),
    ]
    const otherPrinting = [
      catalogCard({ scryfallId: "cmm-410", setCode: "cmm", collectorNumber: "410" }),
    ]

    for (const q of ["sol ring -s:trc", "(s:cmm)", "sol ring is:fullart", "sol ring cn<450"]) {
      const view = renderCollectionSearch(owned, otherPrinting)
      await search(view, q)
      expect(view.queryByText("OWNED Sol Ring trc #499")).toBeNull()
      expect(view.getByText("CATALOG cmm #410")).toBeTruthy()
      view.unmount()
    }
  })

  it("matches a mythic printing returned by r:mythic even when the card file stores uncommon", async () => {
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [{ name: "Sol Ring", scryfallId: "sol", typeLine: "Artifact", rarity: "uncommon" }],
      }),
    )
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-v10",
          printingId: "v10-12",
          setCode: "v10",
          collectorNumber: "12",
        }),
        ownedEntry({
          id: "owned-cmm",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
        }),
      ],
      [catalogCard({ scryfallId: "v10-12", setCode: "v10", collectorNumber: "12" })],
    )
    await search(view, "sol ring r:mythic")
    expect(view.getByText("OWNED Sol Ring v10 #12")).toBeTruthy()
    expect(view.queryByText("OWNED Sol Ring cmm #410")).toBeNull()
    expect(view.queryByText("CATALOG v10 #12")).toBeNull()
  })

  it("clears previous set owned matches while an edited syntax search is still in flight", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-cmm",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
        }),
      ],
      [catalogCard({ scryfallId: "cmm-410", setCode: "cmm", collectorNumber: "410" })],
    )
    await search(view, "sol ring s:cmm")
    expect(view.getByText("OWNED Sol Ring cmm #410")).toBeTruthy()

    mockAction.mockReturnValue(new Promise(() => {}))
    fireEvent.changeText(view.getByTestId("card-search-input"), "sol ring s:trc")
    expect(view.queryByText("OWNED Sol Ring cmm #410")).toBeNull()
  })

  it("keeps a cheaper catalog printing when the owned printing costs more than a price filter", async () => {
    const view = renderCollectionSearch(
      [
        ownedEntry({
          id: "owned-exp",
          printingId: "exp-1",
          setCode: "exp",
          collectorNumber: "1",
          retailCents: 2000,
        }),
      ],
      [catalogCard({ scryfallId: "cheap-1", setCode: "cheap", collectorNumber: "2" })],
    )
    await search(view, "sol ring usd<=5")
    expect(view.queryByText("OWNED Sol Ring exp #1")).toBeNull()
    expect(view.getByText("CATALOG cheap #2")).toBeTruthy()
  })
})

describe("local non-Magic card packs", () => {
  beforeEach(() => {
    catalogDb.clearAll()
  })

  it("answers One Piece searches offline and online from SQLite without Convex and caches details", async () => {
    const pack = encodeLocalCards("1796991181 v1", [
      {
        cardId: "ST01-002",
        name: "Usopp",
        identityNamespace: "onepiece-card",
        category: "Character",
        printingId: "ST01-002",
        providerCardId: "ST01-002",
        setCode: "ST01",
        collectorNumber: "ST01-002",
        rarity: "Common",
        typeLine: "Character - Straw Hat Crew",
        oracleText: "[DON!! x2] [When Attacking] Your opponent cannot activate a [Blocker].",
        facets: JSON.stringify([
          { key: "power", value: "2000" },
          { key: "keywords", value: "Blocker, Rush" },
        ]),
      },
    ])
    await syncLocalCards("onepiece", {
      fetcher: jest.fn().mockResolvedValue(new Response(pack)),
      now: Date.now(),
    })

    mockConnection.isWebSocketConnected = false
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="onepiece" format="constructed" onAdd={onAdd} onClose={jest.fn()} />
      </ThemeProvider>,
    )

    fireEvent.changeText(view.getByTestId("card-search-input"), "usopp")
    await waitFor(() => expect(view.getByText("Usopp")).toBeTruthy())
    expect(mockAction).not.toHaveBeenCalled()

    fireEvent.press(view.getByLabelText("Add Usopp to deck"))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Usopp",
        game: "onepiece",
        cardId: "ST01-002",
        printingId: "ST01-002",
        identityNamespace: "onepiece-card",
        category: "Character",
      }),
    )
    const cached = Object.values(loadCardDetails())
    expect(cached).toContainEqual(
      expect.objectContaining({
        typeLine: "Character - Straw Hat Crew",
        oracleText: "[DON!! x2] [When Attacking] Your opponent cannot activate a [Blocker].",
        setName: "ST01",
        rarity: "Common",
        keywords: "Blocker\nRush",
        facets: JSON.stringify([
          { key: "power", value: "2000" },
          { key: "keywords", value: "Blocker, Rush" },
        ]),
      }),
    )
  })

  it("honors manifest cardCatalog and images controls and falls back online for missing cards", async () => {
    const pack = encodeLocalCards("v1", [
      {
        cardId: "lorcana-1",
        name: "Elsa - Snow Queen",
        identityNamespace: "lorcanajson-card",
        category: "Character",
        printingId: "lorcana-1-base",
        providerCardId: "lorcana-1",
        imageUrl: "https://example.com/elsa.jpg",
        smallImageUrl: "https://example.com/elsa-small.jpg",
      },
    ])
    await syncLocalCards("lorcana", {
      fetcher: jest.fn().mockResolvedValue(new Response(pack)),
      now: Date.now(),
    })

    mockManifest = [
      {
        id: "lorcana",
        capabilities: {
          integration: { technical: "available", release: "enabled" },
          cardCatalog: { technical: "available", release: "enabled" },
          images: { technical: "available", release: "disabled" },
        },
      },
    ]
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="lorcana" format="core" onAdd={onAdd} onClose={jest.fn()} />
      </ThemeProvider>,
    )

    fireEvent.changeText(view.getByTestId("card-search-input"), "elsa")
    await waitFor(() => expect(view.getByText("Elsa - Snow Queen")).toBeTruthy())
    fireEvent.press(view.getByLabelText("Add Elsa - Snow Queen to deck"))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Elsa - Snow Queen",
        imageUrl: undefined,
        smallImageUrl: undefined,
      }),
    )

    mockAction.mockResolvedValueOnce([
      {
        game: "lorcana",
        identityNamespace: "lorcanajson-card",
        cardId: "lorcana-2",
        name: "Mickey Mouse - Brave Little Tailor",
        facets: [],
        faces: [],
      },
    ])
    fireEvent.changeText(view.getByTestId("card-search-input"), "mickey")
    await waitFor(() => expect(mockAction).toHaveBeenCalled())
    await waitFor(() => expect(view.getByText("Mickey Mouse - Brave Little Tailor")).toBeTruthy())
    view.unmount()

    mockAction.mockClear()
    mockAction.mockResolvedValueOnce([])
    mockManifest = [
      {
        id: "lorcana",
        capabilities: {
          integration: { technical: "available", release: "enabled" },
          cardCatalog: { technical: "available", release: "disabled" },
          images: { technical: "available", release: "enabled" },
        },
      },
    ]
    const disabledView = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="lorcana" format="core" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent.changeText(disabledView.getByTestId("card-search-input"), "elsa")
    await waitFor(() => expect(mockAction).toHaveBeenCalled())
    expect(disabledView.queryByText("Elsa - Snow Queen")).toBeNull()
  })

  it("keeps cached alternate printings visible offline alongside the local pack printing", async () => {
    const pack = encodeLocalCards("v1", [
      {
        cardId: "lorcana-1",
        name: "Elsa - Snow Queen",
        identityNamespace: "lorcanajson-card",
        category: "Character",
        printingId: "lorcana-1-base",
        providerCardId: "lorcana-1",
      },
    ])
    await syncLocalCards("lorcana", {
      fetcher: jest.fn().mockResolvedValue(new Response(pack)),
      now: Date.now(),
    })

    mockConnection.isWebSocketConnected = false
    const onAdd = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="lorcana"
          format="core"
          onAdd={onAdd}
          onClose={jest.fn()}
          offlineCandidates={[
            {
              game: "lorcana",
              card: {
                name: "Elsa - Snow Queen",
                quantity: 1,
                game: "lorcana",
                cardId: "lorcana-1",
                printingId: "lorcana-1-enchanted",
                identityNamespace: "lorcanajson-card",
              },
            },
          ]}
        />
      </ThemeProvider>,
    )

    fireEvent.changeText(view.getByTestId("card-search-input"), "elsa")
    await waitFor(() =>
      expect(view.getAllByLabelText("Add Elsa - Snow Queen to deck")).toHaveLength(2),
    )
    fireEvent.press(view.getAllByLabelText("Add Elsa - Snow Queen to deck")[0])
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        printingId: "lorcana-1-enchanted",
      }),
    )
  })
})
