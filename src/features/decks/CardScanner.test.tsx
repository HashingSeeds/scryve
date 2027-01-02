import type { ComponentProps } from "react"
import { Modal, Vibration } from "react-native"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import * as analytics from "@/utils/analytics"

import { cardNameIndex } from "./cardNameMatch"
import { CardScanner } from "./CardScanner"
import { FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS } from "./faceSignature"
import { useMagicCardsFailed } from "./useMagicCards"
import type { CardPhotoText, CardTextCamera } from "../../../modules/card-text-reader"

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("expo-camera", () => ({ useCameraPermissions: () => [{ granted: true }, jest.fn()] }))
let mockCamera: ComponentProps<typeof CardTextCamera>
jest.mock("../../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../../modules/card-text-reader"),
  CardTextCamera: (props: ComponentProps<typeof CardTextCamera>) => {
    const { View } = jest.requireActual<typeof import("react-native")>("react-native")
    mockCamera = props
    return <View testID="camera" />
  },
}))

const line = (text: string, y: number) => ({
  text,
  x: 80,
  y,
  width: 200,
  height: 20,
  angle: 0,
  confidence: 1,
})
const solRing: CardPhotoText = {
  width: 400,
  height: 800,
  lines: [line("Sol Ring", 180), line("C 0259", 600), line("FDN • EN", 625)],
  bottomLines: [line("C 0259", 600), line("FDN • EN", 625)],
}

function layOut(view: ReturnType<typeof render>) {
  const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } }
  fireEvent(view.getByTestId("camera"), "layout", layout)
  fireEvent(view.getByTestId("card-scan-frame-slot"), "layout", layout)
}

async function scanFrames(
  namesOnly: boolean,
  frames: CardPhotoText[],
  props?: Partial<ComponentProps<typeof CardScanner>>,
) {
  const addCards = jest.fn<
    ReturnType<ComponentProps<typeof CardScanner>["addCards"]>,
    Parameters<ComponentProps<typeof CardScanner>["addCards"]>
  >(async (names) => names.map(() => ({ imageUrl: "https://cards.example/default.jpg" })))
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="mtg"
        nameIndex={cardNameIndex(["Sol Ring", "Lightning Bolt"])}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={addCards}
        removeCard={jest.fn()}
        onUpdatePrinting={namesOnly ? undefined : jest.fn()}
        namesOnly={namesOnly}
        instantLocalLookup
        onClose={jest.fn()}
        {...props}
      />
    </ThemeProvider>,
  )
  layOut(view)
  for (const frame of frames)
    await act(async () => {
      mockCamera.onText({ nativeEvent: frame })
      await jest.advanceTimersByTimeAsync(200)
    })
  return { view, addCards }
}

const scanSolRing = (namesOnly: boolean) =>
  scanFrames(namesOnly, [solRing, solRing, solRing, solRing])

beforeEach(() => {
  jest.useFakeTimers()
  catalogDb.replacePrintings(
    "mtg",
    ["fdn", "c21"].map((setCode) => ({
      game: "mtg",
      printingId: `${setCode}-sol`,
      cardId: "oracle-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode,
      collectorNumber: "259",
      finishes: ["nonfoil", "foil"],
    })),
    "v1",
  )
})

afterEach(() => jest.useRealTimers())

it("opens before reading token names, then waits for them to read a card", async () => {
  const listTokenNames = jest.spyOn(catalogDb, "listTokenNames")
  const { view, addCards } = await scanFrames(false, [])
  expect(view.getByTestId("card-scan-system")).toBeTruthy()
  expect(listTokenNames).not.toHaveBeenCalled()
  for (let frame = 0; frame < 3; frame += 1)
    act(() => {
      mockCamera.onText({ nativeEvent: solRing })
      jest.advanceTimersByTime(200)
    })
  expect(addCards).not.toHaveBeenCalled()
  for (let frame = 0; frame < 4; frame += 1) await sendFrame(solRing)
  expect(listTokenNames).toHaveBeenCalledTimes(1)
  expect(addCards).toHaveBeenCalledTimes(1)
})

it("toggles the torch between off and its dim level", async () => {
  const { view } = await scanFrames(false, [])
  expect(mockCamera.torch).toBe(false)
  expect(mockCamera.torchLevel).toBe(0)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCamera.torch).toBe(true)
  expect(mockCamera.torchLevel).toBe(0.2)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCamera.torch).toBe(false)
  expect(mockCamera.torchLevel).toBe(0)
})

it("checks the printing of an owned card", async () => {
  const { view, addCards } = await scanSolRing(false)
  expect(addCards).toHaveBeenCalledTimes(1)
  expect(addCards.mock.calls[0][1]?.[0]).toMatchObject({ printingId: "fdn-sol", setCode: "fdn" })
  expect(view.getByTestId("card-scan-settings")).toBeTruthy()
  expect(view.getByText("FDN")).toBeTruthy()
})

