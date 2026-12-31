import { Profiler } from "react"
import { Dimensions, StyleSheet, type StyleProp, type ViewStyle } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CardFocusDialog } from "@/components/CardFocusDialog"
import { DeckListSkeleton } from "@/components/DeckLoadingState"
import { Text } from "@/components/Text"
import * as cardPricing from "@/features/collection/cardPricing"
import { PrintingList } from "@/features/collection/PrintingList"
import { CARD_META_STRIP_HEIGHT, CardMetaStrip } from "@/features/decks/CardMetaStrip"
import { DeckCardList } from "@/features/decks/DeckCardList"
import { DeckCardRow } from "@/features/decks/DeckCardRow"
import type { DeckCard } from "@/features/decks/deckCards"
import { ModesDialog } from "@/features/modes/ModesDialog"
import type { BoardModes } from "@/features/modes/useBoardModes"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"

const mockImageLookup = jest.fn().mockResolvedValue([])

jest.mock("convex/react", () => ({
  useConvex: () => ({
    action: mockImageLookup,
    query: jest.fn().mockResolvedValue(null),
  }),
  useAction: () => jest.fn().mockResolvedValue([]),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

jest.mock("@/features/collection/catalogSync", () => ({
  useCatalogSync: () => ({ version: 1, syncing: false }),
}))

jest.mock("@/features/collection/StoreCheckoutSheet", () => ({
  StoreCheckoutSheet: () => null,
}))

jest.mock("@/features/decks/DeckAnalysisPanel", () => ({
  DeckAnalysisSheet: () => null,
}))

jest.mock("@/features/decks/DeckIssues", () => ({
  DeckIssuesSheet: () => null,
  deckIssueLine: () => undefined,
  useDeckIssues: () => [],
}))

const SAMPLE_CARD: DeckCard = {
  name: "Sol Ring",
  quantity: 1,
  scryfallId: "sol-ring-1",
  smallImageUrl: "https://cards.example/sol-ring.jpg",
}

describe("CardMetaStrip and DeckCardRow layout stability", () => {
  it("reserves the exact strip height before async price and ownership arrive", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardMetaStrip reserveSpace />
      </ThemeProvider>,
    )

    const placeholder = view.getByTestId("card-meta-strip-placeholder", {
      includeHiddenElements: true,
    })
    const placeholderStyle = StyleSheet.flatten(placeholder.props.style)
    expect(placeholderStyle.minHeight).toBe(CARD_META_STRIP_HEIGHT)
    expect(placeholder.props.accessible).toBe(false)

    view.rerender(
      <ThemeProvider initialContext="dark">
        <CardMetaStrip price={{ cents: 250 }} owned={1} needed={1} reserveSpace />
      </ThemeProvider>,
    )

    expect(
      view.queryByTestId("card-meta-strip-placeholder", { includeHiddenElements: true }),
    ).toBeNull()
    expect(view.getByText("$2.50")).toBeTruthy()
  })

  it("omits placeholder when reserveSpace is false", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardMetaStrip />
      </ThemeProvider>,
    )
    expect(
      view.queryByTestId("card-meta-strip-placeholder", { includeHiddenElements: true }),
    ).toBeNull()
  })

  it("keeps DeckCardRow minHeight locked across empty, price-loaded, and subtitle-loaded states", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckCardRow
          card={SAMPLE_CARD}
          game="mtg"
          format="commander"
          editing={false}
          reserveMetaSpace
          onFocus={jest.fn()}
        />
      </ThemeProvider>,
    )

    const rowBefore = view.toJSON() as { props?: { style?: StyleProp<ViewStyle> } }
    expect(StyleSheet.flatten(rowBefore.props?.style)?.minHeight).toBe(84)
    expect(
      view.getByTestId("card-meta-strip-placeholder", { includeHiddenElements: true }),
    ).toBeTruthy()

    view.rerender(
      <ThemeProvider initialContext="dark">
        <DeckCardRow
          card={SAMPLE_CARD}
          game="mtg"
          format="commander"
          editing={false}
          subtitle="Artifact"
          price={{ cents: 250 }}
          owned={1}
          needed={1}
          reserveMetaSpace
          onFocus={jest.fn()}
        />
      </ThemeProvider>,
    )

    const rowAfter = view.toJSON() as { props?: { style?: StyleProp<ViewStyle> } }
    expect(StyleSheet.flatten(rowAfter.props?.style)?.minHeight).toBe(84)
    expect(
      view.queryByTestId("card-meta-strip-placeholder", { includeHiddenElements: true }),
    ).toBeNull()
    expect(view.getByText("Artifact")).toBeTruthy()
    expect(view.getByText("$2.50")).toBeTruthy()
  })

  it("matches DeckListSkeleton row height and thumbnail size to DeckCardRow", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckListSkeleton sections={[{ id: "main", label: "Mainboard" }]} />
      </ThemeProvider>,
    )

    const tree = view.toJSON() as {
      children?: Array<{
        props?: { style?: StyleProp<ViewStyle> }
        children?: Array<{ props?: { style?: StyleProp<ViewStyle> } }>
      }>
    }
    const sectionChildren = tree.children ?? []
    const skeletonRow = sectionChildren[1]
    expect(StyleSheet.flatten(skeletonRow.props?.style)?.minHeight).toBe(84)
    const skeletonThumb = skeletonRow.children?.[0]
    const thumbStyle = StyleSheet.flatten(skeletonThumb?.props?.style)
    expect(thumbStyle?.width).toBe(40)
    expect(thumbStyle?.height).toBe(56)
  })
})

