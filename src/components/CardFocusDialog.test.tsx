import { useState } from "react"
import { AccessibilityInfo, Platform, View } from "react-native"
import { ScrollView } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { parseMagicCards, type MagicCards } from "@/features/decks/localMagicSearch"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"

import { CardFocusDialog } from "./CardFocusDialog"
import { rulingIdentity } from "../../convex/lib/cardRulings"

let mockMagicCards: MagicCards | undefined
jest.mock("@/features/decks/useMagicCards", () => ({
  useMagicCards: () => mockMagicCards,
  loadedMagicCards: () => mockMagicCards,
}))

jest.mock("@/storage/catalogDb", () => ({
  catalogDb: {
    getMeta: jest.fn(() => undefined),
    setMeta: jest.fn(),
    getPrinting: jest.fn(() => undefined),
    findPrintingsByCardId: jest.fn(() => []),
    findPrintingsByName: jest.fn(() => []),
    getLocalCard: jest.fn(() => undefined),
    findLocalCardByName: jest.fn(() => undefined),
    hasCardRulings: jest.fn(() => false),
    getCardRulings: jest.fn(() => undefined),
    getPricesForPrinting: jest.fn(() => []),
    getPricesBatch: jest.fn((_game: string, ids: readonly string[]) => {
      const map = new Map()
      for (const id of ids) {
        map.set(id, [
          {
            game: "mtg",
            printingId: id,
            finish: "nonfoil",
            source: "tcgplayer",
            currency: "USD",
            retailCents: 40,
            updatedAt: "2026-11-24T00:00:00Z",
          },
        ])
      }
      return map
    }),
  },
}))
const mockUseCatalogSync = jest.fn((_game: string, _enabled?: boolean) => ({
  supported: true,
  syncing: false,
  printingsSyncing: false,
  version: 0,
}))
jest.mock("@/features/collection/catalogSync", () => ({
  ...jest.requireActual("@/features/collection/catalogSync"),
  useCatalogSync: (game: string, enabled?: boolean) => mockUseCatalogSync(game, enabled),
}))

const mockAction = jest.fn()
jest.mock("convex/react", () => ({ useConvex: () => ({ action: mockAction }) }))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
jest.mock("@/features/rules/rulesSource", () => ({
  loadStoredRules: () => ({
    url: "rules.txt",
    rules: {
      chapters: [
        {
          id: "7",
          title: "Additional Rules",
          sections: [
            {
              id: "702",
              title: "Keyword Abilities",
              rules: [
                { id: "702.9", text: "Flying", examples: [] },
                { id: "702.9a", text: "Flying is an evasion ability.", examples: [] },
              ],
            },
          ],
        },
      ],
      glossary: [{ term: "Flying", text: "Restricts blocking. See rule 702.9." }],
      notice: [],
    },
  }),
}))

const card = {
  name: "Llanowar Elves",
  imageUrl: "https://cards.scryfall.io/normal/elves.jpg",
  quantity: 2,
  boardLabel: "Main",
}

const details = {
  manaCost: "{G}",
  typeLine: "Creature — Elf Druid",
  oracleText: "{T}: Add {G}.",
  setName: "Dominaria",
  collectorNumber: "168",
  rarity: "common",
}

function renderDialog(props: Partial<Parameters<typeof CardFocusDialog>[0]> = {}) {
  const handlers = { onIncrement: jest.fn(), onDecrement: jest.fn(), onClose: jest.fn() }
  const view = render(
    <ThemeProvider initialContext="light">
      <CardFocusDialog
        visible
        onDismissed={jest.fn()}
        card={card}
        details={details}
        {...handlers}
        {...props}
      />
    </ThemeProvider>,
  )
  return { ...view, ...handlers }
}

function BuyingDialog({ onBuy }: { onBuy: (printing: unknown) => void }) {
  const [copies, setCopies] = useState(0)
  return (
    <CardFocusDialog
      visible
      onClose={jest.fn()}
      onDismissed={jest.fn()}
      card={{ ...card, game: "mtg" }}
      details={details}
      onBuy={(printing) => {
        onBuy(printing)
        setCopies((count) => count + 1)
      }}
      toBuyCount={() => copies}
    />
  )
}