const named = (name: string, ...bottom: string[]): CardPhotoText => ({
  ...solRing,
  lines: [line(name, 180)],
  bottomLines: bottom.map((text, index) => line(text, 600 + index * 25)),
})
const blank: CardPhotoText = { ...solRing, lines: [], bottomLines: [] }

async function sendFrame(frame: CardPhotoText) {
  await act(async () => {
    mockCamera.onText({ nativeEvent: frame })
    await jest.advanceTimersByTimeAsync(200)
  })
}

it("adds one copy when tapping add another during the cooldown wait", async () => {
  const { view, addCards } = await scanSolRing(false)
  expect(addCards).toHaveBeenCalledTimes(1)
  for (let frame = 0; frame < 14; frame += 1) await sendFrame(blank)
  expect(addCards).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByTestId("card-scan-add-another"))
  for (let frame = 0; frame < 8; frame += 1) await sendFrame(solRing)
  expect(addCards).toHaveBeenCalledTimes(2)
  for (let frame = 0; frame < 12; frame += 1) await sendFrame(solRing)
  expect(addCards).toHaveBeenCalledTimes(2)
})

it("releases the held tap target's cooldown after blank frames", async () => {
  const sols = catalogDb.findPrintingsByName("mtg", "sol ring")
  catalogDb.replacePrintings(
    "mtg",
    [
      ...sols,
      {
        game: "mtg",
        printingId: "m10-bolt",
        cardId: "oracle-bolt",
        name: "Lightning Bolt",
        nameNormalized: "lightning bolt",
        setCode: "m10",
        collectorNumber: "141",
        finishes: ["nonfoil"],
      },
    ],
    "v2",
  )
  const { view, addCards } = await scanFrames(false, [], {
    nameIndex: cardNameIndex(["Sol Ring", "Lightning Bolt"]),
  })
  for (let frame = 0; frame < 4; frame += 1) await sendFrame(solRing)
  expect(addCards).toHaveBeenCalledTimes(1)
  const bolt = named("Lightning Bolt", "C 0141", "M10 • EN")
  for (let frame = 0; frame < 4; frame += 1) await sendFrame(bolt)
  expect(addCards).toHaveBeenCalledTimes(2)
  for (let frame = 0; frame < 2; frame += 1) await sendFrame(solRing)
  for (let frame = 0; frame < 4; frame += 1) await sendFrame(blank)
  fireEvent.press(view.getByTestId("card-scan-add-another"))
  for (let frame = 0; frame < 4; frame += 1) await sendFrame(solRing)
  expect(addCards).toHaveBeenCalledTimes(3)
  for (let frame = 0; frame < 8; frame += 1) await sendFrame(solRing)
  expect(addCards).toHaveBeenCalledTimes(3)
})

it("reads the rules text only while a basic land with no set code is in view", async () => {
  await scanFrames(false, [], { nameIndex: cardNameIndex(["Sol Ring", "Plains"]) })
  const land = named("Plains", "Illus. © Jesper Myrfors")
  const steps: [CardPhotoText[], boolean][] = [
    [[named("Sol Ring")], false],
    [[land, land], true],
    [[blank], true],
    [Array.from({ length: 24 }, () => blank), false],
    [[land], true],
    [[named("Plains", "C 0259", "FDN • EN")], false],
  ]
  for (const [frames, readsLandText] of steps) {
    for (const frame of frames) await sendFrame(frame)
    expect(mockCamera.ocrBands).toHaveLength(readsLandText ? 3 : 2)
    expect(mockCamera.ocrBands?.at(-1)?.bottom).toBe(1)
  }
})

it("slows down on a settled card and looks at everything again for another card or copy", async () => {
  const { view } = await scanFrames(false, [], { nameIndex: cardNameIndex(["Sol Ring", "Plains"]) })
  for (let frame = 0; frame < 5; frame += 1) await sendFrame(named("Sol Ring"))
  expect(mockCamera).toMatchObject({ readsPicture: true, readEveryMs: 0 })
  for (let frame = 0; frame < 12; frame += 1) await sendFrame(named("Sol Ring"))
  expect(mockCamera).toMatchObject({ readsPicture: false, readEveryMs: 600 })
  await sendFrame(named("Plains"))
  expect(mockCamera).toMatchObject({ readsPicture: true, readEveryMs: 0 })
  for (let frame = 0; frame < 16; frame += 1) await sendFrame(named("Plains"))
  expect(mockCamera).toMatchObject({ readsPicture: false, readEveryMs: 600 })
  fireEvent.press(view.getByTestId("card-scan-add-another"))
  expect(mockCamera).toMatchObject({ readsPicture: true, readEveryMs: 0 })
})

