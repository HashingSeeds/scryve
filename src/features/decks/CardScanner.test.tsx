import type { ComponentProps } from "react"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import * as analytics from "@/utils/analytics"

import { cardNameIndex } from "./cardNameMatch"
import { CardScanner } from "./CardScanner"
import { FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS } from "./faceSignature"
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
  const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } }
  fireEvent(view.getByTestId("camera"), "layout", layout)
  fireEvent(view.getByTestId("card-scan-frame-slot"), "layout", layout)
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

it("reads the rules text only while a basic land with no set code is in view", async () => {
  await scanFrames(false, [], { nameIndex: cardNameIndex(["Sol Ring", "Plains"]) })
  const land = named("Plains", "Illus. © Jesper Myrfors")
  const steps: [CardPhotoText[], boolean][] = [
    [[named("Sol Ring")], false],
    [[land, land], true],
    [[blank], true],
    [Array.from({ length: 12 }, () => blank), false],
    [[land], true],
    [[named("Plains", "C 0259", "FDN • EN")], false],
  ]
  for (const [frames, readsLandText] of steps) {
    for (const frame of frames) await sendFrame(frame)
    expect(mockCamera.ocrBands).toHaveLength(readsLandText ? 3 : 2)
    expect(mockCamera.ocrBands?.at(-1)?.bottom).toBe(1)
  }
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