describe("DeckCardList ownership header stability", () => {
  it("renders Buy action and ownership bar stably once catalog and ownership settle", () => {
    const hasPrintingsSpy = jest.spyOn(catalogDb, "hasPrintings").mockReturnValue(true)
    const hasPricesSpy = jest.spyOn(catalogDb, "hasPrices").mockReturnValue(true)

    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <DeckCardList
            header={null}
            actions={{
              lead: { label: "Play", testID: "start-game", onPress: jest.fn() },
              hand: false,
            }}
            game="mtg"
            format="commander"
            cards={[SAMPLE_CARD]}
            analysis={undefined}
            canAdd={false}
            onFocus={jest.fn()}
          />
        </ThemeProvider>,
      )

      expect(view.getByTestId("start-game")).toBeTruthy()
      expect(view.getByTestId("deck-buy-missing")).toBeTruthy()
      expect(view.getByTestId("deck-ownership-bar")).toBeTruthy()
      expect(view.queryByTestId("deck-ownership-bar-placeholder")).toBeNull()
    } finally {
      hasPrintingsSpy.mockRestore()
      hasPricesSpy.mockRestore()
    }
  })
})

describe("DeckCardList search", () => {
  it("keeps the same field and everything above it while searching", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckCardList
          header={<Text testID="deck-header" text="Dad's Deck" />}
          actions={{ lead: { label: "Play", testID: "start-game", onPress: jest.fn() } }}
          game="mtg"
          format="commander"
          cards={[SAMPLE_CARD]}
          analysis={undefined}
          canAdd={false}
          onFocus={jest.fn()}
        />
      </ThemeProvider>,
    )
    const input = view.getByTestId("deck-search-input")

    fireEvent(input, "focus")
    fireEvent.changeText(input, "sol")

    expect(view.getByTestId("deck-search-input")).toBe(input)
    expect(view.getByTestId("deck-header")).toBeTruthy()
    expect(view.getByTestId("start-game")).toBeTruthy()
  })
})

describe("ModesDialog PlaneImage layout reservation", () => {
  it("reserves landscape aspect ratio before onLayout fires", () => {
    const modes: BoardModes = {
      dialog: "planar",
      dialogSeat: undefined,
      openDialog: jest.fn(),
      log: [],
      planar: {
        card: {
          id: "plane-1",
          name: "Llanowar",
          scryfallId: "00000000-0000-0000-0000-000000000001",
        },
        remaining: 10,
        dieFor: () => ({ rolled: undefined, cost: 0, roll: jest.fn() }),
        walk: jest.fn(),
        reset: jest.fn(),
      },
      scheme: undefined,
    } as unknown as BoardModes

    const view = render(
      <ThemeProvider initialContext="dark">
        <ModesDialog modes={modes} />
      </ThemeProvider>,
    )

    const planeFrame = view.getByTestId("plane-image")
    const frameStyle = StyleSheet.flatten(planeFrame.props.style)
    expect(frameStyle.width).toBe("100%")
    expect(frameStyle.aspectRatio).toBeCloseTo(680 / 488, 3)
  })
})

describe("PrintingList grid onLayout stability", () => {
  it("skips redundant re-render when initial layout matches window width", () => {
    let commits = 0
    const windowWidth = Dimensions.get("window").width
    const view = render(
      <ThemeProvider initialContext="dark">
        <Profiler id="printing-grid" onRender={() => (commits += 1)}>
          <PrintingList
            game="mtg"
            layout="grid"
            printings={[
              {
                game: "mtg",
                printingId: "p-1",
                cardId: "c-1",
                name: "Sol Ring",
                nameNormalized: "sol ring",
                setCode: "cmm",
                collectorNumber: "1",
                finishes: ["nonfoil"],
              },
              {
                game: "mtg",
                printingId: "p-2",
                cardId: "c-1",
                name: "Sol Ring",
                nameNormalized: "sol ring",
                setCode: "fdn",
                collectorNumber: "2",
                finishes: ["nonfoil"],
              },
            ]}
            price={() => ({ cents: 150 })}
            onPick={jest.fn()}
          />
        </Profiler>
      </ThemeProvider>,
    )

    const initialCommits = commits
    fireEvent(view.getByTestId("printing-list"), "layout", {
      nativeEvent: { layout: { width: windowWidth, height: 600 } },
    })
    expect(commits).toBe(initialCommits)
  })
})