it("keeps a rescanned land's set when the next land slides in with other wording", async () => {
  catalogDb.replacePrintings(
    "mtg",
    ["2ed", "3ed"].map((setCode) => ({
      game: "mtg",
      printingId: `${setCode}-plains`,
      cardId: "oracle-plains",
      name: "Plains",
      nameNormalized: "plains",
      setCode,
      collectorNumber: "1",
      finishes: ["nonfoil"],
    })),
    "v3",
  )
  const onUpdatePrinting = jest.fn()
  const tapWords = named("Plains", "Tap to add * to")
  const { view, addCards } = await scanFrames(false, [tapWords, tapWords], {
    nameIndex: cardNameIndex(["Plains"]),
    onUpdatePrinting,
  })
  expect(addCards.mock.calls[0][1]?.[0]).toMatchObject({ setCode: "2ed" })
  for (let frame = 0; frame < 20; frame += 1) await sendFrame(tapWords)
  fireEvent.press(view.getByTestId("card-scan-rescan"))
  for (let frame = 0; frame < 2; frame += 1) await sendFrame(tapWords)
  await sendFrame(named("Plains", "2: Add * to"))
  expect(onUpdatePrinting).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ setCode: "3ed" }),
  )
})

it("takes only the name of a card for a list, with no printing to check", async () => {
  const { view, addCards } = await scanSolRing(true)
  expect(addCards).toHaveBeenCalledTimes(1)
  const [names, overrides] = addCards.mock.calls[0]
  expect(names).toEqual(["Sol Ring"])
  expect(overrides?.[0]?.scanId).toEqual(expect.any(Number))
  expect(overrides?.[0]).not.toHaveProperty("printingId")
  expect(view.queryByTestId("card-scan-settings")).toBeNull()
  expect(view.queryByText("FDN")).toBeNull()
})

it("does not wait for language reads to agree on a card for a list", async () => {
  const frame = (language: string): CardPhotoText => {
    const bottomLines = [line("C 0259", 600), line(`FDN • ${language}`, 625)]
    return { ...solRing, lines: [line("Sol Ring", 180), ...bottomLines], bottomLines }
  }
  const { addCards } = await scanFrames(true, [frame("FR"), frame("DE")])
  expect(addCards).toHaveBeenCalledTimes(1)
})

it("asks to move closer for a small card, not for a small shape beside an outlined one", async () => {
  const smallShape: CardPhotoText = {
    ...blank,
    detection: { rectangles: [{ aspect: 0.72, share: 0.2, rejected: "size" }] },
  }
  const outlined: CardPhotoText = {
    ...smallShape,
    cardCorners: [
      { x: 20, y: 120 },
      { x: 380, y: 120 },
      { x: 380, y: 624 },
      { x: 20, y: 624 },
    ],
  }
  const { view } = await scanFrames(false, Array<CardPhotoText>(6).fill(outlined))
  expect(view.queryByText("Move closer")).toBeNull()
  for (let frame = 0; frame < 6; frame += 1) await sendFrame(smallShape)
  expect(view.getByText("Move closer")).toBeTruthy()
})

it("reports a finish sample when a card added from one outlined frame is corrected", async () => {
  const capture = jest.spyOn(analytics, "captureAnalytics").mockImplementation(() => {})
  const outlined: CardPhotoText = {
    ...solRing,
    signature: "80".repeat(FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS),
    cardCorners: [
      { x: 50, y: 170 },
      { x: 350, y: 170 },
      { x: 350, y: 640 },
      { x: 50, y: 640 },
    ],
  }
  const onScanPrinting = jest.fn()
  const { view } = await scanFrames(false, [outlined], { onScanPrinting })
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByText("Nonfoil"))
  await act(async () => {
    fireEvent.press(within(view.getByTestId("card-scan-finish-sheet")).getByText("Foil"))
  })
  expect(capture).toHaveBeenCalledWith(
    "card_scan_finish_sample",
    expect.objectContaining({
      predicted_finish: "nonfoil",
      final_finish: "foil",
      label_source: "changed",
      sample_frames: 1,
    }),
  )
  capture.mockRestore()
})

it.each([
  ["confirmed", "c21"],
  ["changed to", "fdn"],
])("guesses the next unread card from the set the player %s", async (_, picked) => {
  catalogDb.replacePrintings(
    "mtg",
    [
      ["Sol Ring", "c21"],
      ["Sol Ring", "fdn"],
      ["Lightning Bolt", "2ed"],
      ["Lightning Bolt", "c21"],
      ["Lightning Bolt", "fdn"],
    ].map(([name, setCode]) => ({
      game: "mtg",
      printingId: `${setCode}-${name}`,
      cardId: name,
      name,
      nameNormalized: name.toLowerCase(),
      setCode,
      setName: `Set ${setCode}`,
      collectorNumber: "1",
      finishes: ["nonfoil"],
    })),
    "v2",
  )
  const nameOnly = (name: string): CardPhotoText => ({
    ...solRing,
    lines: [line(name, 180)],
    bottomLines: [],
  })
  const { view, addCards } = await scanFrames(false, [nameOnly("Sol Ring"), nameOnly("Sol Ring")])
  expect(addCards.mock.calls[0][1]?.[0]).toMatchObject({ setCode: "c21" })
  fireEvent.press(view.getByTestId("card-scan-preview"))
  const picker = within(view.getByTestId("printing-picker-sheet"))
  await act(async () => {
    fireEvent.press(picker.getByText(new RegExp(`Set ${picked}`)))
  })
  for (let frame = 0; frame < 2; frame += 1)
    await act(async () => {
      mockCamera.onText({ nativeEvent: nameOnly("Lightning Bolt") })
      await jest.advanceTimersByTimeAsync(200)
    })
  expect(addCards.mock.calls[1][1]?.[0]).toMatchObject({ setCode: picked })
})