describe("CardFocusDialog", () => {
  const printings = [
    {
      game: "mtg",
      printingId: "print-a",
      cardId: "card-a",
      name: "Llanowar Elves",
      nameNormalized: "llanowar elves",
      setCode: "DAR",
      setName: "Dominaria",
      collectorNumber: "168",
      finishes: ["nonfoil"],
      imageUrl: "https://cards.scryfall.io/normal/dar.jpg",
    },
    {
      game: "mtg",
      printingId: "print-b",
      cardId: "card-a",
      name: "Llanowar Elves",
      nameNormalized: "llanowar elves",
      setCode: "M19",
      collectorNumber: "173",
      finishes: ["nonfoil"],
      imageUrl: "https://cards.scryfall.io/normal/m19.jpg",
    },
  ]

  it("shows no printing bar when pricing is hidden", () => {
    jest.mocked(catalogDb.findPrintingsByCardId).mockReturnValue([] as never)
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "card-a" },
    })
    expect(view.queryByTestId("card-focus-printing-bar")).toBeNull()
  })

  it("cycles printings and shows each printing's price in the catalog", () => {
    jest.mocked(catalogDb.findPrintingsByCardId).mockReturnValue(printings as never)
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "card-a" },
      pricing: "dim",
    })
    const bar = view.getByTestId("card-focus-printing-bar")
    expect(bar).toBeTruthy()
    expect(view.getByText("DAR · #168 · NM · $0.40")).toBeTruthy()
    fireEvent.press(view.getByTestId("card-focus-printing-next"))
    expect(view.getByText("M19 · #173 · NM · $0.40")).toBeTruthy()
    fireEvent.press(view.getByTestId("card-focus-printing-prev"))
    expect(view.getByText("DAR · #168 · NM · $0.40")).toBeTruthy()
  })

  it("opens on the printing the tapped result showed, resolving a printingId through getPrinting", () => {
    jest
      .mocked(catalogDb.getPrinting)
      .mockImplementation(
        (_game, id) => printings.find((printing) => printing.printingId === id) as never,
      )
    jest
      .mocked(catalogDb.findPrintingsByCardId)
      .mockImplementation((_game, id) => (id === "card-a" ? printings : []) as never)
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "print-b" },
      pricing: "dim",
    })
    expect(catalogDb.getPrinting).toHaveBeenCalledWith("mtg", "print-b")
    expect(catalogDb.findPrintingsByCardId).toHaveBeenCalledWith("mtg", "card-a")
    expect(view.getByText("M19 · #173 · NM · $0.40")).toBeTruthy()
  })

  it("lists every printing in the modal with batched prices and switches on pick", () => {
    jest.mocked(catalogDb.getPrinting).mockReturnValue(undefined)
    jest.mocked(catalogDb.findPrintingsByCardId).mockReturnValue(printings as never)
    jest.mocked(catalogDb.getPricesBatch).mockClear()
    jest.mocked(catalogDb.getPricesForPrinting).mockClear()
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "card-a" },
      pricing: "dim",
    })
    fireEvent.press(view.getByTestId("card-focus-printing-bar"))
    expect(view.getByText("Printings")).toBeTruthy()
    expect(catalogDb.getPricesBatch).toHaveBeenCalledTimes(1)
    expect(catalogDb.getPricesForPrinting).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId("printing-option-print-b"))
    expect(view.queryByText("Printings")).toBeNull()
    expect(view.getByText("M19 · #173 · NM · $0.40")).toBeTruthy()
  })

  it("hides bare # when collectorNumber is empty, dims disabled arrows for a single printing, and uses unified retail fallback", () => {
    const singlePrinting = [
      {
        game: "mtg",
        printingId: "print-only",
        cardId: "card-only",
        name: "Foil Promo",
        nameNormalized: "foil promo",
        setCode: "PRM",
        setName: "Promos",
        collectorNumber: "",
        finishes: ["foil"],
      },
    ]
    jest.mocked(catalogDb.getPrinting).mockReturnValue(undefined)
    jest.mocked(catalogDb.findPrintingsByCardId).mockReturnValue(singlePrinting as never)
    jest.mocked(catalogDb.getPricesBatch).mockReturnValueOnce(
      new Map([
        [
          "print-only",
          [
            {
              game: "mtg",
              printingId: "print-only",
              finish: "nonfoil",
              source: "tcgplayer",
              currency: "USD",
              retailCents: 0,
              updatedAt: "2026-11-24T00:00:00Z",
            },
            {
              game: "mtg",
              printingId: "print-only",
              finish: "foil",
              source: "tcgplayer",
              currency: "USD",
              retailCents: 650,
              updatedAt: "2026-11-24T00:00:00Z",
            },
          ],
        ],
      ]),
    )
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "card-only", name: "Foil Promo" },
      pricing: "dim",
    })
    expect(view.getByText("PRM · NM · $6.50")).toBeTruthy()
    expect(view.queryByText(/#/)).toBeNull()
    expect(view.getByTestId("card-focus-printing-prev")).toBeDisabled()
    expect(view.getByTestId("card-focus-printing-next")).toBeDisabled()
    expect(view.getByTestId("card-focus-printing-prev")).toHaveStyle({ opacity: 0.4 })
    expect(view.getByTestId("card-focus-printing-next")).toHaveStyle({ opacity: 0.4 })

    fireEvent.press(view.getByTestId("card-focus-printing-bar"))
    expect(view.getByText("PRM")).toBeTruthy()
    expect(view.queryByText(/PRM · #/)).toBeNull()
  })

  it("keeps Rulings closed when you collapse them before they load", async () => {
    let resolve: (rulings: unknown) => void = () => {}
    mockAction.mockReturnValue(new Promise((done) => (resolve = done)))
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "11111111-2222-3333-4444-555555555555" },
    })
    fireEvent.press(view.getByTestId("card-rulings"))
    fireEvent.press(view.getByTestId("card-rulings"))
    await act(async () => resolve([{ publishedAt: "2020-01-01", comment: "Late ruling." }]))
    expect(view.queryByText("Late ruling.")).toBeNull()
  })

  it("loads a Magic card's official rulings when you open them", async () => {
    mockAction.mockResolvedValue([{ publishedAt: "2009-10-01", comment: "Protection applies." }])
    const view = renderDialog({
      card: { ...card, game: "mtg", cardId: "4bd3014b-94bb-4a9f-92cf-239a2dcc7e97" },
    })
    expect(view.queryByText("Protection applies.")).toBeNull()
    fireEvent.press(view.getByTestId("card-rulings"))
    expect(await view.findByText("Protection applies.")).toBeTruthy()
    expect(mockAction).toHaveBeenCalledWith(expect.anything(), {
      scryfallId: "4bd3014b-94bb-4a9f-92cf-239a2dcc7e97",
      deviceId: expect.any(String),
    })
  })

  it("reads offline Magic rulings from catalogDb without calling Convex", () => {
    mockAction.mockClear()
    jest.mocked(catalogDb.hasCardRulings).mockReturnValueOnce(true)
    jest
      .mocked(catalogDb.getCardRulings)
      .mockReturnValueOnce([{ publishedAt: "2024-02-02", comment: "Instant offline ruling." }])
    const view = renderDialog({
      card: {
        ...card,
        game: "mtg",
        cardId: "5bd3014b-94bb-4a9f-92cf-239a2dcc7e97",
        oracleId: "oracle-offline-test",
      },
    })
    fireEvent.press(view.getByTestId("card-rulings"))
    expect(view.getByText("Instant offline ruling.")).toBeTruthy()
    expect(mockAction).not.toHaveBeenCalled()
  })

  it("opens, highlights, and scrolls to a targeted ruling when focusRulingKey is passed", () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {})
    const first = { publishedAt: "2020-01-01", comment: "First ruling." }
    const target = { publishedAt: "2024-02-02", comment: "Targeted loyalty ruling." }
    jest.mocked(catalogDb.hasCardRulings).mockReturnValue(true)
    jest.mocked(catalogDb.getCardRulings).mockReturnValue([first, target])

    const view = renderDialog({
      card: {
        ...card,
        game: "mtg",
        cardId: "5bd3014b-94bb-4a9f-92cf-239a2dcc7e97",
        oracleId: "oracle-scroll-test",
      },
      initialRulingsOpen: true,
      focusRulingKey: rulingIdentity(target),
    })

    expect(view.getByText("Targeted loyalty ruling.")).toBeTruthy()
    fireEvent(view.getByTestId("card-focus-details"), "layout", {
      nativeEvent: { layout: { y: 400 } },
    })
    fireEvent(view.getByTestId("card-rulings-section"), "layout", {
      nativeEvent: { layout: { y: 120 } },
    })
    fireEvent(view.getByTestId("card-ruling-target"), "layout", {
      nativeEvent: { layout: { y: 60 } },
    })

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: expect.any(Number) }))
    const targetScroll = scrollTo.mock.calls[0]?.[0]
    expect(typeof targetScroll === "object" ? targetScroll.y : undefined).toBeGreaterThan(500)
    scrollTo.mockRestore()
    jest.mocked(catalogDb.hasCardRulings).mockReturnValue(false)
    jest.mocked(catalogDb.getCardRulings).mockReturnValue(undefined)
  })

  it("shows offline Q&A rulings for non-Magic games without calling Convex", () => {
    mockAction.mockClear()
    jest.mocked(catalogDb.hasCardRulings).mockReturnValue(true)
    jest.mocked(catalogDb.getCardRulings).mockReturnValue([
      {
        question: "Can this character bypass a Blocker?",
        comment: "Yes, during this battle.",
        source: "OP01 Q&A",
      },
    ])

    const view = renderDialog({
      card: {
        ...card,
        game: "onepiece",
        cardId: "OP01-024",
        name: "Monkey.D.Luffy",
      },
      initialRulingsOpen: true,
    })

    expect(view.getByText("Can this character bypass a Blocker?")).toBeTruthy()
    expect(view.getByText("Yes, during this battle.")).toBeTruthy()
    expect(view.getByText("OP01 Q&A")).toBeTruthy()
    expect(mockAction).not.toHaveBeenCalled()
    jest.mocked(catalogDb.hasCardRulings).mockReturnValue(false)
    jest.mocked(catalogDb.getCardRulings).mockReturnValue(undefined)
  })

  it("defines a Magic keyword when you tap it, with its rules collapsed", () => {
    jest.mocked(captureAnalytics).mockClear()
    const view = renderDialog({
      card: { ...card, game: "mtg" },
      details: { ...details, oracleText: "Flying, vigilance", keywords: "Flying\nVigilance" },
    })
    expect(view.queryByTestId("card-focus-keyword")).toBeNull()
    fireEvent.press(view.getByText("Flying"))
    expect(view.getByText("Restricts blocking.")).toBeTruthy()
    expect(view.queryByText("Flying is an evasion ability.")).toBeNull()
    fireEvent.press(view.getByText("Show rules"))
    expect(view.getByText("Flying is an evasion ability.")).toBeTruthy()
    fireEvent.press(view.getAllByText("Flying")[0])
    expect(view.queryByTestId("card-focus-keyword")).toBeNull()
    expect(jest.mocked(captureAnalytics).mock.calls).toEqual([
      ["keyword_viewed", { system: "mtg", rule: expect.stringMatching(/^702\./) }],
    ])
  })

  it("opens the keyword rule in Rules when tapped from the keyword popover", () => {
    const onOpenRule = jest.fn()
    const view = renderDialog({
      card: { ...card, game: "mtg" },
      details: { ...details, oracleText: "Flying", keywords: "Flying" },
      onOpenRule,
    })
    fireEvent.press(view.getByText("Flying"))
    fireEvent.press(view.getByTestId("card-focus-keyword-open-rules"))
    expect(onOpenRule).toHaveBeenCalledWith("702.9")
  })

  it("falls back to inline or cached card reminder text when a Magic keyword is not yet in the rules", () => {
    const inlineView = renderDialog({
      card: { ...card, game: "mtg", name: "The Borg Queen" },
      details: {
        ...details,
        oracleText:
          "Assimilate that card. (To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.)",
        keywords: "Assimilate",
      },
      onOpenRule: jest.fn(),
    })
    fireEvent.press(inlineView.getByText("Assimilate"))
    expect(inlineView.getByText("Reminder text")).toBeTruthy()
    expect(
      inlineView.getByText(
        "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
      ),
    ).toBeTruthy()
    expect(inlineView.queryByTestId("card-focus-keyword-open-rules")).toBeNull()
    inlineView.unmount()

    jest.mocked(catalogDb.getMeta).mockImplementation((key) =>
      key === "localCards:mtg:keywordReminders"
        ? JSON.stringify({
            Assimilate: {
              text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
              cardName: "The Borg Queen",
            },
          })
        : undefined,
    )
    const borderlessView = renderDialog({
      card: { ...card, game: "mtg", name: "Borg Drone" },
      details: {
        ...details,
        oracleText: "When Borg Drone enters, assimilate target creature card.",
        keywords: "Assimilate",
      },
      onOpenRule: jest.fn(),
    })
    fireEvent.press(borderlessView.getByText("assimilate"))
    expect(borderlessView.getByText("Reminder text")).toBeTruthy()
    expect(borderlessView.getByText("From The Borg Queen")).toBeTruthy()
    expect(borderlessView.queryByTestId("card-focus-keyword-open-rules")).toBeNull()
    jest.mocked(catalogDb.getMeta).mockReturnValue(undefined)
  })

  it("closes a tapped keyword's definition when you tap outside it", () => {
    jest
      .spyOn(View.prototype, "measureInWindow")
      .mockImplementation((callback) => callback(0, 0, 0, 0))
    const view = renderDialog({
      card: { ...card, game: "mtg" },
      details: { ...details, oracleText: "Flying", keywords: "Flying" },
    })
    fireEvent.press(view.getByText("Flying"), { nativeEvent: { pageX: 40, pageY: 300 } })
    expect(view.getByTestId("card-focus-keyword")).toBeTruthy()
    fireEvent.press(view.getByTestId("card-focus-keyword-dismiss", { includeHiddenElements: true }))
    expect(view.queryByTestId("card-focus-keyword")).toBeNull()
  })

  it("shows the focused card image with rules, printing, and deck context", () => {
    const view = renderDialog()
    expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
    expect(view.getByTestId("card-focus-image")).toBeTruthy()
    expect(view.getByText("Llanowar Elves")).toBeTruthy()
    expect(view.getByText("{G}")).toBeTruthy()
    expect(view.getByText("Creature — Elf Druid")).toBeTruthy()
    expect(view.getByText("{T}: Add {G}.")).toBeTruthy()
    expect(view.getByTestId("card-focus-image").props.accessibilityLabel).toBe(
      "Llanowar Elves. Creature — Elf Druid. {T}: Add {G}.",
    )
    expect(view.getByText("Dominaria · #168 · Common")).toBeTruthy()
    expect(view.getByText("2× in Main")).toBeTruthy()
    expect(view.getByTestId("card-focus-image").props.contentFit).toBe("contain")
    expect(view.getByTestId("card-focus-quantity")).toBeTruthy()
  })

  it("explains the full color identity of a double-faced commander", () => {
    const view = renderDialog({
      card: { ...card, name: "Ajani, Nacatl Pariah // Ajani, Nacatl Avenger" },
      details: { ...details, colorIdentity: "RW" },
    })
    expect(view.getByText("Color identity: White, Red · Both faces")).toBeTruthy()
  })

  it("switches the image and rules while preserving identity and commander assignment", () => {
    const onSetCommander = jest.fn()
    const view = renderDialog({
      card: { ...card, name: "Ajani, Nacatl Pariah // Ajani, Nacatl Avenger" },
      details: {
        ...details,
        commanderEligibility: "eligible",
        commanderLegality: "legal",
        colorIdentity: "RW",
        faceDetails: JSON.stringify([
          {
            name: "Ajani, Nacatl Pariah",
            imageUrl: "https://cards.scryfall.io/front.jpg",
            manaCost: "{1}{W}",
            typeLine: "Legendary Creature",
            oracleText: "Front rules",
          },
          {
            name: "Ajani, Nacatl Avenger",
            imageUrl: "https://cards.scryfall.io/back.jpg",
            typeLine: "Legendary Planeswalker",
            oracleText: "Back rules",
          },
        ]),
      },
      onSetCommander,
    })
    expect(view.getByText("Front rules")).toBeTruthy()
    expect(view.queryByText("Back rules")).toBeNull()
    fireEvent.press(view.getByTestId("card-face-1"))
    expect(view.getByText("Ajani, Nacatl Avenger")).toBeTruthy()
    expect(view.getByText("Back rules")).toBeTruthy()
    expect(view.queryByText("Front rules")).toBeNull()
    expect(view.queryByText("{1}{W}")).toBeNull()
    expect(view.getByTestId("card-focus-image").props.source).toEqual([
      { uri: "https://cards.scryfall.io/back.jpg" },
    ])
    expect(view.getByText("Color identity: White, Red · Both faces")).toBeTruthy()
    fireEvent.press(view.getByTestId("set-commander"))
    expect(onSetCommander).toHaveBeenCalledWith(undefined)
    fireEvent.press(view.getByTestId("card-face-0"))
    expect(view.getByText("Front rules")).toBeTruthy()
    expect(view.getByTestId("card-focus-image").props.source).toEqual([
      { uri: "https://cards.scryfall.io/front.jpg" },
    ])
  })

  it("reports quantity changes to the screen", () => {
    const view = renderDialog()
    fireEvent.press(view.getByTestId("card-focus-increment"))
    fireEvent.press(view.getByTestId("card-focus-decrement"))
    fireEvent.press(view.getByTestId("card-focus-close"))
    expect(view.onIncrement).toHaveBeenCalledTimes(1)
    expect(view.onDecrement).toHaveBeenCalledTimes(1)
    expect(view.onClose).toHaveBeenCalledTimes(1)
  })

  it("shows a card's To buy copies on the button, and a repeat tap adds to them", () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear()
    const onBuy = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <BuyingDialog onBuy={onBuy} />
      </ThemeProvider>,
    )
    expect(view.queryByText("1×")).toBeNull()
    expect(view.getByLabelText("To buy").props.accessibilityValue.text).toBeUndefined()

    fireEvent.press(view.getByTestId("card-focus-buy"))
    expect(view.getByText("1×")).toBeTruthy()
    expect(view.getByLabelText("To buy").props.accessibilityValue).toEqual({
      text: "1 in To buy",
    })
    expect(announce).toHaveBeenLastCalledWith("1 in To buy")

    fireEvent.press(view.getByTestId("card-focus-buy"))
    expect(view.getByText("2×")).toBeTruthy()
    expect(view.getByLabelText("To buy").props.accessibilityValue).toEqual({
      text: "2 in To buy",
    })
    expect(announce).toHaveBeenLastCalledWith("2 in To buy")
    expect(onBuy).toHaveBeenCalledTimes(2)
    announce.mockRestore()
  })

  it("names the To buy button with its count on web, which drops accessibilityValue", () => {
    const os = Platform.OS
    Platform.OS = "web"
    try {
      const view = render(
        <ThemeProvider initialContext="light">
          <BuyingDialog onBuy={jest.fn()} />
        </ThemeProvider>,
      )
      expect(view.getByTestId("card-focus-buy").props.accessibilityLabel).toBe("To buy")
      fireEvent.press(view.getByTestId("card-focus-buy"))
      expect(view.getByTestId("card-focus-buy").props.accessibilityLabel).toBe("1 in To buy")
    } finally {
      Platform.OS = os
    }
  })

  it("keeps the card usable while details are loading or failed", () => {
    const loading = renderDialog({ details: undefined })
    expect(loading.getByText("Loading details…")).toBeTruthy()
    loading.unmount()
    const failed = renderDialog({ details: undefined, detailsError: "Could not load card details" })
    expect(failed.queryByText("Loading details…")).toBeNull()
    expect(failed.getByText("Could not load card details")).toBeTruthy()
    fireEvent.press(failed.getByTestId("card-focus-increment"))
    expect(failed.onIncrement).toHaveBeenCalledTimes(1)
  })

  it("retries failed details with the shared countdown UI", () => {
    jest.useFakeTimers()
    try {
      const onRetryDetails = jest.fn()
      const view = renderDialog({
        details: undefined,
        detailsError: "Scryfall requests are paused. Try again shortly.",
        detailsRetryAfterMs: 3000,
        onRetryDetails,
      })
      expect(view.getByText("Retrying in 3s")).toBeTruthy()
      expect(view.getByTestId("retry-card-details")).toBeDisabled()
      view.unmount()
      const manual = renderDialog({
        details: undefined,
        detailsError: "Could not load card details",
        onRetryDetails,
      })
      fireEvent.press(manual.getByTestId("retry-card-details"))
      expect(onRetryDetails).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })
  it("falls back to a no-image placeholder when the printing has no image", () => {
    const view = renderDialog({ card: { ...card, imageUrl: undefined } })
    expect(view.queryByTestId("card-focus-image")).toBeNull()
    expect(view.getByText("No image found")).toBeTruthy()
  })

  it("requires a chosen color before designating a color-choice commander", () => {
    const onSetCommander = jest.fn()
    const view = renderDialog({
      details: {
        ...details,
        commanderEligibility: "color-choice",
        commanderLegality: "legal",
        colorIdentity: "",
      },
      onSetCommander,
    })
    expect(view.getByTestId("set-commander")).toBeDisabled()
    fireEvent.press(view.getByTestId("commander-color"))
    fireEvent.press(view.getByTestId("commander-color-option-U"))
    fireEvent.press(view.getByTestId("set-commander"))
    expect(onSetCommander).toHaveBeenCalledWith("U")
  })

  it("tells the owner other players see a blocked commander name as Commander", () => {
    const commander = { ...details, commanderEligibility: "eligible", commanderLegality: "legal" }
    const blocked = renderDialog({
      card: { ...card, name: "Hitler" },
      details: commander,
      onSetCommander: jest.fn(),
    })
    expect(blocked.getByTestId("commander-name-warning")).toHaveTextContent(
      'Other players will see "Commander" instead.',
    )
    blocked.unmount()
    const ineligible = renderDialog({
      card: { ...card, name: "Hitler" },
      details: { ...commander, commanderEligibility: "ineligible" },
      onSetCommander: jest.fn(),
    })
    expect(ineligible.queryByTestId("commander-name-warning")).toBeNull()
    ineligible.unmount()
    const fine = renderDialog({ details: commander, onSetCommander: jest.fn() })
    expect(fine.queryByTestId("commander-name-warning")).toBeNull()
  })

  it("allows an uncommon non-legendary creature and blocks illegal cards in Pauper Commander", () => {
    const onSetCommander = jest.fn()
    const drake = renderDialog({
      card: { ...card, name: "Crackling Drake" },
      format: "paupercommander",
      details: {
        ...details,
        typeLine: "Creature — Drake",
        rarity: "uncommon",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "UR",
      },
      onSetCommander,
    })
    expect(drake.getByTestId("set-commander")).toBeEnabled()
    fireEvent.press(drake.getByTestId("set-commander"))
    expect(onSetCommander).toHaveBeenCalledWith(undefined)
    drake.unmount()

    const rare = renderDialog({
      card: { ...card, name: "Talrand, Sky Summoner" },
      format: "paupercommander",
      details: {
        ...details,
        typeLine: "Legendary Creature — Merfolk Wizard",
        rarity: "rare",
        commanderEligibility: "eligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
      },
      onSetCommander: jest.fn(),
    })
    expect(rare.getByTestId("set-commander")).toBeDisabled()
    expect(rare.getByText("This card cannot be a commander on its own.")).toBeTruthy()
    rare.unmount()

    const banned = renderDialog({
      card: { ...card, name: "Banned Drake" },
      format: "paupercommander",
      details: {
        ...details,
        typeLine: "Creature — Drake",
        rarity: "uncommon",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "banned",
      },
      onSetCommander: jest.fn(),
    })
    expect(banned.getByTestId("set-commander")).toBeDisabled()
    expect(banned.getByText("This card is not legal in Pauper Commander.")).toBeTruthy()
  })

  it("only enables Set as commander for a Background when allowBackground is true", () => {
    const backgroundDetails = {
      ...details,
      typeLine: "Legendary Enchantment — Background",
      rarity: "uncommon",
      commanderEligibility: "ineligible",
      commanderLegality: "legal",
      pauperCommanderLegality: "not_legal",
    }
    const blocked = renderDialog({
      card: { ...card, game: "mtg", name: "Cloakwood Hermit" },
      format: "commander",
      details: backgroundDetails,
      onSetCommander: jest.fn(),
    })
    expect(blocked.getByTestId("set-commander")).toBeDisabled()
    blocked.unmount()

    const allowed = renderDialog({
      card: { ...card, game: "mtg", name: "Cloakwood Hermit" },
      format: "commander",
      allowBackground: true,
      details: backgroundDetails,
      onSetCommander: jest.fn(),
    })
    expect(allowed.getByTestId("set-commander")).toBeEnabled()
    allowed.unmount()

    const commonPdhBg = renderDialog({
      card: { ...card, game: "mtg", name: "Candlekeep Sage" },
      format: "paupercommander",
      allowBackground: true,
      details: { ...backgroundDetails, rarity: "common", pauperCommanderLegality: "legal" },
      onSetCommander: jest.fn(),
    })
    expect(commonPdhBg.getByTestId("set-commander")).toBeDisabled()
    commonPdhBg.unmount()
  })

  it("enables Set as commander in Pauper Commander for a common reprint when an uncommon printing exists", () => {
    jest.mocked(catalogDb.findPrintingsByName).mockReturnValue([
      {
        game: "mtg",
        printingId: "dom-tatyova",
        cardId: "tatyova-oracle",
        name: "Tatyova, Benthic Druid",
        nameNormalized: "tatyova, benthic druid",
        setCode: "dom",
        collectorNumber: "206",
        rarity: "uncommon",
        finishes: ["nonfoil"],
      },
    ])
    try {
      const view = renderDialog({
        card: { ...card, game: "mtg", name: "Tatyova, Benthic Druid" },
        format: "paupercommander",
        details: {
          ...details,
          typeLine: "Legendary Creature — Merfolk Druid",
          rarity: "common",
          commanderEligibility: "eligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "legal",
        },
        onSetCommander: jest.fn(),
      })
      expect(view.getByTestId("set-commander")).toBeEnabled()
    } finally {
      jest.mocked(catalogDb.findPrintingsByName).mockReturnValue([])
    }
  })

  it("syncs printing-wide catalog evidence in Pauper Commander so a common Abundant Maw can be promoted even when Oracle bulk lists common", () => {
    mockUseCatalogSync.mockClear()
    jest.mocked(catalogDb.findPrintingsByCardId).mockReturnValue([])
    jest.mocked(catalogDb.findPrintingsByName).mockReturnValue([
      {
        game: "mtg",
        printingId: "maw-m3c-common",
        cardId: "maw-oracle",
        name: "Abundant Maw",
        nameNormalized: "abundant maw",
        setCode: "m3c",
        collectorNumber: "152",
        rarity: "common",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "maw-emn-uncommon",
        cardId: "maw-oracle",
        name: "Abundant Maw",
        nameNormalized: "abundant maw",
        setCode: "emn",
        collectorNumber: "1",
        rarity: "uncommon",
        finishes: ["nonfoil"],
      },
    ])
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          {
            name: "Abundant Maw",
            scryfallId: "maw-m3c-common",
            oracleId: "maw-oracle",
            rarity: "common",
            typeLine: "Creature — Eldrazi Leech",
            commanderEligibility: "ineligible",
          },
        ],
      }),
    )
    try {
      const view = renderDialog({
        card: { ...card, game: "mtg", cardId: "maw-m3c-common", name: "Abundant Maw" },
        format: "paupercommander",
        pricing: "hidden",
        details: {
          ...details,
          typeLine: "Creature — Eldrazi Leech",
          rarity: "common",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "legal",
        },
        onSetCommander: jest.fn(),
      })
      expect(mockUseCatalogSync).toHaveBeenCalledWith("mtg", true)
      expect(view.getByTestId("set-commander")).toBeEnabled()
    } finally {
      mockMagicCards = undefined
      jest.mocked(catalogDb.findPrintingsByName).mockReturnValue([])
    }
  })
})
