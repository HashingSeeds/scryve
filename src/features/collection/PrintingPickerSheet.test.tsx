import type { ComponentProps } from "react"
import { Dimensions, StyleSheet } from "react-native"
import { fireEvent, render, screen, within } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { ThemeProvider } from "@/theme/context"

import { PrintingPickerSheet } from "./PrintingPickerSheet"

let mockCatalogVersion = "v1"
// why: the real hook starts a catalog download while the sheet is open; the component only reads `version`.
jest.mock("./catalogSync", () => ({
  useCatalogSync: () => ({ supported: true, syncing: false, version: mockCatalogVersion }),
}))

const SET_CODES = [
  { setCode: "DOM", collectorNumber: "1" },
  { setCode: "DMU", collectorNumber: "10" },
  { setCode: "NEO", collectorNumber: "11" },
  { setCode: "MIR", collectorNumber: "21" },
  { setCode: "40K", collectorNumber: "100" },
  { setCode: "CMM", collectorNumber: "410" },
  { setCode: "M21", collectorNumber: "215" },
  { setCode: "ZNR", collectorNumber: "250" },
  { setCode: "IKO", collectorNumber: "260" },
  { setCode: "THB", collectorNumber: "270" },
  { setCode: "ELD", collectorNumber: "280" },
  { setCode: "WAR", collectorNumber: "290" },
]

function printingRow({
  setCode,
  collectorNumber,
}: {
  setCode: string
  collectorNumber: string
}): CatalogPrinting {
  return {
    game: "mtg",
    printingId: `sol-${setCode.toLowerCase()}-1`,
    cardId: "ora-sol",
    name: "Sol Ring",
    nameNormalized: "sol ring",
    setCode,
    setName: `Commander ${setCode}`,
    collectorNumber,
    finishes: ["nonfoil", "foil"],
  }
}

function price(printingId: string, retailCents: number): CatalogPrice {
  return {
    game: "mtg",
    printingId,
    finish: "foil",
    source: "tcgplayer",
    currency: "USD",
    retailCents,
    updatedAt: "2026-12-07T00:00:00Z",
  }
}

type PickerProps = ComponentProps<typeof PrintingPickerSheet>

function renderPicker(overrides: Partial<PickerProps> = {}) {
  const onPick = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <PrintingPickerSheet
        visible
        game="mtg"
        cardName="Sol Ring"
        cardId="ora-sol"
        selectedPrintingId="sol-dom-1"
        choosesCopy={false}
        onPick={onPick}
        onClose={jest.fn()}
        {...overrides}
      />
    </ThemeProvider>,
  )
  return { view, onPick }
}

function rowIds(view: ReturnType<typeof render>) {
  return view
    .queryAllByTestId(/^printing-option-/)
    .map((row) => row.props.testID.replace("printing-option-", ""))
}