async function searchFor(view: Awaited<ReturnType<typeof scanFrames>>["view"], name: string) {
  fireEvent.changeText(view.getByTestId("card-search-input"), name)
  await act(async () => {
    fireEvent.press(within(view.getByTestId("card-search-list")).getByText(name))
  })
}

it("adds a searched card once, even if the camera reads it afterwards", async () => {
  const { view, addCards } = await scanFrames(false, [])
  fireEvent.press(view.getByTestId("card-scan-search"))
  expect(mockCamera.active).toBe(false)
  await searchFor(view, "Sol Ring")
  expect(addCards.mock.calls[0][0]).toEqual(["Sol Ring"])
  expect(view.getByText("Change card")).toBeTruthy()

  fireEvent.press(view.getByTestId("sheet-swipe-down"))
  expect(mockCamera.active).toBe(true)
  for (let frame = 0; frame < 4; frame += 1)
    await act(async () => {
      mockCamera.onText({ nativeEvent: solRing })
      await jest.advanceTimersByTimeAsync(200)
    })
  expect(addCards).toHaveBeenCalledTimes(1)
})

it("replaces a misread card with a searched one", async () => {
  const removeCard = jest.fn()
  const { view, addCards } = await scanFrames(false, [solRing, solRing, solRing, solRing], {
    removeCard,
  })
  fireEvent.press(view.getByTestId("card-scan-preview"))
  fireEvent.press(view.getByText("Change card"))
  await searchFor(view, "Lightning Bolt")
  expect(removeCard).toHaveBeenCalledWith("Sol Ring", expect.any(Number))
  expect(addCards.mock.calls.map(([names]) => names)).toEqual([["Sol Ring"], ["Lightning Bolt"]])
  expect(view.queryByTestId("printing-picker-sheet")).toBeNull()
})

it("adds a searched card that is not in the locked set", async () => {
  const { view, addCards } = await scanFrames(false, [], { initialSetLock: "neo" })
  fireEvent.press(view.getByTestId("card-scan-search"))
  await searchFor(view, "Sol Ring")
  expect(addCards.mock.calls[0][1]?.[0]).toMatchObject({ printingId: expect.any(String) })
})

it("matches a searched card to a pull list only by the printing the player picks", async () => {
  const onMatchScan = jest.fn<
    ReturnType<NonNullable<ComponentProps<typeof CardScanner>["onMatchScan"]>>,
    Parameters<NonNullable<ComponentProps<typeof CardScanner>["onMatchScan"]>>
  >(() => ({ kind: "matched", message: "Pulled" }))
  const { view } = await scanFrames(false, [], { onMatchScan })
  fireEvent.press(view.getByTestId("card-scan-search"))
  await searchFor(view, "Sol Ring")
  expect(onMatchScan).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.press(view.getByTestId("printing-option-fdn-sol"))
  })
  expect(onMatchScan).toHaveBeenCalledTimes(1)
  expect(onMatchScan).toHaveBeenCalledWith(expect.objectContaining({ printingId: "fdn-sol" }))
  expect(view.getByText("Pulled")).toBeTruthy()
})

it("closing the grid pulls the guessed printing in a finish it comes in", async () => {
  catalogDb.replacePrintings(
    "mtg",
    ["fdn", "c21"].map((setCode) => ({
      game: "mtg",
      printingId: `${setCode}-sol`,
      cardId: "oracle-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode,
      collectorNumber: "259",
      finishes: ["nonfoil"],
    })),
    "v3",
  )
  const onMatchScan = jest.fn(() => ({ kind: "matched" as const, message: "Pulled" }))
  const { view } = await scanFrames(false, [], { onMatchScan })
  fireEvent.press(view.getByTestId("card-scan-settings"))
  fireEvent.press(view.getByTestId("card-scan-finish-foil"))
  fireEvent.press(view.getByTestId("sheet-swipe-down"))
  fireEvent.press(view.getByTestId("card-scan-search"))
  await searchFor(view, "Sol Ring")
  expect(onMatchScan).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.press(view.getByTestId("sheet-swipe-down"))
  })
  expect(onMatchScan).toHaveBeenCalledTimes(1)
  expect(onMatchScan).toHaveBeenCalledWith(expect.objectContaining({ finish: "nonfoil" }))
})