describe("CardFocusDialog async details layout stability", () => {
  const card = {
    game: "mtg",
    cardId: "00000000-0000-0000-0000-000000000001",
    name: "Dragon Tempest",
    imageUrl: "https://cards.example/dragon-tempest.jpg",
    quantity: 1,
    boardLabel: "Catalog",
  }

  it("never shows the first printing's art under another printing", () => {
    const printing = (id: string, images: object) => ({
      printingId: id,
      cardId: id,
      name: card.name,
      setCode: id,
      setName: id,
      collectorNumber: "1",
      ...images,
    })
    mockImageLookup.mockClear()
    const list = jest
      .spyOn(cardPricing, "listCardPrintings")
      .mockReturnValue([
        printing(card.cardId, { imageUrl: card.imageUrl }),
        printing("small-only", { smallImageUrl: "https://cards.example/other-small.jpg" }),
        printing("no-art", {}),
      ] as ReturnType<typeof cardPricing.listCardPrintings>)
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog
          card={{ ...card, smallImageUrl: "https://cards.example/first-small.jpg" }}
          pricing="prominent"
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("card-focus-image").props.placeholder).toMatchObject([
      { uri: "https://cards.example/first-small.jpg" },
    ])
    fireEvent.press(view.getByTestId("card-focus-printing-next"))
    expect(view.getByTestId("card-focus-image").props.source).toMatchObject([
      { uri: "https://cards.example/other-small.jpg" },
    ])
    fireEvent.press(view.getByTestId("card-focus-printing-next"))
    expect(view.queryByTestId("card-focus-image")).toBeNull()
    expect(mockImageLookup).not.toHaveBeenCalled()
    list.mockRestore()
  })

  it("defers CardRulings until async card details settle so oracle text does not shift rulings down", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog
          card={card}
          details={undefined}
          onRetryDetails={jest.fn()}
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.queryByTestId("card-rulings-section")).toBeNull()

    view.rerender(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog
          card={card}
          details={{
            typeLine: "Enchantment",
            oracleText: "Whenever a creature with flying enters, it gains haste.",
          }}
          onRetryDetails={jest.fn()}
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("card-rulings-section")).toBeTruthy()
  })

  it("keeps CardRulings mounted immediately when initialRulingsOpen or detailsError is set", () => {
    const withRulingsOpen = render(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog
          card={card}
          details={undefined}
          onRetryDetails={jest.fn()}
          initialRulingsOpen
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(withRulingsOpen.getByTestId("card-rulings-section")).toBeTruthy()

    const withError = render(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog
          card={card}
          details={undefined}
          detailsError="Offline"
          onRetryDetails={jest.fn()}
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(withError.getByTestId("card-rulings-section")).toBeTruthy()
  })

  it("reveals CardRulings after a bounded timeout if async card details stall", () => {
    jest.useFakeTimers()
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardFocusDialog
            card={card}
            details={undefined}
            onRetryDetails={jest.fn()}
            visible
            onClose={jest.fn()}
            onDismissed={jest.fn()}
          />
        </ThemeProvider>,
      )

      expect(view.queryByTestId("card-rulings-section")).toBeNull()

      act(() => {
        jest.advanceTimersByTime(2500)
      })

      expect(view.getByTestId("card-rulings-section")).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  it("bounds the printing bar to the sheet width on a narrow phone", () => {
    const original = Dimensions.get("window")
    const list = jest.spyOn(cardPricing, "listCardPrintings").mockReturnValue([
      {
        printingId: "a",
        cardId: "a",
        name: card.name,
        setCode: "trk",
        setName: "Star Trek",
        collectorNumber: "38",
        finishes: ["nonfoil"],
      },
      {
        printingId: "b",
        cardId: "b",
        name: card.name,
        setCode: "trk",
        setName: "Star Trek",
        collectorNumber: "39",
        finishes: ["nonfoil"],
      },
    ] as ReturnType<typeof cardPricing.listCardPrintings>)
    try {
      act(() => Dimensions.set({ window: { ...original, width: 375, height: 812 } }))
      const view = render(
        <ThemeProvider initialContext="dark">
          <CardFocusDialog
            card={{ ...card, cardId: "a", printingId: "a" }}
            pricing="prominent"
            visible
            onClose={jest.fn()}
            onDismissed={jest.fn()}
          />
        </ThemeProvider>,
      )
      const bar = view.getByTestId("card-focus-printing-bar")
      let row = bar.parent
      while (row) {
        const style = StyleSheet.flatten(row.props.style)
        if (style?.flexDirection === "row" && style.gap === 8) break
        row = row.parent
      }
      expect(StyleSheet.flatten(row?.props.style)).toMatchObject({
        width: 375 - 48,
        alignSelf: "center",
      })
    } finally {
      act(() => Dimensions.set({ window: original }))
      list.mockRestore()
    }
  })

  it("omits loading details copy when no details loader is supplied", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardFocusDialog card={card} visible onClose={jest.fn()} onDismissed={jest.fn()} />
      </ThemeProvider>,
    )

    expect(view.queryByText(/loading details/i)).toBeNull()
    expect(view.getByTestId("card-rulings-section")).toBeTruthy()
  })
})