describe("PrintingPickerSheet", () => {
  beforeEach(() => {
    catalogDb.clearAll()
    catalogDb.replacePrintings("mtg", SET_CODES.map(printingRow), "v1")
    catalogDb.replacePrices("mtg", [price("sol-dom-1", 300)])
  })

  afterEach(() => {
    catalogDb.clearAll()
  })

  it("pins the current printing first and filters a long list by set or collector number", () => {
    const { view } = renderPicker()
    const ids = rowIds(view)
    expect(ids[0]).toBe("sol-dom-1")
    expect(view.queryByTestId("printing-filter-input")).toBeTruthy()

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "commander dmu")
    expect(rowIds(view)).toEqual(["sol-dmu-1"])

    // why: a collector number typed with its # matches only that exact number, not 10/11/21/100 or set code M21.
    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "#1")
    expect(rowIds(view)).toEqual(["sol-dom-1"])

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "1")
    expect(rowIds(view)).toEqual(["sol-dom-1", "sol-m21-1"])

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "zzz")
    expect(rowIds(view)).toEqual([])
    expect(view.getByText("No matching printings.")).toBeTruthy()
  })

  it("lists a scan's likely printings first in the scan's order and can still filter to the rest", () => {
    const { view } = renderPicker({ likelyPrintingIds: ["sol-war-1", "sol-dom-1", "sol-missing"] })
    expect(rowIds(view).slice(0, 2)).toEqual(["sol-war-1", "sol-dom-1"])

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "commander neo")
    expect(rowIds(view)).toEqual(["sol-neo-1"])
  })

  it("lists likely printings before the rest in copy mode even when one lacks the current finish", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        ...SET_CODES.map(printingRow),
        { ...printingRow(SET_CODES[11]), printingId: "sol-foil-only", finishes: ["foil"] },
      ],
      "v1",
    )
    const { view } = renderPicker({
      choosesCopy: true,
      likelyPrintingIds: ["sol-foil-only", "sol-dom-1"],
    })
    expect(rowIds(view).slice(0, 2).sort()).toEqual(["sol-dom-1", "sol-foil-only"])
  })

  it("resets the filter between opens and keeps the pinned row first", () => {
    const { view } = renderPicker()
    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "dmu")
    expect(view.getByTestId("printing-filter-input").props.value).toBe("dmu")

    view.rerender(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible={false}
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-dom-1"
          choosesCopy={false}
          onPick={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    view.rerender(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-dom-1"
          choosesCopy={false}
          onPick={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("printing-filter-input").props.value).toBe("")
    expect(rowIds(view)[0]).toBe("sol-dom-1")
  })

  it("keeps finish, condition, and price on the picked row", () => {
    const { onPick } = renderPicker({ choosesCopy: true })
    fireEvent.press(screen.getByText("Foil"))
    fireEvent.press(screen.getByTestId("printing-option-sol-dom-1"))
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-dom-1" }),
        finish: "foil",
        condition: "NM",
        retailCents: 300,
      }),
    )
  })

  it("saves finish and condition changes directly from Save without re-tapping the selected row", () => {
    const { onPick } = renderPicker({ choosesCopy: true })
    fireEvent.press(screen.getByText("Foil"))
    fireEvent.press(screen.getByTestId("printing-condition-trigger"))
    expect(screen.getByTestId("printing-condition-menu")).toBeTruthy()
    expect(screen.getByText("Lightly Played")).toBeTruthy()
    fireEvent.press(screen.getByTestId("printing-condition-option-LP"))
    expect(screen.queryByTestId("printing-condition-menu")).toBeNull()
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-dom-1" }),
        finish: "foil",
        condition: "LP",
      }),
    )
  })

  it("lists all Pokémon printings by name and matches unpadded #collector filters", () => {
    const sets = [
      ["aor", "52/98"],
      ["asr", "060/189"],
      ["bkt", "68/162"],
      ["bus", "91/147"],
      ["cec", "80/236"],
      ["cre", "59/198"],
      ["df", "60/101"],
      ["em", "61/106"],
      ["lot", "139/214"],
      ["paf", "160/91"],
      ["sit", "067/195"],
    ] as const
    catalogDb.replacePrintings(
      "pokemon",
      sets.map(([setCode, collectorNumber]) => ({
        game: "pokemon",
        printingId: `ralts-${setCode}`,
        cardId: `ralts-${setCode}`,
        name: "Ralts",
        nameNormalized: "ralts",
        setCode,
        setName: setCode.toUpperCase(),
        collectorNumber,
        rarity: "common",
        finishes: ["nonfoil", "reverse_holo"],
      })),
      "v1",
    )

    const view = render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="pokemon"
          cardName="Ralts"
          cardId="ralts-aor"
          selectedPrintingId="ralts-aor"
          choosesCopy
          onPick={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(rowIds(view)).toHaveLength(11)
    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "sit")
    expect(rowIds(view)).toEqual(["ralts-sit"])

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "#60")
    expect(rowIds(view)).toEqual(["ralts-asr", "ralts-df"])

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "#60/189")
    expect(rowIds(view)).toEqual(["ralts-asr"])
  })

  it("shows foil-treatment pills only when present, pins same-number siblings, and switches to Cosmos Holo", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "base3-5",
          cardId: "base3-5",
          name: "Gengar",
          nameNormalized: "gengar",
          setCode: "fo",
          setName: "Fossil",
          collectorNumber: "5/62",
          finishes: ["foil"],
        },
        {
          game: "pokemon",
          printingId: "me03-050",
          cardId: "me03-050",
          name: "Gengar",
          nameNormalized: "gengar",
          setCode: "por",
          setName: "Perfect Order",
          collectorNumber: "050/88",
          finishes: ["foil", "reverse_holo"],
        },
        {
          game: "pokemon",
          printingId: "tcg:709697",
          cardId: "tcg:709697",
          name: "Gengar",
          nameNormalized: "gengar",
          setCode: "ble",
          setName: "Blister Exclusives",
          collectorNumber: "050/088",
          finishes: ["foil"],
          variant: "Cosmos Holo",
        },
        {
          game: "pokemon",
          printingId: "tcg:685555",
          cardId: "tcg:685555",
          name: "Gengar",
          nameNormalized: "gengar",
          setCode: "mcap",
          setName: "Miscellaneous Cards & Products",
          collectorNumber: "050/088",
          finishes: ["foil"],
          variant: "Cosmos Holo · Gamestop Exclusive",
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("pokemon", [
      {
        game: "pokemon",
        printingId: "me03-050",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 45,
        updatedAt: "2026-12-14T00:00:00Z",
      },
      {
        game: "pokemon",
        printingId: "tcg:709697",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 740,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])

    const onPick = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="pokemon"
          cardName="Gengar"
          cardId="me03-050"
          selectedPrintingId="me03-050"
          initialFinish="foil"
          choosesCopy
          onPick={onPick}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(rowIds(view)).toEqual(["me03-050", "tcg:685555", "base3-5", "tcg:709697"])
    expect(view.getByTestId("printing-section-foil")).toBeTruthy()
    expect(view.getByTestId("printing-section-variant:cosmos holo")).toBeTruthy()
    expect(screen.queryByText("Nonfoil")).toBeNull()
    expect(screen.getAllByText("Cosmos Holo").length).toBeGreaterThan(0)

    fireEvent.press(screen.getAllByText("Cosmos Holo")[0])
    expect(rowIds(view)[0]).toBe("tcg:709697")
    fireEvent.press(screen.getByTestId("printing-option-tcg:709697"))
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "tcg:709697", variant: "Cosmos Holo" }),
        finish: "foil",
        retailCents: 740,
      }),
    )
  })

  it("opens a nonfoil copy of a printing also sold in a foil treatment on Nonfoil, and its foil copy on the treatment", () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "orchard-tmc",
          cardId: "ora-orchard",
          name: "Exotic Orchard",
          nameNormalized: "exotic orchard",
          setCode: "tmc",
          setName: "Commander",
          collectorNumber: "66",
          finishes: ["nonfoil", "foil"],
          variant: "Surge Foil",
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      { ...price("orchard-tmc", 410), finish: "nonfoil" },
      price("orchard-tmc", 900),
    ])
    const pick = (initialFinish: "nonfoil" | "foil") => {
      const onPick = jest.fn()
      const view = render(
        <ThemeProvider initialContext="dark">
          <PrintingPickerSheet
            visible
            game="mtg"
            cardName="Exotic Orchard"
            cardId="ora-orchard"
            selectedPrintingId="orchard-tmc"
            initialFinish={initialFinish}
            choosesCopy
            onPick={onPick}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent.press(view.getByTestId("printing-option-orchard-tmc"))
      fireEvent.press(view.getByTestId("printing-picker-confirm"))
      view.unmount()
      return onPick.mock.calls[0]?.[0]
    }

    expect(pick("nonfoil")).toEqual(
      expect.objectContaining({ finish: "nonfoil", retailCents: 410 }),
    )
    expect(pick("foil")).toEqual(expect.objectContaining({ finish: "foil", retailCents: 900 }))
  })

  it("groups other-finish printings below the selected finish and lets foil-only printings be picked in one tap", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "llanowar-dom",
          cardId: "ora-llanowar",
          name: "Llanowar Elves",
          nameNormalized: "llanowar elves",
          setCode: "dom",
          setName: "Dominaria",
          collectorNumber: "168",
          finishes: ["nonfoil", "foil"],
        },
        {
          game: "mtg",
          printingId: "llanowar-pdmu",
          cardId: "ora-llanowar",
          name: "Llanowar Elves",
          nameNormalized: "llanowar elves",
          setCode: "pdmu",
          setName: "Dominaria United Promos",
          collectorNumber: "1★",
          finishes: ["foil"],
        },
        {
          game: "mtg",
          printingId: "llanowar-surge",
          cardId: "ora-llanowar",
          name: "Llanowar Elves",
          nameNormalized: "llanowar elves",
          setCode: "ltr",
          setName: "Middle-earth Promo",
          collectorNumber: "774",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "llanowar-dom",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 36,
        updatedAt: "2026-12-14T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "llanowar-pdmu",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 240,
        updatedAt: "2026-12-14T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "llanowar-surge",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 3320,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])

    const onPick = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Llanowar Elves"
          cardId="ora-llanowar"
          selectedPrintingId="llanowar-dom"
          initialFinish="nonfoil"
          choosesCopy
          onPick={onPick}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("printing-section-nonfoil")).toBeTruthy()
    expect(view.getByTestId("printing-section-foil")).toBeTruthy()
    expect(view.getByTestId("printing-section-variant:surge foil")).toBeTruthy()
    expect(rowIds(view)).toEqual(["llanowar-dom", "llanowar-pdmu", "llanowar-surge"])
    expect(view.getByText("$2.40")).toBeTruthy()
    expect(view.getByText("$33.20")).toBeTruthy()

    fireEvent.press(view.getByTestId("printing-option-llanowar-pdmu"))
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId("printing-picker-confirm"))
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "llanowar-pdmu" }),
        finish: "foil",
        retailCents: 240,
      }),
    )
  })

  it("shows a larger selected-card preview header that expands on tap", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-dom-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "DOM",
          setName: "Commander DOM",
          collectorNumber: "1",
          imageUrl: "https://cards.example.test/sol-dom-full.jpg",
          smallImageUrl: "https://cards.example.test/sol-dom-small.jpg",
          finishes: ["nonfoil", "foil"],
        },
      ],
      "v2",
    )
    const { view } = renderPicker({ choosesCopy: true, initialFinish: "foil" })

    const preview = view.getByTestId("printing-picker-preview")
    expect(preview).toBeTruthy()
    expect(view.getAllByText("$3.00").length).toBeGreaterThanOrEqual(2)

    fireEvent.press(preview)
    expect(view.getByTestId("printing-picker-zoom")).toBeTruthy()
    fireEvent.press(view.getByText("Done"))
    expect(view.queryByTestId("printing-picker-zoom")).toBeNull()
  })

  it("sizes two-column grid tiles with explicit widths that fit side by side and fills full sheets", () => {
    const { view } = renderPicker({ choosesCopy: true })
    const listStyle = StyleSheet.flatten(view.getByTestId("printing-list").props.style)
    expect(listStyle.flex).toBe(1)
    expect(listStyle.flexGrow).toBeUndefined()

    const first = StyleSheet.flatten(view.getByTestId("printing-option-sol-dom-1").props.style)
    const second = StyleSheet.flatten(view.getByTestId("printing-option-sol-dmu-1").props.style)
    const windowWidth = Dimensions.get("window").width

    expect(typeof first.width).toBe("number")
    expect(first.width).toBe(second.width)
    expect((first.width as number) * 2).toBeLessThan(windowWidth)
  })

  it("shows no finish overlay on Nonfoil tiles and updates the image finish emblem when switching finishes", () => {
    const { view } = renderPicker({ choosesCopy: true, initialFinish: "nonfoil" })
    expect(
      view.queryAllByTestId(/^card-finish-mark-/, { includeHiddenElements: true }),
    ).toHaveLength(0)

    fireEvent.press(screen.getByText("Foil"))
    expect(
      view.getAllByTestId("card-finish-mark-foil", { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0)
  })

  it("resolves the saved finish against the selected printing when filtered out before tapping Foil", () => {
    catalogDb.replacePrintings(
      "mtg",
      SET_CODES.map((entry, index) => ({
        ...printingRow(entry),
        finishes: index < 2 ? ["nonfoil"] : ["nonfoil", "foil"],
      })),
      "v1",
    )
    const { onPick } = renderPicker({
      choosesCopy: true,
      selectedPrintingId: "sol-dom-1",
      initialFinish: "nonfoil",
    })

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "DMU")
    fireEvent.press(screen.getByRole("button", { name: "Foil" }))
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-dom-1" }),
        finish: "nonfoil",
      }),
    )
  })

  it("prefers the current draft printing's sibling when switching finishes after choosing a reprint", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-tmc-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "sol-tmc-surge",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "95",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
        {
          game: "mtg",
          printingId: "sol-ltr-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "LTR",
          setName: "Commander LTR",
          collectorNumber: "246",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "sol-ltr-surge",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "LTR",
          setName: "Commander LTR",
          collectorNumber: "774",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
      ],
      "v1",
    )

    const { view, onPick } = renderPicker({
      choosesCopy: true,
      selectedPrintingId: "sol-tmc-1",
      initialFinish: "nonfoil",
    })

    fireEvent.press(view.getByTestId("printing-option-sol-ltr-1"))
    fireEvent.press(screen.getByRole("button", { name: "Surge Foil" }))
    fireEvent.press(view.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-ltr-surge" }),
        finish: "foil",
      }),
    )
  })

  it("preserves draft printing, finish, and condition across background catalog price refreshes", () => {
    mockCatalogVersion = "v1"
    const onPick = jest.fn()
    const onClose = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-dom-1"
          initialFinish="nonfoil"
          initialCondition="NM"
          choosesCopy
          onPick={onPick}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("printing-option-sol-dmu-1"))
    fireEvent.press(screen.getByText("Foil"))
    fireEvent.press(view.getByTestId("printing-condition-trigger"))
    fireEvent.press(view.getByTestId("printing-condition-option-LP"))

    mockCatalogVersion = "v2"
    view.rerender(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-dom-1"
          initialFinish="nonfoil"
          initialCondition="NM"
          choosesCopy
          onPick={onPick}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("printing-picker-confirm"))
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-dmu-1" }),
        finish: "foil",
        condition: "LP",
      }),
    )
    mockCatalogVersion = "v1"
  })

  it("uses the preview printing's resolved variant in zoom when a filtered-out nonfoil copy is active under a foil treatment chip", () => {
    catalogDb.replacePrintings(
      "mtg",
      SET_CODES.map((entry, index) => ({
        ...printingRow(entry),
        imageUrl: `https://example.com/${entry.setCode.toLowerCase()}.jpg`,
        finishes: index < 2 ? ["nonfoil"] : ["foil"],
        variant: index === 2 ? "Surge Foil" : undefined,
      })),
      "v1",
    )
    const { view } = renderPicker({
      choosesCopy: true,
      selectedPrintingId: "sol-dom-1",
      initialFinish: "nonfoil",
    })

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "DMU")
    fireEvent.press(screen.getByRole("button", { name: "Surge Foil" }))
    fireEvent.press(screen.getByTestId("printing-picker-preview"))

    const zoom = view.getByTestId("printing-picker-zoom")
    expect(
      within(zoom).queryAllByTestId(/^card-finish-mark-/, { includeHiddenElements: true }),
    ).toHaveLength(0)
  })

  it("resolves the draft anchor from the full catalog when filtering hides it before switching finishes", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        ...SET_CODES.map((entry) => printingRow(entry)),
        {
          game: "mtg",
          printingId: "sol-tmc-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "sol-tmc-surge",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "95",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
        {
          game: "mtg",
          printingId: "sol-ltr-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "LTR",
          setName: "Commander LTR",
          collectorNumber: "246",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "sol-ltr-surge",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "LTR",
          setName: "Commander LTR",
          collectorNumber: "774",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
      ],
      "v1",
    )

    const { view, onPick } = renderPicker({
      choosesCopy: true,
      selectedPrintingId: "sol-tmc-1",
      initialFinish: "nonfoil",
    })

    fireEvent.press(view.getByTestId("printing-option-sol-ltr-1"))
    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "Surge")
    fireEvent.press(screen.getByRole("button", { name: "Surge Foil" }))
    fireEvent.press(view.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "sol-ltr-surge" }),
        finish: "foil",
      }),
    )
  })

  it("derives the initial named treatment chip when the catalog arrives after the sheet opens", () => {
    catalogDb.clearAll()
    mockCatalogVersion = "v1"
    const onPick = jest.fn()
    const onClose = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-tmc-surge"
          initialFinish="foil"
          initialCondition="NM"
          choosesCopy
          onPick={onPick}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-tmc-1",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "1",
          finishes: ["nonfoil", "foil"],
        },
        {
          game: "mtg",
          printingId: "sol-tmc-surge",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "TMC",
          setName: "Commander TMC",
          collectorNumber: "95",
          finishes: ["foil"],
          variant: "Surge Foil",
        },
      ],
      "v2",
    )
    mockCatalogVersion = "v2"
    view.rerender(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="mtg"
          cardName="Sol Ring"
          cardId="ora-sol"
          selectedPrintingId="sol-tmc-surge"
          initialFinish="foil"
          initialCondition="NM"
          choosesCopy
          onPick={onPick}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    expect(
      screen.getByRole("button", { name: "Surge Foil" }).props.accessibilityState,
    ).toMatchObject({ selected: true })
    mockCatalogVersion = "v1"
  })

  it("resolves a regular Pokémon printing consistently whether hidden or visible under Master Ball Pattern", () => {
    const sets = ["SV1", "SV2", "SV3", "SV4", "SV5", "SV6", "SV7", "SV8", "SV9", "SV10", "SV11"]
    catalogDb.replacePrintings(
      "pokemon",
      [
        ...sets.map((code, index) => ({
          game: "pokemon",
          printingId: `pika-${code.toLowerCase()}`,
          cardId: `pika-${code.toLowerCase()}`,
          name: "Pikachu",
          nameNormalized: "pikachu",
          setCode: code,
          setName: `Scarlet ${code}`,
          collectorNumber: `${index + 1}/100`,
          finishes: ["nonfoil", "reverse_holo"],
        })),
        {
          game: "pokemon",
          printingId: "pika-sv11-mb",
          cardId: "pika-sv11-mb",
          name: "Pikachu",
          nameNormalized: "pikachu",
          setCode: "SV11",
          setName: "Scarlet SV11",
          collectorNumber: "11/100",
          finishes: ["reverse_holo"],
          variant: "Master Ball Pattern",
        },
      ],
      "v1",
    )

    const onPick = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <PrintingPickerSheet
          visible
          game="pokemon"
          cardName="Pikachu"
          cardId="pika-sv1"
          selectedPrintingId="pika-sv1"
          initialFinish="nonfoil"
          initialCondition="NM"
          choosesCopy
          onPick={onPick}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "SV2")
    fireEvent.press(screen.getByRole("button", { name: "Master Ball Pattern" }))
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "pika-sv1" }),
        finish: "nonfoil",
      }),
    )

    fireEvent.changeText(screen.getByTestId("printing-filter-input"), "")
    fireEvent.press(screen.getByTestId("printing-picker-confirm"))

    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "pika-sv1" }),
        finish: "nonfoil",
      }),
    )
  })

  it("loads catalog price rows once per catalog version instead of re-querying on filter or finish changes", () => {
    const spy = jest.spyOn(catalogDb, "getPricesBatch")
    try {
      renderPicker({ choosesCopy: true, selectedPrintingId: "sol-dom-1" })
      expect(spy).toHaveBeenCalledTimes(1)

      fireEvent.changeText(screen.getByTestId("printing-filter-input"), "D")
      fireEvent.changeText(screen.getByTestId("printing-filter-input"), "DM")
      fireEvent.changeText(screen.getByTestId("printing-filter-input"), "DMU")
      fireEvent.press(screen.getByRole("button", { name: "Foil" }))
      fireEvent.press(screen.getByTestId("printing-condition-trigger"))
      fireEvent.press(screen.getByTestId("printing-condition-option-LP"))

      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it("updates list extraData and visible tile prices when changing condition", () => {
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "sol-dom-1",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 1000,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])

    const { view } = renderPicker({ choosesCopy: true, selectedPrintingId: "sol-dom-1" })
    const initialExtraData = view.getByTestId("printing-list").props.extraData
    expect(within(view.getByTestId("printing-option-sol-dom-1")).getByText("$10.00")).toBeTruthy()

    fireEvent.press(view.getByTestId("printing-condition-trigger"))
    fireEvent.press(view.getByTestId("printing-condition-option-LP"))

    expect(view.getByTestId("printing-list").props.extraData).not.toBe(initialExtraData)
    expect(within(view.getByTestId("printing-option-sol-dom-1")).getByText("$8.50")).toBeTruthy()
  })
})