it("picks another system from the menu under the title, again after a dismissal", () => {
  const onGameChange = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="mtg"
        openGamePicker
        onGameChange={onGameChange}
        nameIndex={cardNameIndex(["Sol Ring"])}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.queryByRole("button", { name: "Done" })).toBeNull()
  fireEvent.press(view.getByTestId("card-scan-system-backdrop"))
  expect(view.queryByTestId("card-scan-system-sheet")).toBeNull()
  expect(view.getByRole("button", { name: "Done" })).toBeTruthy()
  fireEvent.press(view.getByTestId("card-scan-system"))
  fireEvent.press(within(view.getByTestId("card-scan-system-sheet")).getByText("Pokémon"))
  expect(onGameChange).toHaveBeenCalledWith("pokemon")
})

it("says a scanned card has no price, then shows the price a refresh brings", async () => {
  catalogDb.replacePrices("mtg", [])
  const fetcher = jest
    .spyOn(global, "fetch")
    .mockImplementation(async () => new Response(null, { status: 503 }))
  const { view } = await scanFrames(false, [solRing, solRing, solRing, solRing])
  const press = (target: Parameters<typeof fireEvent.press>[0]) =>
    act(async () => {
      fireEvent.press(target)
      await jest.advanceTimersByTimeAsync(200)
    })
  await press(view.getByLabelText(/^Review/))
  const row = () => within(view.getByTestId(/^card-scan-review-row-/))
  expect(row().getByText("No price")).toBeTruthy()

  await press(row().getByText("Sol Ring"))
  await press(view.getByTestId("no-price-refresh"))
  expect(view.getByText("Couldn't refresh. Try again")).toBeTruthy()

  fetcher.mockImplementation(async () =>
    Response.json({ version: "v2", asOf: Date.now(), prices: { "fdn-sol": [157] } }),
  )
  await press(view.getByTestId("no-price-refresh"))
  expect(view.queryByTestId("no-price-actions")).toBeNull()
  expect(row().getByText("$1.57")).toBeTruthy()
  fetcher.mockRestore()
})

it("names the store when only another store has a price, until the player hides it", async () => {
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "fdn-sol",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 249,
      updatedAt: "2026-12-26T00:00:00Z",
    },
  ])
  const fetcher = jest
    .spyOn(global, "fetch")
    .mockImplementation(async () => new Response(null, { status: 503 }))
  const { view } = await scanFrames(false, [solRing, solRing, solRing, solRing])
  const press = (target: Parameters<typeof fireEvent.press>[0]) =>
    act(async () => {
      fireEvent.press(target)
      await jest.advanceTimersByTimeAsync(200)
    })
  await press(view.getByLabelText(/^Review/))
  const row = () => within(view.getByTestId(/^card-scan-review-row-/))
  expect(row().getByText("$2.49\nCard Kingdom")).toBeTruthy()

  await press(row().getByText("Sol Ring"))
  expect(view.getByTestId("other-store-notice")).toHaveTextContent(
    /Card Kingdom lists it at \$2\.49/,
  )
  await press(view.getByTestId("other-store-toggle"))
  expect(view.queryByTestId("other-store-notice")).toBeNull()
  expect(row().getByText("No price")).toBeTruthy()

  await press(view.getByTestId("other-store-toggle"))
  expect(row().getByText("$2.49\nCard Kingdom")).toBeTruthy()
  fetcher.mockRestore()
})

it("restores a removed card at the price that arrived while it was gone", async () => {
  catalogDb.replacePrices("mtg", [])
  const fetcher = jest
    .spyOn(global, "fetch")
    .mockImplementation(async () => new Response(null, { status: 503 }))
  const { view } = await scanFrames(false, [solRing, solRing, solRing, solRing], {
    restoreCard: () => true,
  })
  const settle = (action: () => void) =>
    act(async () => {
      action()
      await jest.advanceTimersByTimeAsync(200)
    })
  await settle(() => fireEvent.press(view.getByLabelText(/^Review/)))
  await settle(() =>
    fireEvent(
      within(view.getByTestId(/^card-scan-review-row-/)).getByText("Sol Ring"),
      "accessibilityAction",
      {
        nativeEvent: { actionName: "delete" },
      },
    ),
  )
  expect(view.queryByTestId(/^card-scan-review-row-/)).toBeNull()

  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "fdn-sol",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 157,
      updatedAt: "2026-12-26T00:00:00Z",
    },
  ])
  await settle(() => fireEvent.press(view.getByTestId("card-scan-undo")))
  expect(within(view.getByTestId(/^card-scan-review-row-/)).getByText("$1.57")).toBeTruthy()
  fetcher.mockRestore()
})

it("a long press in the log offers the card's actions, and Remove takes it out", async () => {
  const { view } = await scanFrames(false, [solRing, solRing, solRing, solRing])
  const settle = (action: () => void) =>
    act(async () => {
      action()
      await jest.advanceTimersByTimeAsync(200)
    })
  await settle(() => fireEvent.press(view.getByLabelText(/^Review/)))
  await settle(() =>
    fireEvent(
      within(view.getByTestId(/^card-scan-review-row-/)).getByText("Sol Ring"),
      "longPress",
    ),
  )
  const menu = within(view.getByTestId("card-scan-review-menu"))
  expect(menu.getByTestId("card-scan-review-menu-printing")).toBeTruthy()
  expect(menu.getByTestId("card-scan-review-menu-wrong-card")).toBeTruthy()

  await settle(() => fireEvent.press(menu.getByTestId("card-scan-review-menu-remove")))
  expect(view.queryByTestId("card-scan-review-menu")).toBeNull()
  expect(view.queryByTestId(/^card-scan-review-row-/)).toBeNull()
})

it("Android back closes the open menu, then the scanner", async () => {
  const onClose = jest.fn()
  const pick = jest.fn()
  const { view } = await scanFrames(false, [], {
    onClose,
    into: { title: "Scan into Unsorted", options: [{ id: "box", label: "Box", onPress: pick }] },
  })
  const back = () => act(async () => view.UNSAFE_getByType(Modal).props.onRequestClose())
  fireEvent.press(view.getByTestId("card-scan-into-empty"))
  expect(view.queryByRole("button", { name: "Done" })).toBeNull()
  await back()
  expect(view.queryByTestId("card-scan-into-sheet")).toBeNull()
  expect(onClose).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("card-scan-into-empty"))
  fireEvent.press(view.getByText("Box"))
  expect(pick).toHaveBeenCalledTimes(1)
  expect(view.queryByTestId("card-scan-into-sheet")).toBeNull()
  await back()
  expect(onClose).toHaveBeenCalledTimes(1)
})

it("Done in the scan log closes the scanner", async () => {
  const onClose = jest.fn()
  const { view } = await scanFrames(false, [], { onClose })
  fireEvent.press(view.getByTestId("card-scan-review"))
  await act(async () => fireEvent.press(view.getByTestId("card-scan-review-done")))
  expect(onClose).toHaveBeenCalledTimes(1)
})

it("one sheet opens at a time, and settings asked for along with search opens after it", async () => {
  const { view } = await scanFrames(false, [])
  act(() => {
    fireEvent.press(view.getByTestId("card-scan-search"))
    fireEvent.press(view.getByTestId("card-scan-settings"))
  })
  expect(view.queryByTestId("card-scan-settings-sheet")).toBeNull()
  fireEvent.press(view.getByTestId("card-search-cancel"))
  expect(view.getByTestId("card-scan-settings-sheet")).toBeTruthy()

  fireEvent.press(view.getByTestId("card-scan-search"))
  expect(view.queryByTestId("card-search-cancel")).toBeNull()
})

describe("looking for cards from a set", () => {
  const bolt = named("Lightning Bolt", "R 0141", "M10 • EN")
  const sol = named("Sol Ring", "C 0259", "FDN • EN")
  const long = 400

  async function lookForFoundations(
    props?: Partial<ComponentProps<typeof CardScanner>>,
    before: CardPhotoText[] = [],
  ) {
    catalogDb.replacePrintings(
      "mtg",
      [
        { id: "fdn-sol", name: "Sol Ring", setCode: "fdn", setName: "Foundations", number: "259" },
        { id: "m10-bolt", name: "Lightning Bolt", setCode: "m10", setName: "M10", number: "141" },
      ].map(({ id, name, setCode, setName, number }) => ({
        game: "mtg",
        printingId: id,
        cardId: name,
        name,
        nameNormalized: name.toLowerCase(),
        setCode,
        setName,
        collectorNumber: number,
        finishes: ["nonfoil"],
      })),
      "v2",
    )
    const vibrate = jest.spyOn(Vibration, "vibrate").mockImplementation(() => undefined)
    vibrate.mockClear()
    const onScanPrinting = jest.fn()
    const removeCard = jest.fn()
    const { view } = await scanFrames(false, before, {
      onScanPrinting,
      removeCard,
      canLookFor: true,
      ...props,
    })
    fireEvent.press(view.getByTestId("card-scan-settings"))
    fireEvent.press(view.getByTestId("card-scan-looking-for"))
    fireEvent.press(view.getByTestId("card-filter-set-Foundations (FDN)"))
    fireEvent.press(view.getByTestId("card-scan-looking-for-done"))
    return { view, vibrate, onScanPrinting, removeCard }
  }

  it("buzzes for a match, logs the rest without adding them, and keeps one on a tap", async () => {
    const { view, vibrate, onScanPrinting } = await lookForFoundations()
    for (const frame of [bolt, bolt]) await sendFrame(frame)
    expect(vibrate).not.toHaveBeenCalled()
    expect(onScanPrinting).not.toHaveBeenCalled()
    expect(view.getByTestId("card-scan-no-match")).toBeTruthy()

    for (const frame of [sol, sol]) await sendFrame(frame)
    expect(vibrate.mock.calls).toEqual([[long]])
    expect(onScanPrinting).toHaveBeenCalledTimes(1)
    expect(onScanPrinting).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }))
    expect(view.getByText(/1 of 2/)).toBeTruthy()

    fireEvent.press(view.getByTestId("card-scan-review"))
    fireEvent.press(view.getByLabelText(/Lightning Bolt.*Not a match/))
    expect(onScanPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Lightning Bolt" }),
    )
  })

  it("buzzes again without adding when a match drops out of view and comes back", async () => {
    const { vibrate, onScanPrinting } = await lookForFoundations()
    const unreadable = named("Xq")
    for (const frame of [sol, sol, ...Array<CardPhotoText>(5).fill(unreadable), sol])
      await sendFrame(frame)
    expect(vibrate.mock.calls).toEqual([[long], [long]])
    expect(onScanPrinting).toHaveBeenCalledTimes(1)
  })

  it("takes a match back out when a clearer read shows another set", async () => {
    const { view, vibrate, onScanPrinting, removeCard } = await lookForFoundations()
    const [fdn] = catalogDb.findPrintingsByName("mtg", "sol ring")
    catalogDb.replacePrintings(
      "mtg",
      [fdn, { ...fdn, printingId: "c21-sol", setCode: "c21", collectorNumber: "263" }],
      "v3",
    )
    for (const frame of [named("Sol Ring"), named("Sol Ring")]) await sendFrame(frame)
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(onScanPrinting).toHaveBeenCalledTimes(1)

    const { id } = onScanPrinting.mock.calls[0][0]
    for (let i = 0; i < 4; i++) await sendFrame(named("Xq"))
    for (let i = 0; i < 3; i++) await sendFrame(named("Sol Ring", "C 0263", "C21 • EN"))
    expect(removeCard).toHaveBeenCalledWith("Sol Ring", id)
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("card-scan-no-match")).toBeTruthy()
  })

  it("buzzes again for a match seen again after another card, without adding it twice", async () => {
    const { vibrate, onScanPrinting } = await lookForFoundations()
    for (const frame of [sol, sol, bolt, bolt, sol, sol, sol]) await sendFrame(frame)
    expect(vibrate.mock.calls).toEqual([[long], [long]])
    expect(onScanPrinting).toHaveBeenCalledTimes(1)
  })

  it("keeps a match the player corrects to a printing outside the picks", async () => {
    const onUpdatePrinting = jest.fn(() => true)
    const { view, removeCard } = await lookForFoundations({ onUpdatePrinting })
    const [fdn] = catalogDb.findPrintingsByName("mtg", "sol ring")
    catalogDb.replacePrintings(
      "mtg",
      [fdn, { ...fdn, printingId: "c21-sol", setCode: "c21", collectorNumber: "263" }],
      "v3",
    )
    for (const frame of [sol, sol]) await sendFrame(frame)
    fireEvent.press(view.getByTestId("card-scan-bar-set"))
    await act(async () => fireEvent.press(view.getByTestId("printing-option-c21-sol")))
    expect(view.getByText("C21")).toBeTruthy()
    expect(onUpdatePrinting).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ printingId: "c21-sol" }),
    )
    expect(view.queryByTestId("card-scan-no-match")).toBeNull()
    expect(removeCard).not.toHaveBeenCalled()
  })

  it("brings back a skipped card that was removed from the log", async () => {
    const { view, onScanPrinting } = await lookForFoundations()
    for (const frame of [bolt, bolt]) await sendFrame(frame)
    fireEvent.press(view.getByTestId("card-scan-review"))
    const row = view.getByLabelText(/Lightning Bolt.*Not a match/)
    fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "delete" } })
    fireEvent.press(view.getByTestId("card-scan-undo"))
    expect(view.getByLabelText(/Lightning Bolt.*Not a match/)).toBeTruthy()
    expect(onScanPrinting).not.toHaveBeenCalled()
  })

  it("hides a price check's total and title", async () => {
    const { view } = await lookForFoundations({
      priceCheck: true,
      sessionTotalCents: 1234,
      into: { title: "Price check, not saving", label: "Not saving", options: [] },
    })
    for (const frame of [sol, sol]) await sendFrame(frame)
    fireEvent.press(view.getByTestId("card-scan-review"))
    expect(view.getByText("1 of 1")).toBeTruthy()
    expect(view.queryByText(/12\.34/)).toBeNull()
    expect(view.queryByText("Price check, not saving")).toBeNull()
  })

  it("scans a card its set lock rejected once that set is picked", async () => {
    const { view, onScanPrinting } = await lookForFoundations({ initialSetLock: "M10" }, [sol, sol])
    expect(onScanPrinting).not.toHaveBeenCalled()
    for (const frame of [sol, sol]) await sendFrame(frame)
    expect(onScanPrinting).toHaveBeenCalledTimes(1)
    expect(view.getByText("Match")).toBeTruthy()
  })

  it("keeps prices hidden after switching games and back", async () => {
    const { view } = await lookForFoundations()
    const scanner = (game: string) => (
      <ThemeProvider initialContext="dark">
        <CardScanner
          game={game}
          nameIndex={undefined}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={jest.fn()}
          onScanPrinting={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    )
    view.rerender(scanner("yugioh"))
    view.rerender(scanner("mtg"))
    layOut(view)
    fireEvent.press(view.getByTestId("card-scan-settings"))
    expect(view.getByTestId("card-scan-set-lock")).toBeTruthy()
    expect(view.queryByTestId("card-scan-show-prices")).toBeNull()
  })

  it("keeps the picks when Android's back button closes the page", async () => {
    const { view } = await lookForFoundations()
    fireEvent.press(view.getByTestId("card-scan-settings"))
    fireEvent.press(view.getByTestId("card-scan-looking-for"))
    fireEvent.press(view.getByTestId("card-filter-rarity-rare"))
    act(() => view.UNSAFE_getAllByType(Modal)[0].props.onRequestClose())
    expect(view.queryByTestId("card-scan-looking-for-page")).toBeNull()
    fireEvent.press(view.getByTestId("card-scan-settings"))
    expect(view.getByText("Looking for: 2")).toBeTruthy()
  })

  it("scans on when the card file fails to load after a pick that needs it", async () => {
    const { view, onScanPrinting } = await lookForFoundations()
    fireEvent.press(view.getByTestId("card-scan-settings"))
    fireEvent.press(view.getByTestId("card-scan-looking-for"))
    fireEvent.press(view.getByTestId("card-filter-type-Creature"))
    fireEvent.press(view.getByTestId("card-scan-looking-for-done"))
    for (const frame of [sol, sol]) await sendFrame(frame)
    expect(onScanPrinting).not.toHaveBeenCalled()

    jest.mocked(useMagicCardsFailed).mockReturnValue(true)
    for (const frame of [sol, sol, sol]) await sendFrame(frame)
    jest.mocked(useMagicCardsFailed).mockReturnValue(false)
    expect(onScanPrinting).toHaveBeenCalledWith(expect.objectContaining({ name: "Sol Ring" }))
  })

  it("shows no price control once anything is picked, even after clearing", async () => {
    const { view } = await lookForFoundations()
    fireEvent.press(view.getByTestId("card-scan-settings"))
    expect(view.queryByTestId("card-scan-show-prices")).toBeNull()
    fireEvent.press(view.getByTestId("card-scan-looking-for"))
    fireEvent.press(view.getByTestId("card-scan-looking-for-clear"))
    fireEvent.press(view.getByTestId("card-scan-looking-for-done"))
    fireEvent.press(view.getByTestId("card-scan-settings"))
    expect(view.queryByTestId("card-scan-show-prices")).toBeNull()
  })
})

const outlined = [
  { x: 20, y: 80 },
  { x: 380, y: 80 },
  { x: 380, y: 720 },
  { x: 20, y: 720 },
]
const picture = "00".repeat(256)
const art = "00".repeat(16 * 12 * 3)
const foilSolRing: CardPhotoText = {
  ...solRing,
  lines: [line("Sol Ring", 180), line("C 0259", 600), { ...line("FDN • EN", 625), foilStar: true }],
  bottomLines: [line("C 0259", 600), { ...line("FDN • EN", 625), foilStar: true }],
  cardCorners: outlined,
  picture,
  art,
  detection: { rectangles: [] },
}

it("does not add a card again when native only confirms it is still the same card", async () => {
  const { view, addCards } = await scanFrames(false, [], {
    nameIndex: cardNameIndex(["Sol Ring", "Plains"]),
  })
  for (let frame = 0; frame < 22; frame += 1) await sendFrame(foilSolRing)
  expect(addCards).toHaveBeenCalledTimes(1)
  expect(mockCamera.sameCard).toEqual({ picture, art })
  for (let frame = 0; frame < 8; frame += 1)
    await sendFrame({
      ...blank,
      cardCorners: outlined,
      sameCard: true,
      detection: { rectangles: [] },
    })
  expect(addCards).toHaveBeenCalledTimes(1)
  expect(mockCamera.sameCard).toEqual({ picture, art })
  fireEvent.press(view.getByTestId("card-scan-add-another"))
  expect(mockCamera.sameCard).toBeUndefined()
  expect(mockCamera).toMatchObject({ readsPicture: true, readEveryMs: 0 })
})

it("offers Magic's card filters only while scanning Magic", async () => {
  const open = async (game: "mtg" | "onepiece") => {
    const { view } = await scanFrames(false, [], {
      game,
      canLookFor: true,
      onScanPrinting: jest.fn(),
    })
    fireEvent.press(view.getByTestId("card-scan-settings"))
    const offered = view.queryByTestId("card-scan-looking-for") !== null
    view.unmount()
    return offered
  }
  expect(await open("mtg")).toBe(true)
  expect(await open("onepiece")).toBe(false)
})
