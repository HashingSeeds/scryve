import { useState } from "react"
import { AccessibilityInfo, Modal, Platform, View } from "react-native"
import { useNetworkState } from "expo-network"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"

import * as capabilities from "@/features/collection/systemCapabilities"
import { DEFAULT_LOCAL_SETTINGS, localGameRepository } from "@/features/game/localPersistence"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"
import { storage } from "@/utils/storage"
import { resetReducedMotionCacheForTests } from "@/utils/useReducedMotion"

import { cardNameIndex } from "./cardNameMatch"
import { cardScanSpec, scanOcrBands } from "./cardScan"
import { CardScanner, type ScannedCardAdd } from "./CardScanner"
import {
  buildFaceSignatureDescriptors,
  encodeFaceSignature,
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
} from "./faceSignature"
import { matchPullListScan } from "./pullList"
import { SCAN_FLIGHT_MS } from "./ScanFlight"
import { reconcileReadWithHint } from "./scanReconcile"
import { clearCardNameIndexCache, useCardNameIndex } from "./useCardNameIndex"
import {
  scanHaptic,
  type CardCameraCapabilities,
  type CardPhotoText,
} from "../../../modules/card-text-reader"
import energySamples from "../../../test/fixtures/energySamples.json"

let mockOnText: ((event: { nativeEvent: CardPhotoText }) => void) | undefined
let mockOnCapabilities: ((event: { nativeEvent: CardCameraCapabilities }) => void) | undefined
let mockQueueText: typeof mockOnText
let mockGuide: unknown
let mockCameraProps: Record<string, unknown> = {}
let mockSupportsJapaneseCardText = true
let mockJapaneseOcrStatus: "notDownloaded" | "downloading" | "ready" | "unavailable" | "failed" =
  "ready"
let mockGetJapaneseOcrStatusOverride: (() => Promise<typeof mockJapaneseOcrStatus>) | undefined
let mockDownloadJapaneseOcr: () => Promise<void> = async () => {
  mockJapaneseOcrStatus = "ready"
}
jest.mock("../../../modules/card-text-reader", () => ({
  CardTextCamera: (props: {
    onText: NonNullable<typeof mockOnText>
    onCapabilities?: NonNullable<typeof mockOnCapabilities>
    guide?: unknown
    [key: string]: unknown
  }) => {
    mockCameraProps = props
    mockGuide = props.guide
    mockQueueText = props.onText
    mockOnCapabilities = props.onCapabilities
    mockOnText = (event) => {
      const faked = "clock" in setTimeout
      if (!faked) jest.useFakeTimers()
      props.onText(event)
      jest.advanceTimersByTime(0)
      if (!faked) jest.useRealTimers()
    }
    return null
  },
  scanHaptic: jest.fn(),
  prepareScanHaptics: jest.fn(),
  supportsJapaneseCardText: () => {
    const os = (require("react-native") as typeof import("react-native")).Platform.OS
    return (os === "ios" || os === "android") && mockSupportsJapaneseCardText
  },
  getJapaneseOcrStatus: async () => {
    const os = (require("react-native") as typeof import("react-native")).Platform.OS
    if (!((os === "ios" || os === "android") && mockSupportsJapaneseCardText)) return "unavailable"
    if (mockGetJapaneseOcrStatusOverride) return mockGetJapaneseOcrStatusOverride()
    return mockJapaneseOcrStatus
  },
  downloadJapaneseOcr: async () => mockDownloadJapaneseOcr(),
}))
jest.mock("./cardTextLayout", () => ({
  cardIsUpsideDown: () => false,
  framedRowsFromCardTop: (photo: CardPhotoText) => photo.lines.map((line) => [line.text]),
  outlinedCardInView: () => undefined,
  framedLineObjectsFromCardBottom: (photo: CardPhotoText) => photo.lines.slice(1),
  framedLinesFromCardBottom: (photo: CardPhotoText) =>
    photo.lines.slice(1).map((line) => line.text),
}))
jest.mock("@/utils/analytics", () => ({
  captureAnalytics: jest.fn(),
  analyticsConsentRevision: () => 1,
  flushAnalytics: jest.fn(),
}))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))

const nameIndex = cardNameIndex([
  "Sol Ring",
  "Arcane Signet",
  "Forest",
  "Start // Finish",
  "Earth, Sector 001",
  "Sicarian Infiltrator",
  "Warp Core",
  "Isolinear Processor",
])

function renderScanner(props: {
  singleton: boolean
  game?: string
  nameIndex?: ReturnType<typeof cardNameIndex>
  inDeck?: Record<string, number>
  addCards?: (names: string[]) => Promise<ScannedCardAdd[]>
  onGameChange?: (game: string) => void
  onUpdatePrinting?: () => boolean
}) {
  const addCards = jest.fn(
    props.addCards ?? (async (names: string[]): Promise<ScannedCardAdd[]> => names.map(() => ({}))),
  )
  const removeCard = jest.fn()
  const restoreCard = jest.fn(() => true)
  const onClose = jest.fn()
  const scanner = (adding: typeof addCards) => (
    <ThemeProvider initialContext="dark">
      <CardScanner
        game={props.game ?? "mtg"}
        nameIndex={props.nameIndex ?? nameIndex}
        singleton={props.singleton}
        copiesInDeck={(name) => props.inDeck?.[name] ?? 0}
        addCards={adding}
        removeCard={removeCard}
        restoreCard={restoreCard}
        onUpdatePrinting={props.onUpdatePrinting}
        onGameChange={props.onGameChange}
        onClose={onClose}
      />
    </ThemeProvider>
  )
  const view = render(scanner(addCards))
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
  return {
    view,
    addCards,
    removeCard,
    restoreCard,
    onClose,
    rerenderWith: (adding: typeof addCards) => view.rerender(scanner(adding)),
  }
}

function show(...texts: string[]) {
  const lines = texts.map((text) => ({
    text,
    x: 0,
    y: 0,
    width: 100,
    height: 20,
    angle: 0,
    confidence: 1,
  }))
  act(() => mockOnText?.({ nativeEvent: { width: 960, height: 1280, processingMs: 12, lines } }))
}

function scan(...lines: string[]) {
  show(...lines)
  show(...lines)
  show()
  show()
  show()
  show()
}

test("adds a foil-title Yu-Gi-Oh card from its exact effect limit after two frames", async () => {
  const name = "Yummyusment☆Mignon"
  const { addCards, view } = renderScanner({
    singleton: false,
    game: "ygo",
    nameIndex: cardNameIndex([name, "Yummy☆Surprise"]),
  })
  const frame = (...bottom: string[]) =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [],
          bottomLines: bottom.map((text, i) => ({
            text,
            x: 100,
            y: 1050 + i * 20,
            width: 500,
            height: 20,
            angle: 0,
            confidence: 1,
          })),
          cardCorners: [
            { x: 100, y: 100 },
            { x: 860, y: 100 },
            { x: 860, y: 1180 },
            { x: 100, y: 1180 },
          ],
        },
      }),
    )
  frame('Add 1 "Yummy☆Surprise" from your Deck to your hand.')
  frame('Add 1 "Yummy☆Surprise" from your Deck to your hand.')
  expect(addCards).not.toHaveBeenCalled()

  const effect = [
    "monster on the field. You can only use each of the following effects",
    'of "Yummyusment * Mignon" once per turn. If you control a Link-1',
  ]
  frame(...effect)
  expect(addCards).not.toHaveBeenCalled()
  frame(...effect)
  await finish(view)
  expect(addCards.mock.calls[0]?.[0]).toEqual([name])
})

function slowAdds() {
  let land: () => void = () => undefined
  const addCards = (names: string[]) =>
    new Promise<ScannedCardAdd[]>((resolve) => {
      land = () => resolve(names.map(() => ({})))
    })
  return { addCards, land: () => act(async () => land()) }
}

function openSetLock(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("card-scan-settings"))
  fireEvent.press(view.getByTestId("card-scan-set-lock"))
}

async function finish(view: ReturnType<typeof render>) {
  await act(async () => fireEvent.press(view.getByText("Done")))
}

test("a short slot shrinks the frame to a full card and guides the camera in view coordinates", () => {
  const { view } = renderScanner({ singleton: false })
  const layout = { x: 0, y: 100, width: 320, height: 280 }
  fireEvent(view.getByTestId("card-scan-frame-slot"), "layout", {
    nativeEvent: { layout },
    persist: () => undefined,
  })
  const width = (280 * 63) / 88
  expect(mockGuide).toEqual({ x: (320 - width) / 2, y: 100, width, height: 280 })
})

test("skips a card the Commander deck already holds and says so", async () => {
  const { view, addCards } = renderScanner({ singleton: true, inDeck: { "Sol Ring": 1 } })
  show("Sol Ring")
  show("Sol Ring")
  expect(view.getByText("Sol Ring is already in the deck")).toBeTruthy()
  expect(scanHaptic).toHaveBeenLastCalledWith("skipped")
  show()
  scan("Arcane Signet")
  expect(scanHaptic).toHaveBeenLastCalledWith("added")
  scan("Arcane Signet")
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Arcane Signet"])
})

test("adds repeat copies in formats that allow them", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  scan("Sol Ring")
  scan("Sol Ring")
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Sol Ring"])
})

test("a basic land in a Commander deck adds like any card, and a tap adds another copy", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: true, inDeck: { Forest: 2 } })
    show("Forest")
    show("Forest")
    show("Forest")
    expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    show("Forest")
    show("Forest")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Forest", "Forest"])
  } finally {
    jest.useRealTimers()
  }
})

test("a tap right after a card is added does not add it again", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Sol Ring")
    show("Sol Ring")
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    show("Sol Ring")
    show("Sol Ring")
    expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("the copy prompt shows as soon as a card is added, so glare right after keeps it", () => {
  const { view } = renderScanner({ singleton: false })
  show("Sol Ring")
  show("Sol Ring")
  show("Sl Rx")
  expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
})

test("tapping the copy prompt adds another copy", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Sol Ring")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByText("Same card. Tap to add another."))
    show("Sol Ring")
    show("Sol Ring")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("one frame of an earlier card peeking behind does not take over the tap", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Sol Ring")
    show("Sol Ring")
    show("Arcane Signet")
    show("Arcane Signet")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    show("Arcane Signet")
    show("Arcane Signet")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Arcane Signet", "Arcane Signet"])
  } finally {
    jest.useRealTimers()
  }
})

test("a Wrong card fix blocked by the set lock keeps its warning while the card stays in view", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  show("Sol Ring", "Arcane Signet")
  show("Sol Ring", "Arcane Signet")
  openSetLock(view)
  fireEvent.changeText(view.getByTestId("card-scan-set-lock-input"), "FDN")
  fireEvent.press(view.getAllByText("Done").at(-1)!)
  fireEvent.press(view.getByText("Wrong card"))
  await act(async () => fireEvent.press(view.getByText("Sol Ring")))
  expect(view.getByText("Sol Ring isn't in FDN.")).toBeTruthy()
  show("Sol Ring", "Arcane Signet")
  expect(view.getByText("Sol Ring isn't in FDN.")).toBeTruthy()
  openSetLock(view)
  fireEvent.press(view.getByText("Clear set lock"))
  show("Sol Ring", "Arcane Signet")
  show("Sol Ring", "Arcane Signet")
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Arcane Signet"])
})

test("a card just added to a Commander deck says so through glare", () => {
  const { view } = renderScanner({ singleton: true })
  show("Sol Ring")
  show("Sol Ring")
  show("Sl Rx")
  expect(view.getByText("Sol Ring is already in the deck")).toBeTruthy()
})

test("a card back in view after a set-lock warning gets its own prompt", () => {
  const { view } = renderScanner({ singleton: false })
  show("Sol Ring")
  show("Sol Ring")
  openSetLock(view)
  fireEvent.changeText(view.getByTestId("card-scan-set-lock-input"), "FDN")
  fireEvent.press(view.getAllByText("Done").at(-1)!)
  show("Arcane Signet")
  show("Arcane Signet")
  expect(view.getByText("Arcane Signet isn't in FDN.")).toBeTruthy()
  show("Sol Ring")
  show("Sol Ring")
  expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
  show("Arcane Signet")
  show("Arcane Signet")
  expect(view.getByText("Arcane Signet isn't in FDN.")).toBeTruthy()
  show("Forest")
  show("Forest")
  expect(view.getByText("Forest isn't in FDN.")).toBeTruthy()
  show("Arcane Signet")
  show("Arcane Signet")
  expect(view.getByText("Arcane Signet isn't in FDN.")).toBeTruthy()
})

test("a card already in a Commander deck says so instead of offering another copy", () => {
  const { view } = renderScanner({ singleton: true, inDeck: { "Sol Ring": 1 } })
  show("Sol Ring")
  show("Sol Ring")
  show("Sol Ring")
  expect(view.getByText("Sol Ring is already in the deck")).toBeTruthy()
})

test("glare on a card that was just read keeps its prompt", () => {
  const { view } = renderScanner({ singleton: false })
  show("Sol Ring")
  show("Sol Ring")
  show("Sol Ring")
  show("Sl Rx")
  expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
  show("Arcane Signet")
  show("Sl Rx")
  expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
})

test("waits for adds still in flight before closing and ignores reads after Done", async () => {
  jest.useFakeTimers()
  try {
    const slow = slowAdds()
    const { view, onClose } = renderScanner({ singleton: false, addCards: slow.addCards })
    scan("Sol Ring")
    act(() => jest.advanceTimersByTime(1500))
    fireEvent.press(view.getByText("Done"))
    scan("Arcane Signet")
    expect(view.queryByText("Arcane Signet")).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await slow.land()
    expect(onClose).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test("Wrong card removes a card whose add was still in flight once it lands", async () => {
  jest.useFakeTimers()
  try {
    const slow = slowAdds()
    const { view, removeCard } = renderScanner({ singleton: false, addCards: slow.addCards })
    scan("Sol Ring")
    act(() => jest.advanceTimersByTime(1500))
    fireEvent.press(view.getByText("Wrong card"))
    fireEvent.press(view.getByText("Remove it"))
    expect(removeCard).not.toHaveBeenCalled()
    await slow.land()
    expect(removeCard).toHaveBeenCalledWith("Sol Ring", 0)
  } finally {
    jest.useRealTimers()
  }
})

function openReviewWrongCard(view: ReturnType<typeof render>, index: number) {
  const rows = within(view.getByTestId("card-scan-review-list")).getAllByTestId(
    /^card-scan-review-row-\d+$/,
  )
  fireEvent(within(rows[index]).getByRole("button"), "longPress")
  fireEvent.press(within(view.getByTestId("card-scan-review-menu")).getByText("Wrong card"))
}

test("an earlier scanned card can be checked and removed from the review list", async () => {
  jest.useFakeTimers()
  try {
    const { view, removeCard } = renderScanner({ singleton: true })
    scan("Sol Ring")
    scan("Arcane Signet")
    await act(async () => jest.advanceTimersByTime(1500))
    fireEvent.press(view.getByTestId("card-scan-review"))
    const list = view.getByTestId("card-scan-review-list")
    expect(within(list).getByText("Sol Ring")).toBeTruthy()
    const rows = within(list).getAllByTestId(/^card-scan-review-row-\d+$/)
    fireEvent(within(rows[1]).getByRole("button"), "longPress")
    await act(async () =>
      fireEvent.press(within(view.getByTestId("card-scan-review-menu")).getByText("Remove")),
    )
    expect(removeCard).toHaveBeenCalledWith("Sol Ring", 0)
    expect(within(list).queryByText("Sol Ring")).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

test("Done keeps an alternate chosen while the wrong card was still being added", async () => {
  jest.useFakeTimers()
  try {
    let land: () => void = () => undefined
    const addCards = jest.fn(
      (names: string[]) =>
        new Promise<ScannedCardAdd[]>((resolve) => {
          land = () => resolve(names.map(() => ({})))
        }),
    )
    const { view, removeCard, onClose } = renderScanner({ singleton: false, addCards })
    scan("Arcane Signet", "Sol Ring")
    act(() => jest.advanceTimersByTime(1500))
    fireEvent.press(view.getByText("Wrong card"))
    fireEvent.press(view.getByText("Arcane Signet"))
    fireEvent.press(view.getByText("Done"))
    await act(async () => land())
    await act(async () => land())
    expect(removeCard).toHaveBeenCalledWith("Sol Ring", 0)
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Arcane Signet"])
    expect(onClose).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test("a card whose add failed can be scanned again in a Commander deck", async () => {
  jest.useFakeTimers()
  try {
    const addCards = jest
      .fn<Promise<ScannedCardAdd[]>, [string[]]>()
      .mockResolvedValueOnce([{ error: "Couldn't add the scanned cards." }])
      .mockImplementation(async (names) => names.map(() => ({})))
    const { view } = renderScanner({ singleton: true, addCards })
    show("Sol Ring")
    show("Sol Ring")
    show("Sl Rx")
    await act(async () => jest.advanceTimersByTime(1500))
    expect(view.getByText("Same card. Tap to add another.")).toBeTruthy()
    show()
    show()
    show()
    show()
    scan("Sol Ring")
    expect(view.queryByText("Sol Ring is already in the deck")).toBeNull()
    await act(async () => jest.advanceTimersByTime(1500))
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("a retry after reconnecting adds through the deck's latest add", async () => {
  jest.useFakeTimers()
  try {
    const offline = jest.fn(async (names: string[]): Promise<ScannedCardAdd[]> =>
      names.map(() => ({ error: "You're offline.", retryable: true })),
    )
    const online = jest.fn(async (names: string[]): Promise<ScannedCardAdd[]> =>
      names.map(() => ({})),
    )
    const { view, rerenderWith } = renderScanner({ singleton: true, addCards: offline })
    scan("Sol Ring")
    await act(async () => jest.advanceTimersByTime(1500))
    rerenderWith(online)
    await act(async () => jest.advanceTimersByTime(2000 + 1500))
    expect(online.mock.calls.flat(2)).toEqual(["Sol Ring"])
    expect(view.getByText("1 added")).toBeTruthy()
  } finally {
    jest.useRealTimers()
  }
})

test("retries a card whose lookup failed until it is added", async () => {
  jest.useFakeTimers()
  try {
    const addCards = jest
      .fn<Promise<ScannedCardAdd[]>, [string[]]>()
      .mockResolvedValueOnce([{ error: "Lookups paused", retryable: true, retryAfterMs: 4000 }])
      .mockImplementation(async (names) => names.map(() => ({})))
    const { view } = renderScanner({ singleton: true, addCards })
    scan("Sol Ring")
    await act(async () => jest.advanceTimersByTime(1500))
    expect(view.getByText("0 added · 1 retrying")).toBeTruthy()
    await act(async () => jest.advanceTimersByTime(4000 + 1500))
    expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Sol Ring"])
    expect(view.getByText("1 added")).toBeTruthy()
  } finally {
    jest.useRealTimers()
  }
})

test("Done waits out retries and counts cards that were never added", async () => {
  jest.useFakeTimers()
  try {
    const addCards = jest.fn(async (names: string[]): Promise<ScannedCardAdd[]> =>
      names.map(() => ({ error: "Lookups paused", retryable: true })),
    )
    const { view, onClose } = renderScanner({ singleton: true, addCards })
    scan("Sol Ring")
    fireEvent.press(view.getByText("Done"))
    for (let step = 0; step < 6; step++) await act(async () => jest.advanceTimersByTime(30_000))
    expect(addCards).toHaveBeenCalledTimes(5)
    expect(view.getByText("0 added · 1 not added")).toBeTruthy()
    expect(onClose).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test("Done reports how the scan went without naming any card", async () => {
  const { view } = renderScanner({ singleton: true, inDeck: { "Sol Ring": 1 } })
  show("Sol Ring")
  show("Sol Ring")
  show()
  act(() =>
    mockOnText?.({
      nativeEvent: {
        width: 960,
        height: 1280,
        processingMs: 12,
        lines: [],
        cardCorners: [],
        detection: { rectangles: [], thermal: "fair" },
      },
    }),
  )
  scan("Arcane Signet")
  await finish(view)
  expect(captureAnalytics).toHaveBeenCalledWith("card_scan_completed", {
    system: "mtg",
    scan_session_id: expect.stringMatching(/^scan_/),
    duration_ms: expect.any(Number),
    added_count: 1,
    failed_count: 0,
    skipped_count: 1,
    fixed_count: 0,
    read_count: 10,
    outlined_read_count: 1,
    printing_edited_count: 0,
    finish_edited_count: 0,
    collector_fallback_count: 0,
    energy_symbol_add_count: 0,
    token_skipped_count: 0,
    size_rejected_count: 0,
    camera_add_count: 1,
    card_confirmed_count: 1,
    printing_prompt_count: 0,
    printing_auto_refined_count: 0,
    printing_prompt_edited_count: 0,
    printing_unprompted_edited_count: 0,
    processing_latency_ms: 12,
    processing_sample_count: 10,
    first_outline_sample_count: 0,
    first_band0_ocr_sample_count: 0,
    first_band1_ocr_sample_count: 0,
    accept_latency_ms: expect.any(Number),
    accept_latency_sample_count: 1,
    heat_change_count: 0,
    same_card_readd_after_blank_count: 0,
    same_card_readd_after_blank_explicit_count: 0,
    same_card_repeat_tap_count: 0,
    same_card_readd_under_1s_count: 0,
    same_card_readd_1_to_3s_count: 0,
    same_card_readd_3_to_6s_count: 0,
    same_card_readd_over_6s_count: 0,
    used_zoom: false,
    used_torch: false,
    peak_heat: "fair",
  })
})

describe("scan diagnostics", () => {
  const completed = () =>
    jest
      .mocked(captureAnalytics)
      .mock.calls.findLast(([event]) => event === "card_scan_completed")?.[1]

  beforeEach(() => jest.mocked(captureAnalytics).mockClear())

  test("counts automatic same-card re-adds after a blank reset apart from explicit repeat taps", async () => {
    jest.useFakeTimers()
    try {
      const { view } = renderScanner({ singleton: false })
      show("Sol Ring")
      show("Sol Ring")
      show()
      show()
      show()
      show()
      act(() => jest.advanceTimersByTime(4_000))
      show("Sol Ring")
      show("Sol Ring")
      act(() => jest.advanceTimersByTime(400))
      fireEvent.press(view.getByTestId("card-scan-bar-add"))
      act(() => jest.advanceTimersByTime(400))
      fireEvent.press(view.getByTestId("card-scan-add-another"))
      show("Sol Ring")
      show("Sol Ring")
      await finish(view)
      expect(completed()).toEqual(
        expect.objectContaining({
          same_card_readd_after_blank_count: 1,
          same_card_readd_after_blank_explicit_count: 0,
          same_card_repeat_tap_count: 2,
          same_card_readd_under_1s_count: 0,
          same_card_readd_1_to_3s_count: 0,
          same_card_readd_3_to_6s_count: 1,
          same_card_readd_over_6s_count: 0,
          processing_sample_count: 10,
          processing_latency_ms: 12,
        }),
      )
    } finally {
      jest.useRealTimers()
    }
  })

  test("omits heat diagnostics when the camera reports no thermal state", async () => {
    const { view } = renderScanner({ singleton: false })
    show()
    await finish(view)
    const payload = completed()
    expect(payload).toEqual(
      expect.objectContaining({
        processing_sample_count: 1,
        processing_latency_ms: 12,
      }),
    )
    expect(payload).not.toHaveProperty("peak_heat")
    expect(payload).not.toHaveProperty("heat_change_count")
  })

  test("omits processing latency when camera frames carry no timing", async () => {
    const { view } = renderScanner({ singleton: false })
    act(() =>
      mockOnText?.({
        nativeEvent: { width: 960, height: 1280, lines: [] },
      }),
    )
    await finish(view)
    const payload = completed()
    expect(payload).toEqual(expect.objectContaining({ processing_sample_count: 0 }))
    expect(payload).not.toHaveProperty("processing_latency_ms")
    expect(payload).not.toHaveProperty("peak_heat")
  })

  test("reports heat changes from camera thermal readings", async () => {
    const { view } = renderScanner({ singleton: false })
    const frame = (thermal: "nominal" | "fair" | "serious" | "critical") =>
      act(() =>
        mockOnText?.({
          nativeEvent: {
            width: 960,
            height: 1280,
            processingMs: 4,
            lines: [],
            detection: { rectangles: [], thermal },
          },
        }),
      )
    frame("nominal")
    frame("fair")
    frame("fair")
    frame("serious")
    frame("fair")
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({
        processing_sample_count: 5,
        processing_latency_ms: 4,
        peak_heat: "serious",
        heat_change_count: 3,
      }),
    )
  })

  test("starts each scanner session with fresh diagnostics", async () => {
    const first = renderScanner({ singleton: false })
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          processingMs: 12,
          lines: [],
          detection: { rectangles: [], thermal: "serious" },
        },
      }),
    )
    show("Sol Ring")
    show("Sol Ring")
    await finish(first.view)
    expect(completed()).toEqual(
      expect.objectContaining({ peak_heat: "serious", processing_sample_count: 3 }),
    )
    first.view.unmount()

    jest.mocked(captureAnalytics).mockClear()
    const second = renderScanner({ singleton: false })
    await finish(second.view)
    const payload = completed()
    expect(payload).toEqual(
      expect.objectContaining({
        processing_sample_count: 0,
        same_card_readd_after_blank_count: 0,
        same_card_readd_after_blank_explicit_count: 0,
        same_card_repeat_tap_count: 0,
        same_card_readd_under_1s_count: 0,
        same_card_readd_1_to_3s_count: 0,
        same_card_readd_3_to_6s_count: 0,
        same_card_readd_over_6s_count: 0,
      }),
    )
    expect(payload).not.toHaveProperty("processing_latency_ms")
    expect(payload).not.toHaveProperty("peak_heat")
    expect(payload).not.toHaveProperty("heat_change_count")
  })

  test("records per-card acquisition and accept latency across three cards without stale pairing", async () => {
    const { view } = renderScanner({ singleton: false })
    const emit = (
      name: string | undefined,
      acquisition?: {
        startSignal: "active" | "sceneChanged" | "outline"
        firstOutlineMs?: number
        firstBandOcrMs?: (number | null)[]
      },
    ) =>
      act(() =>
        mockOnText?.({
          nativeEvent: {
            width: 960,
            height: 1280,
            processingMs: 15,
            ...(acquisition ? { acquisition } : {}),
            lines: name
              ? [
                  {
                    text: name,
                    x: 100,
                    y: 120,
                    width: 400,
                    height: 40,
                    angle: 0,
                    confidence: 0.95,
                  },
                ]
              : [],
          },
        }),
      )

    emit("Sol Ring", {
      startSignal: "active",
      firstOutlineMs: 120,
      firstBandOcrMs: [180, 240],
    })
    emit("Sol Ring")
    emit("Sol Ring")

    emit(undefined)
    emit(undefined)
    emit(undefined)
    emit(undefined)

    emit("Arcane Signet", {
      startSignal: "outline",
      firstBandOcrMs: [40, 90],
    })
    emit("Arcane Signet")

    emit(undefined)
    emit(undefined)
    emit(undefined)
    emit(undefined)

    emit("Sol Ring", {
      startSignal: "outline",
      firstBandOcrMs: [50, 120],
    })
    emit("Sol Ring")

    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({
        added_count: 3,
        processing_latency_ms: 15,
        first_outline_latency_ms: 120,
        first_outline_sample_count: 1,
        first_band0_ocr_latency_ms: 90,
        first_band0_ocr_sample_count: 3,
        first_band1_ocr_latency_ms: 150,
        first_band1_ocr_sample_count: 3,
        accept_latency_ms: expect.any(Number),
        accept_latency_sample_count: 3,
      }),
    )
  })
})

test("Stats for nerds shows why each rectangle was or wasn't taken as the card", () => {
  act(() => localGameRepository.saveSettings({ ...DEFAULT_LOCAL_SETTINGS, syncStats: true }))
  try {
    const { view } = renderScanner({ singleton: true })
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [],
          detection: {
            thermal: "serious",
            rectangles: [
              { aspect: 0.714, share: 0.82 },
              { aspect: 0.95, share: 0.4, rejected: "shape" },
            ],
          },
        },
      }),
    )
    expect(view.getByText("Outline: none")).toBeTruthy()
    expect(view.getByText("Heat: hot")).toBeTruthy()
    expect(view.getByText("0.71 · 82% · card")).toBeTruthy()
    expect(view.getByText("0.95 · 40% · shape")).toBeTruthy()
  } finally {
    act(() => localGameRepository.saveSettings(DEFAULT_LOCAL_SETTINGS))
  }
})

test("the scanner hides detection details with Stats for nerds off", () => {
  const { view } = renderScanner({ singleton: true })
  show("Sol Ring")
  expect(view.queryByTestId("card-scan-stats")).toBeNull()
})

test("a high-value printing fires the big hit haptic", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "lea-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "lea",
        setName: "Limited Edition Alpha",
        collectorNumber: "269",
        rarity: "uncommon",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "lea-sol",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 45000,
      updatedAt: "2026-11-24T00:00:00Z",
    },
  ])

  const { view, addCards } = renderScanner({ singleton: false })

  const lea = () =>
    mockOnText?.({
      nativeEvent: {
        width: 960,
        height: 1280,
        lines: [{ text: "Sol Ring", x: 0, y: 0, width: 100, height: 20, angle: 0, confidence: 1 }],
        bottomLines: [
          {
            text: "LEA • EN 269/302",
            x: 0,
            y: 1200,
            width: 100,
            height: 20,
            angle: 0,
            confidence: 1,
          },
        ],
      },
    })
  act(lea)
  act(lea)
  expect(scanHaptic).toHaveBeenLastCalledWith("bigHit")

  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Sol Ring"],
    [expect.objectContaining({ printingId: "lea-sol", setCode: "lea", collectorNumber: "269" })],
  )
  catalogDb.clearAll()
})

test("adds a One Piece card whose code is read only in the title band", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    [
      {
        game: "onepiece",
        printingId: "tcg:st10-009",
        cardId: "ST10-009",
        name: "Jean Bart",
        nameNormalized: "jean bart",
        setCode: "st10",
        setName: "Ultra Deck: The Three Captains",
        collectorNumber: "ST10-009",
        rarity: "common",
        finishes: ["foil"],
      },
      {
        game: "onepiece",
        printingId: "tcg:op09-066",
        cardId: "OP09-066",
        name: "Jean Bart",
        nameNormalized: "jean bart",
        setCode: "op09",
        setName: "Emperors in the New World",
        collectorNumber: "OP09-066",
        rarity: "common",
        finishes: ["foil"],
      },
    ],
    "v1",
  )
  const { view, addCards } = renderScanner({
    singleton: false,
    game: "onepiece",
    nameIndex: cardNameIndex(["Jean Bart"]),
  })
  const line = (text: string, y: number) => ({
    text,
    x: 0,
    y,
    width: 100,
    height: 20,
    angle: 0,
    confidence: 1,
  })
  const frame = () =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [line("Jean Bart", 900), line("ST10-009", 940)],
          bottomLines: [line("Heart Pirates", 1100)],
        },
      }),
    )
  frame()
  frame()
  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Jean Bart"],
    [
      expect.objectContaining({
        printingId: "tcg:st10-009",
        setCode: "st10",
        collectorNumber: "st10-009",
      }),
    ],
  )
  catalogDb.clearAll()
})

test("ignores a single empty frame so the same card is not double-scanned, and resolves set from full-frame bottom lines", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "pw26-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "pw26",
        setName: "Promo",
        collectorNumber: "1",
        rarity: "uncommon",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "trk-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "trk",
        setName: "Star Trek",
        collectorNumber: "50",
        rarity: "uncommon",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )

  const { view, addCards } = renderScanner({ singleton: false })
  show("Sol Ring", "TRK")
  show("unreadable blur")
  show("Sol Ring")
  show()
  show("Sol Ring", "TRK")
  show("Sol Ring", "TRK", "will defend", "2/3")
  show("Sol Ring", "TRK", "stop it", "2/3")

  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Sol Ring"],
    [expect.objectContaining({ printingId: "trk-sol", setCode: "trk" })],
  )
  catalogDb.clearAll()
})

test("blocks rapid A-B-A ping-pong without leaving frame and progressively upgrades foil on next frame", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "trk-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "trk",
        setName: "Star Trek",
        collectorNumber: "50",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v1",
  )

  const onScanPrinting = jest.fn()
  const onUpdatePrinting = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="mtg"
        nameIndex={nameIndex}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={async (names) => names.map(() => ({}))}
        onScanPrinting={onScanPrinting}
        onUpdatePrinting={onUpdatePrinting}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })

  show("Sol Ring", "TRK • EN")
  show("Sol Ring", "TRK • EN")
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Sol Ring", finish: "nonfoil" }),
  )

  act(() =>
    mockOnText?.({
      nativeEvent: {
        width: 960,
        height: 1280,
        lines: [
          { text: "Sol Ring", x: 0, y: 100, width: 100, height: 20, angle: 0, confidence: 1 },
        ],
        bottomLines: [
          {
            text: "TRK * EN",
            x: 0,
            y: 1100,
            width: 100,
            height: 20,
            angle: 0,
            confidence: 1,
            foilStar: true,
          },
        ],
      },
    }),
  )
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledWith(
    expect.any(Number),
    expect.objectContaining({ name: "Sol Ring", printingId: "trk-sol", finish: "foil" }),
  )

  show("Arcane Signet")
  show("Arcane Signet")
  expect(onScanPrinting).toHaveBeenCalledTimes(2)

  show("Sol Ring")
  show("Sol Ring")
  expect(onScanPrinting).toHaveBeenCalledTimes(2)
  catalogDb.clearAll()
})

test("keeps card locked across title-glare frames that still show bottom text and refines an un-hinted default printing", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "10e-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "10e",
        setName: "Tenth Edition",
        collectorNumber: "335",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
      },
      {
        game: "mtg",
        printingId: "40k-sol",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "40k",
        setName: "Warhammer 40,000",
        collectorNumber: "240",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v1",
  )

  const onScanPrinting = jest.fn()
  const onUpdatePrinting = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="mtg"
        nameIndex={nameIndex}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={async (names) => names.map(() => ({}))}
        onScanPrinting={onScanPrinting}
        onUpdatePrinting={onUpdatePrinting}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })

  show("Sol Ring")
  show("Sol Ring")
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Sol Ring", printingId: "10e-sol", finish: "nonfoil" }),
  )

  for (let i = 0; i < 2; i += 1) {
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [],
          bottomLines: [
            {
              text: "40K EN ARTIST",
              x: 0,
              y: 1100,
              width: 100,
              height: 20,
              angle: 0,
              confidence: 1,
            },
          ],
        },
      }),
    )
  }

  act(() =>
    mockOnText?.({
      nativeEvent: {
        width: 960,
        height: 1280,
        lines: [
          { text: "Sol Ring", x: 0, y: 100, width: 100, height: 20, angle: 0, confidence: 1 },
        ],
        bottomLines: [
          {
            text: "40K * EN ARTIST",
            x: 0,
            y: 1100,
            width: 100,
            height: 20,
            angle: 0,
            confidence: 1,
            foilStar: true,
          },
        ],
      },
    }),
  )
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledWith(
    expect.any(Number),
    expect.objectContaining({
      name: "Sol Ring",
      printingId: "40k-sol",
      setCode: "40k",
      finish: "foil",
    }),
  )
  catalogDb.clearAll()
})

test("the re-add cooldown counts from the last sighting, so a card peeking behind the next one is not re-added", () => {
  jest.useFakeTimers()
  try {
    const onScanPrinting = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardScanner
          game="mtg"
          nameIndex={nameIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          onScanPrinting={onScanPrinting}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    const layout = { x: 0, y: 0, width: 400, height: 700 }
    for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
      fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })

    show("Sol Ring")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(3_000))
    show("Sol Ring")
    show("Arcane Signet")
    show("Arcane Signet")
    expect(onScanPrinting.mock.calls.map(([scan]) => scan.name)).toEqual([
      "Sol Ring",
      "Arcane Signet",
    ])

    const pastCooldownSinceAddButNotSinceLastSeen = 2_000
    act(() => jest.advanceTimersByTime(pastCooldownSinceAddButNotSinceLastSeen))
    show("Sol Ring")
    show("Sol Ring")
    expect(onScanPrinting).toHaveBeenCalledTimes(2)
  } finally {
    jest.useRealTimers()
  }
})

test("frames that arrive while a read is pending are skipped, so only the newest is read", () => {
  jest.useFakeTimers()
  try {
    const { addCards } = renderScanner({ singleton: false })
    const frame = (text: string) => ({
      nativeEvent: {
        width: 960,
        height: 1280,
        lines: [{ text, x: 0, y: 0, width: 100, height: 20, angle: 0, confidence: 1 }],
      },
    })
    act(() => {
      mockQueueText?.(frame("Sol Ring"))
      mockQueueText?.(frame("Arcane Signet"))
      mockQueueText?.(frame("Arcane Signet"))
      jest.advanceTimersByTime(0)
    })
    act(() => jest.advanceTimersByTime(1_500))
    const queuedFramesCountedAsOneVote = !addCards.mock.calls.length
    expect(queuedFramesCountedAsOneVote).toBe(true)
    show("Arcane Signet")
    act(() => jest.advanceTimersByTime(1_500))
    expect(addCards.mock.calls.map(([names]) => names)).toEqual([["Arcane Signet"]])
  } finally {
    jest.useRealTimers()
  }
})

function solRingPrintings(
  ...printings: {
    id: string
    set: string
    number: string
    finishes?: string[]
    artist?: string
    artHash?: string
    tcgplayerId?: number
    variant?: string
    faceSignature?: string
  }[]
) {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    printings.map(
      ({
        id,
        set,
        number,
        finishes = ["nonfoil", "foil"],
        artist,
        artHash,
        tcgplayerId,
        variant,
        faceSignature,
      }) => ({
        game: "mtg",
        printingId: id,
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: set,
        setName: set,
        collectorNumber: number,
        rarity: "uncommon",
        finishes,
        artist,
        artHash,
        tcgplayerId,
        faceSignature,
        ...(variant ? { variant } : {}),
      }),
    ),
    "v1",
  )
}

function collectorFrame(collector: string, extra: Partial<CardPhotoText> = {}) {
  act(() =>
    mockOnText?.({
      nativeEvent: {
        width: 960,
        height: 1280,
        lines: [
          { text: "Sol Ring", x: 0, y: 100, width: 100, height: 20, angle: 0, confidence: 1 },
        ],
        bottomLines: [
          { text: collector, x: 0, y: 1100, width: 100, height: 20, angle: 0, confidence: 1 },
        ],
        ...extra,
      },
    }),
  )
}

function collectorOutlinedFrame(collector: string) {
  collectorFrame(collector, {
    cardCorners: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  })
}

function renderPrintingScanner(
  initialSetLock?: string,
  options?: {
    game?: string
    nameIndex?: ReturnType<typeof cardNameIndex>
    into?: React.ComponentProps<typeof CardScanner>["into"]
    sessionTotalCents?: number
  },
) {
  const onScanPrinting = jest.fn()
  const onUpdatePrinting = jest.fn((_id: number, _update: object): boolean => true)
  const onClose = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game={options?.game ?? "mtg"}
        nameIndex={options?.nameIndex ?? nameIndex}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={async (names) => names.map(() => ({}))}
        onScanPrinting={onScanPrinting}
        onUpdatePrinting={onUpdatePrinting}
        editsLanguage
        into={options?.into}
        sessionTotalCents={options?.sessionTotalCents}
        initialSetLock={initialSetLock}
        onClose={onClose}
      />
    </ThemeProvider>,
  )
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
  return { view, onScanPrinting, onUpdatePrinting, onClose }
}

test("a set-only read keeps refining until a collector number pins the printing", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    { id: "tmc-sol-ext", set: "tmc", number: "200" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("200/350 U TMC • EN")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("an old frame's artist line, read after the card was added, refines the printing", async () => {
  solRingPrintings(
    { id: "cmm-sol", set: "cmm", number: "410", artist: "Mike Bierek" },
    { id: "m10-sol", set: "m10", number: "216", artist: "Mark Tedin" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TM & © 1993-2009")
  collectorFrame("TM & © 1993-2009")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "cmm-sol" }),
  )

  collectorFrame("Mark Tedi")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "m10-sol" }),
  )
  catalogDb.clearAll()
})

test("with a set lock, a later artist read refines the printing", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100", artist: "Mike Bierek" },
    { id: "tmc-sol-ext", set: "tmc", number: "200", artist: "Mark Tedin" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner("TMC")
  collectorFrame("EN")
  collectorFrame("EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("Mark Tedi")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("a misread number between frames keeps the artist an earlier frame read", async () => {
  solRingPrintings(
    { id: "cmm-sol", set: "cmm", number: "410", artist: "Mike Bierek" },
    { id: "hop-sol", set: "hop", number: "151", artist: "Mike Bierek" },
    { id: "m10-sol", set: "m10", number: "150", artist: "Mark Tedin" },
    { id: "m11-sol", set: "m11", number: "151", artist: "Mark Tedin" },
  )
  const { onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("Mark Tedin")
  collectorFrame("Mark Tedin")
  collectorFrame("999/999")
  collectorFrame("151/155")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "m11-sol" }),
  )
  catalogDb.clearAll()
})

test("with a set lock, a collector number no printing has still lets a later artist read refine", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100", artist: "Mike Bierek" },
    { id: "tmc-sol-ext", set: "tmc", number: "200", artist: "Mark Tedin" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner("TMC")
  collectorFrame("999/350")
  collectorFrame("999/350")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("Mark Tedi")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("a number read after the artist picks that artist's printing with the number", async () => {
  solRingPrintings(
    { id: "cmm-sol", set: "cmm", number: "410", artist: "Mike Bierek" },
    { id: "hop-sol", set: "hop", number: "151", artist: "Mike Bierek" },
    { id: "m10-sol", set: "m10", number: "150", artist: "Mark Tedin" },
    { id: "m11-sol", set: "m11", number: "151", artist: "Mark Tedin" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("Mark Tedin")
  collectorFrame("Mark Tedin")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "m10-sol" }),
  )

  collectorFrame("151/155")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "m11-sol" }),
  )
  catalogDb.clearAll()
})

test("with a set lock, a later collector number alone refines the printing", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    { id: "tmc-sol-ext", set: "tmc", number: "200" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner("TMC")
  collectorFrame("EN")
  collectorFrame("EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("200/350 U")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("a misread collector number that falls back to another printing still lets a later read refine", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    { id: "tmc-sol-ext", set: "tmc", number: "200" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner("TMC")
  collectorFrame("999/350 U")
  collectorFrame("999/350 U")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("200/350 U")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("a refinement the deck refuses rolls back to the shown printing so a later frame retries", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    { id: "tmc-sol-ext", set: "tmc", number: "200" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  onUpdatePrinting.mockReturnValueOnce(false)
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("200/350 U TMC • EN")
  collectorFrame("", {
    bottomLines: [
      {
        text: "200/350 U TMC * EN",
        x: 0,
        y: 1100,
        width: 100,
        height: 20,
        angle: 0,
        confidence: 1,
        foilStar: true,
      },
    ],
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledTimes(1)

  collectorFrame("200/350 U TMC • EN")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledTimes(2)
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-ext" }),
  )
  catalogDb.clearAll()
})

test("a foil star with no collector number keeps the accepted printing", async () => {
  solRingPrintings(
    { id: "10e-sol", set: "10e", number: "320" },
    { id: "tmc-sol", set: "tmc", number: "59" },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("059/350 U TMC • EN")
  collectorFrame("059/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol" }),
  )

  collectorFrame("", {
    bottomLines: [
      { text: "*", x: 0, y: 1100, width: 10, height: 20, angle: 0, confidence: 1, foilStar: true },
    ],
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil" }),
  )
  catalogDb.clearAll()
})

test("an added card flies from the frame into the readout", async () => {
  jest.useFakeTimers()
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false)
  try {
    const { view } = renderScanner({ singleton: false })
    await act(async () => undefined)
    scan("Sol Ring")
    expect(view.getByTestId("card-scan-flight", { includeHiddenElements: true })).toBeTruthy()
    act(() => jest.advanceTimersByTime(SCAN_FLIGHT_MS))
    expect(view.queryByTestId("card-scan-flight", { includeHiddenElements: true })).toBeNull()
  } finally {
    jest.useRealTimers()
    resetReducedMotionCacheForTests()
  }
})

test("one outlined frame of a single split-card face is not enough to add it", () => {
  const { view } = renderScanner({ singleton: false })
  const outlined = (text: string) =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [{ text, x: 0, y: 0, width: 100, height: 20, angle: 0, confidence: 1 }],
          cardCorners: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
            { x: 0, y: 1 },
          ],
        },
      }),
    )
  outlined("Start")
  expect(view.queryByText("Start // Finish")).toBeNull()
  outlined("Sol Ring")
  expect(view.getByText("Sol Ring")).toBeTruthy()
})

test("blank text frames while the card is still outlined do not unlock a re-add", () => {
  jest.useFakeTimers()
  try {
    const { addCards } = renderScanner({ singleton: false })
    show("Sol Ring")
    show("Sol Ring")
    const outlinedButUnread = {
      width: 960,
      height: 1280,
      lines: [],
      cardCorners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    }
    act(() => mockOnText?.({ nativeEvent: outlinedButUnread }))
    act(() => mockOnText?.({ nativeEvent: outlinedButUnread }))
    show("Sol Ring")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(1_500))
    expect(addCards.mock.calls.flatMap(([names]) => names)).toEqual(["Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("refining to a foil-only printing saves it as foil", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    { id: "tmc-sol-foil", set: "tmc", number: "200", finishes: ["foil"] },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", finish: "nonfoil" }),
  )

  collectorFrame("200/350 U TMC • EN")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-foil", finish: "foil" }),
  )
  catalogDb.clearAll()
})

test.each([
  ["after", false],
  ["before", true],
])(
  "a star on another card's collector strip listed %s this card's does not make it foil",
  (_order, otherFirst) => {
    solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
    const { onScanPrinting } = renderPrintingScanner()
    const own = { text: "TMC • EN", x: 0, y: 1100, width: 100, height: 20, angle: 0, confidence: 1 }
    const other = {
      text: "NCC ★ EN",
      x: 0,
      y: 600,
      width: 100,
      height: 20,
      angle: 0,
      confidence: 1,
    }
    const strips = { bottomLines: otherFirst ? [other, own] : [own, other] }
    collectorFrame("", strips)
    collectorFrame("", strips)
    expect(onScanPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({ printingId: "tmc-sol", finish: "nonfoil" }),
    )
    catalogDb.clearAll()
  },
)

test("clearing the set lock lets a card it rejected be added while still in frame", () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, addCards } = renderScanner({ singleton: false })
  openSetLock(view)
  fireEvent.changeText(view.getByTestId("card-scan-set-lock-input"), "FDN")
  fireEvent.press(view.getAllByText("Done").at(-1)!)
  show("Sol Ring")
  show("Sol Ring")
  expect(view.getByText("Sol Ring isn't in FDN.")).toBeTruthy()

  openSetLock(view)
  fireEvent.press(view.getByText("Clear set lock"))
  jest.useFakeTimers()
  try {
    show("Sol Ring")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(1_500))
    expect(addCards.mock.calls.flatMap(([names]) => names)).toEqual(["Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
  catalogDb.clearAll()
})

const nameOutOfFrameStar = {
  lines: [
    {
      text: "Legendary Artifact Creature",
      x: 0,
      y: 100,
      width: 100,
      height: 20,
      angle: 0,
      confidence: 1,
    },
  ],
  bottomLines: [
    { text: "100/350 U", x: 0, y: 1080, width: 100, height: 20, angle: 0, confidence: 1 },
    {
      text: "TMC * EN",
      x: 0,
      y: 1100,
      width: 100,
      height: 20,
      angle: 0,
      confidence: 1,
      foilStar: true,
    },
  ],
}

test("a foil star seen while the name is out of frame upgrades the card its collector number pins", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(expect.objectContaining({ finish: "nonfoil" }))

  collectorFrame("", nameOutOfFrameStar)
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil" }),
  )
  catalogDb.clearAll()
})

test("an upside-down face signature refines the base printing when the art hash is absent", async () => {
  const cells = Array.from({ length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS }, (_, i) => {
    const row = Math.floor(i / FACE_SIGNATURE_COLS)
    const col = i % FACE_SIGNATURE_COLS
    return 64 + col * 4 + row * 2
  })
  const stampedCells = cells.map((value, i) => {
    const row = Math.floor(i / FACE_SIGNATURE_COLS)
    const col = i % FACE_SIGNATURE_COLS
    return row >= 13 && row <= 18 && col >= 16 && col <= 21 ? Math.max(0, value - 80) : value
  })
  const descriptors = buildFaceSignatureDescriptors([cells, stampedCells])
  const liveCells = new Array<number>(stampedCells.length)
  for (let row = 0; row < FACE_SIGNATURE_ROWS; row += 1) {
    for (let col = 0; col < FACE_SIGNATURE_COLS; col += 1) {
      liveCells[row * FACE_SIGNATURE_COLS + col] =
        stampedCells[
          (FACE_SIGNATURE_ROWS - 1 - row) * FACE_SIGNATURE_COLS + (FACE_SIGNATURE_COLS - 1 - col)
        ] ?? 0
    }
  }
  const liveSignature = liveCells.map((value) => value.toString(16).padStart(2, "0")).join("")
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "pokemon",
    [
      {
        game: "pokemon",
        printingId: "sv06-012",
        cardId: "sv06-012",
        name: "Phantump",
        nameNormalized: "phantump",
        setCode: "twm",
        collectorNumber: "012/167",
        finishes: ["nonfoil"],
        faceSignature: descriptors[0],
      },
      {
        game: "pokemon",
        printingId: "tcg:570363",
        cardId: "tcg:570363",
        name: "Phantump",
        nameNormalized: "phantump",
        setCode: "twm",
        collectorNumber: "012/167",
        finishes: ["nonfoil"],
        variant: "Trick or Trade 2024",
        faceSignature: descriptors[1],
      },
    ],
    "v1",
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner(undefined, {
    game: "pokemon",
    nameIndex: cardNameIndex(["Phantump"]),
  })
  const frame = (extra: Partial<CardPhotoText> = {}) =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [
            { text: "Phantump", x: 0, y: 100, width: 100, height: 20, angle: 0, confidence: 1 },
          ],
          bottomLines: [
            { text: "012/167", x: 0, y: 1100, width: 100, height: 20, angle: 0, confidence: 1 },
          ],
          ...extra,
        },
      }),
    )
  frame()
  frame()
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "sv06-012" }),
  )
  frame({
    signature: liveSignature,
    signatureCols: FACE_SIGNATURE_COLS,
    signatureRows: FACE_SIGNATURE_ROWS,
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tcg:570363" }),
  )
  catalogDb.clearAll()
})

function withMagicFaceSignatures() {
  jest.spyOn(capabilities, "systemCommerceCapabilities").mockImplementation((game) => ({
    ...capabilities.SYSTEM_COMMERCE_CAPABILITIES[game as capabilities.CollectionGame],
    faceSignatures: true,
  }))
}

afterEach(() => jest.restoreAllMocks())

test("a later signature match overrides an earlier art-hash selection of a sibling", async () => {
  withMagicFaceSignatures()
  const liveSignature = Array.from(
    { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
    () => "64",
  ).join("")
  solRingPrintings(
    {
      id: "tmc-base",
      set: "tmc",
      number: "100",
      artHash: "0000000000000000",
      tcgplayerId: 1,
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    },
    {
      id: "tmc-stamp",
      set: "tmc",
      number: "100",
      artHash: "0000000000000003",
      tcgplayerId: 2,
      finishes: ["nonfoil"],
      variant: "Stamp",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN", { artHash: "0000000000000000" })
  collectorFrame("100/350 U TMC • EN", { artHash: "0000000000000000" })
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-base" }),
  )
  collectorFrame("100/350 U TMC • EN", {
    artHash: "0000000000000000",
    signature: liveSignature,
    signatureCols: FACE_SIGNATURE_COLS,
    signatureRows: FACE_SIGNATURE_ROWS,
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-stamp" }),
  )
  catalogDb.clearAll()
})

test("an art-hash-only frame cannot replace a printing accepted by signature", async () => {
  withMagicFaceSignatures()
  const liveSignature = Array.from(
    { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
    () => "64",
  ).join("")
  solRingPrintings(
    {
      id: "tmc-base",
      set: "tmc",
      number: "100",
      artHash: "0000000000000000",
      tcgplayerId: 1,
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    },
    {
      id: "tmc-stamp",
      set: "tmc",
      number: "100",
      artHash: "0000000000000003",
      tcgplayerId: 2,
      finishes: ["nonfoil"],
      variant: "Stamp",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN", {
    artHash: "0000000000000000",
    signature: liveSignature,
    signatureCols: FACE_SIGNATURE_COLS,
    signatureRows: FACE_SIGNATURE_ROWS,
  })
  collectorFrame("100/350 U TMC • EN", {
    artHash: "0000000000000000",
    signature: liveSignature,
    signatureCols: FACE_SIGNATURE_COLS,
    signatureRows: FACE_SIGNATURE_ROWS,
  })
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-stamp" }),
  )
  collectorFrame("100/350 U TMC • EN", { artHash: "0000000000000000" })
  await act(async () => {})
  expect(onUpdatePrinting).not.toHaveBeenCalled()
  catalogDb.clearAll()
})

test("a later art hash replaces the same-code printing accepted first", async () => {
  solRingPrintings(
    {
      id: "tmc-base",
      set: "tmc",
      number: "100",
      artHash: "0000000000000000",
      tcgplayerId: 1,
      finishes: ["nonfoil"],
    },
    {
      id: "tmc-alt",
      set: "tmc",
      number: "100",
      artHash: "0000000000000003",
      finishes: ["nonfoil", "foil"],
    },
  )
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-base" }),
  )

  collectorFrame("100/350 U TMC • EN", { artHash: "0000000000000003" })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-alt" }),
  )

  collectorFrame("100/350 U TMC • EN", { artHash: "0000000000000001" })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-alt" }),
  )

  collectorFrame("100/350 U TMC • EN", {
    artHash: "0000000000000001",
    bottomLines: [
      {
        text: "100/350 U TMC * EN",
        x: 0,
        y: 1100,
        width: 100,
        height: 20,
        angle: 0,
        confidence: 1,
        foilStar: true,
      },
    ],
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-alt", finish: "foil" }),
  )
  catalogDb.clearAll()
})

test("a foil star seen just before the name is read makes the add foil", () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { onScanPrinting } = renderPrintingScanner()
  collectorFrame("", nameOutOfFrameStar)
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil" }),
  )
  catalogDb.clearAll()
})

test("+1 on the bar adds the card just scanned again with no card in view", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  jest.useFakeTimers()
  try {
    scan("Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-bar-add"))
  } finally {
    jest.useRealTimers()
  }
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Sol Ring", "Sol Ring"])
})

test("a Commander deck offers no +1 for a card it already holds", async () => {
  const { view } = renderScanner({ singleton: true })
  scan("Sol Ring")
  await act(async () => {})
  expect(view.getByTestId("card-scan-bar-wrong")).toBeTruthy()
  expect(view.queryByTestId("card-scan-bar-add")).toBeNull()
})

test("the bar's finish and language change only the card just scanned", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", finish: "nonfoil" }),
  )

  fireEvent.press(view.getByTestId("card-scan-bar-finish"))
  expect(view.getByTestId("card-scan-finish-sheet")).toBeTruthy()
  await act(async () => fireEvent.press(view.getByTestId("deck-action-foil")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil", language: "en" }),
  )

  fireEvent.press(view.getByTestId("card-scan-bar-language"))
  await act(async () => fireEvent.press(view.getByTestId("card-scan-language-ja")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ finish: "foil", language: "ja" }),
  )
  expect(view.getByText("JA")).toBeTruthy()
  catalogDb.clearAll()
})

test("one weak language read does not lock a card to that language", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • DE")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", language: "en" }),
  )
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  await act(async () => {})
  expect(onUpdatePrinting).not.toHaveBeenCalled()
  catalogDb.clearAll()
})

test("a later clean language read corrects an accepted non-English language", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • DE")
  collectorFrame("TMC • DE")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", language: "de" }),
  )
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", language: "en" }),
  )
  expect(view.getByText("EN")).toBeTruthy()
  catalogDb.clearAll()
})

test("a finish upgrade after a pending language correction still saves the corrected language", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", language: "en" }),
  )
  collectorFrame("TMC • DE")
  collectorFrame("TMC • DE")
  collectorFrame("", {
    bottomLines: [
      {
        text: "TMC ★ DE",
        x: 0,
        y: 1100,
        width: 100,
        height: 20,
        angle: 0,
        confidence: 1,
        foilStar: true,
      },
    ],
  })
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledTimes(1)
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil", language: "de" }),
  )
  expect(within(view.getByTestId("card-scan-bar-finish")).getByText("Foil")).toBeTruthy()
  catalogDb.clearAll()
})

test("a language correction after a pending finish upgrade keeps the finish in the row", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("TMC • EN")
  collectorFrame("TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", language: "en" }),
  )
  collectorFrame("", {
    bottomLines: [
      {
        text: "TMC ★ EN",
        x: 0,
        y: 1100,
        width: 100,
        height: 20,
        angle: 0,
        confidence: 1,
        foilStar: true,
      },
    ],
  })
  collectorFrame("TMC • DE")
  collectorFrame("TMC • DE")
  await act(async () => {})
  expect(onUpdatePrinting).toHaveBeenCalledTimes(1)
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil", language: "de" }),
  )
  expect(within(view.getByTestId("card-scan-bar-finish")).getByText("Foil")).toBeTruthy()
  catalogDb.clearAll()
})

test("a caller without update support waits for a non-English language to agree", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, addCards } = renderScanner({ singleton: false })
  collectorOutlinedFrame("TMC • JA")
  expect(addCards).not.toHaveBeenCalled()
  collectorOutlinedFrame("TMC • JA")
  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Sol Ring"],
    [expect.objectContaining({ printingId: "tmc-sol", language: "ja" })],
  )
  catalogDb.clearAll()
})

test("a caller without update support is not stuck after a weak foreign read and a frame with no language", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, addCards } = renderScanner({ singleton: false })
  collectorOutlinedFrame("TMC • JA")
  expect(addCards).not.toHaveBeenCalled()
  collectorOutlinedFrame("")
  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Sol Ring"],
    [expect.objectContaining({ printingId: "tmc-sol", language: "en" })],
  )
  catalogDb.clearAll()
})

test("a caller without update support still adds an outlined English card on the first frame", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
  const { view, addCards } = renderScanner({ singleton: false })
  collectorOutlinedFrame("TMC • EN")
  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Sol Ring"],
    [expect.objectContaining({ printingId: "tmc-sol", language: "en" })],
  )
  catalogDb.clearAll()
})

test("+1 on a held foreign card keeps its agreed language while it stays in frame", async () => {
  jest.useFakeTimers()
  try {
    solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
    const { view, onScanPrinting } = renderPrintingScanner()
    collectorFrame("TMC • DE")
    collectorFrame("TMC • DE")
    expect(onScanPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({ printingId: "tmc-sol", language: "de" }),
    )
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    collectorOutlinedFrame("TMC • DE")
    expect(onScanPrinting).toHaveBeenCalledTimes(2)
    expect(onScanPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({ printingId: "tmc-sol", language: "de" }),
    )
  } finally {
    jest.useRealTimers()
    catalogDb.clearAll()
  }
})

test("the bar's finish dropdown lists stamped siblings and labels them by variant", async () => {
  solRingPrintings(
    { id: "tmc-sol", set: "tmc", number: "100" },
    {
      id: "tmc-sol-prerelease",
      set: "tmc",
      number: "100",
      finishes: ["nonfoil"],
      variant: "Prerelease",
    },
  )
  const { view, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(view.getByTestId("card-scan-bar-finish")).toBeTruthy()

  fireEvent.press(view.getByTestId("card-scan-bar-finish"))
  expect(view.getByTestId("card-scan-finish-sheet")).toBeTruthy()
  await act(async () => fireEvent.press(view.getByTestId("deck-action-foil")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil" }),
  )
  fireEvent.press(view.getByTestId("card-scan-bar-finish"))
  await act(async () => fireEvent.press(view.getByTestId("deck-action-variant:prerelease")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol-prerelease", finish: "nonfoil" }),
  )
  expect(view.getByText("Prerelease")).toBeTruthy()
  catalogDb.clearAll()
})

test("a printing sold nonfoil and in a foil treatment shows the treatment only on its foil copy", async () => {
  solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100", variant: "Surge Foil" })
  const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
  collectorFrame("100/350 U TMC • EN")
  collectorFrame("100/350 U TMC • EN")
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "tmc-sol", finish: "nonfoil" }),
  )
  const chip = () => view.getByTestId("card-scan-bar-finish")
  expect(within(chip()).getByText("Nonfoil")).toBeTruthy()

  fireEvent.press(chip())
  await act(async () => fireEvent.press(view.getByTestId("deck-action-variant:surge foil")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "foil" }),
  )
  expect(within(chip()).getByText("Surge Foil")).toBeTruthy()

  fireEvent.press(chip())
  await act(async () => fireEvent.press(view.getByTestId("deck-action-nonfoil")))
  expect(onUpdatePrinting).toHaveBeenLastCalledWith(
    expect.any(Number),
    expect.objectContaining({ printingId: "tmc-sol", finish: "nonfoil" }),
  )
  expect(within(chip()).getByText("Nonfoil")).toBeTruthy()
  catalogDb.clearAll()
})

test("a held card fixed with Wrong card is not added again when it reads right", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  show("Arcane Signet", "Sol Ring")
  show("Arcane Signet", "Sol Ring")
  fireEvent.press(view.getByText("Wrong card"))
  await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
  show("Arcane Signet")
  show("Arcane Signet")
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Arcane Signet"])
})

test("after Wrong card, the old misread still means the held card, and a tap adds another of it", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    fireEvent.press(view.getByText("Wrong card"))
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    show("Sol Ring")
    show("Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    show("Sol Ring")
    show("Sol Ring")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Arcane Signet", "Arcane Signet"])
  } finally {
    jest.useRealTimers()
  }
})

test("fixing an older card from the review list leaves the held card alone", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    show()
    show()
    show()
    show()
    show("Sol Ring")
    show("Sol Ring")
    fireEvent.press(view.getByTestId("card-scan-review"))
    openReviewWrongCard(view, 1)
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-add-another"))
    show("Sol Ring")
    show("Sol Ring")
    await finish(view)
    expect([...addCards.mock.calls.flat(2)].sort()).toEqual([
      "Arcane Signet",
      "Sol Ring",
      "Sol Ring",
    ])
  } finally {
    jest.useRealTimers()
  }
})

test("a different card taking the frame ends a Wrong card fix", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Forest")
    show("Forest")
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    fireEvent.press(view.getByText("Wrong card"))
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    show("Forest")
    show("Forest")
    act(() => jest.advanceTimersByTime(5_000))
    show("Sol Ring")
    show("Sol Ring")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Forest", "Arcane Signet", "Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("a misread card brought back while still cooling down can be fixed as the held card", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  show("Arcane Signet", "Sol Ring")
  show("Arcane Signet", "Sol Ring")
  show("Forest")
  show("Forest")
  show("Arcane Signet", "Sol Ring")
  show("Arcane Signet", "Sol Ring")
  fireEvent.press(view.getByTestId("card-scan-review"))
  openReviewWrongCard(view, 1)
  await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
  fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
  show("Arcane Signet")
  show("Arcane Signet")
  await finish(view)
  expect([...addCards.mock.calls.flat(2)].sort()).toEqual(["Arcane Signet", "Forest"])
})

test("a +1 copy does not stop a Wrong card fix of the card still in view", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-bar-add"))
    fireEvent.press(view.getByTestId("card-scan-review"))
    openReviewWrongCard(view, 1)
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
    show("Arcane Signet")
    show("Arcane Signet")
    await finish(view)
    expect([...addCards.mock.calls.flat(2)].sort()).toEqual(["Arcane Signet", "Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("a card back in frame after a +1 is its first scan, so fixing that row holds", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    act(() => jest.advanceTimersByTime(400))
    fireEvent.press(view.getByTestId("card-scan-bar-add"))
    show("Forest")
    show("Forest")
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    fireEvent.press(view.getByTestId("card-scan-review"))
    openReviewWrongCard(view, 2)
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
    show("Arcane Signet")
    show("Arcane Signet")
    await finish(view)
    expect([...addCards.mock.calls.flat(2)].sort()).toEqual(["Arcane Signet", "Forest", "Sol Ring"])
  } finally {
    jest.useRealTimers()
  }
})

test("a fix still waiting on its add leaves a new card read after a blank frame alone", async () => {
  jest.useFakeTimers()
  try {
    const slow = slowAdds()
    const addCards = jest.fn(slow.addCards)
    const { view } = renderScanner({ singleton: false, addCards })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    act(() => jest.advanceTimersByTime(1500))
    fireEvent.press(view.getByText("Wrong card"))
    fireEvent.press(view.getByText("Arcane Signet"))
    show()
    show()
    show()
    show()
    show("Forest", "Arcane Signet")
    show("Forest", "Arcane Signet")
    await slow.land()
    fireEvent.press(view.getByTestId("card-scan-review"))
    openReviewWrongCard(view, 1)
    await act(async () => fireEvent.press(view.getByText("Forest")))
    fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
    show("Forest")
    show("Forest")
    fireEvent.press(view.getByText("Done"))
    await slow.land()
    expect(addCards.mock.calls.flat(2).filter((name) => name === "Forest")).toHaveLength(1)
  } finally {
    jest.useRealTimers()
  }
})

test("fixing an older row to the name in frame leaves the card in frame its own scan", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  show("Arcane Signet", "Sol Ring")
  show("Arcane Signet", "Sol Ring")
  show()
  show()
  show()
  show()
  show("Forest", "Arcane Signet")
  show("Forest", "Arcane Signet")
  fireEvent.press(view.getByTestId("card-scan-review"))
  openReviewWrongCard(view, 1)
  await act(async () => fireEvent.press(view.getAllByText("Arcane Signet").at(-1)!))
  fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
  show("Sol Ring")
  show("Sol Ring")
  show("Forest", "Arcane Signet")
  show("Forest", "Arcane Signet")
  fireEvent.press(view.getByTestId("card-scan-review"))
  openReviewWrongCard(view, 2)
  await act(async () => fireEvent.press(view.getByText("Forest")))
  fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
  show("Forest")
  show("Forest")
  await finish(view)
  expect([...addCards.mock.calls.flat(2)].sort()).toEqual(["Arcane Signet", "Forest", "Sol Ring"])
})

test("tells native to skip face signatures for systems without them", () => {
  renderScanner({ singleton: false })
  expect(mockCameraProps.faceSignatures).toBe(false)
})

test("tells native to compute face signatures for systems with them", () => {
  renderScanner({ singleton: false, game: "pokemon" })
  expect(mockCameraProps.faceSignatures).toBe(true)
})

test("enables native energy symbol sampling only for the Pokémon scan profile", () => {
  renderScanner({ singleton: false, game: "mtg" })
  expect(mockCameraProps.energySymbols).toBe(false)
  renderScanner({ singleton: false, game: "pokemon" })
  expect(mockCameraProps.energySymbols).toBe(true)
})

test("passes collector languages to native camera and cycles multi-level torch", () => {
  const { view } = renderScanner({ singleton: false })
  expect(mockCameraProps.foilLanguages).toContain("PH")
  expect(mockCameraProps.foilLanguages).toContain("QYA")
  expect(mockCameraProps.ocrBands).toEqual(scanOcrBands(cardScanSpec("magic"), Platform.OS))
  expect(mockCameraProps.cardAspect).toBeCloseTo(63 / 88)
  expect(view.queryByTestId("card-scan-zoom")).toBeNull()

  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(1)
  expect(mockCameraProps.torch).toBe(true)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(0)
  expect(mockCameraProps.torch).toBe(false)

  act(() =>
    mockOnCapabilities?.({
      nativeEvent: {
        minZoom: 0.5,
        maxZoom: 5,
        zoomPresets: [1, 2, 3],
        hasTorch: true,
        torchLevels: 4,
      },
    }),
  )
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(0.2)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(0.5)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(1)
  fireEvent.press(view.getByTestId("card-scan-torch"))
  expect(mockCameraProps.torchLevel).toBe(0)

  expect(view.getByTestId("card-scan-zoom")).toBeTruthy()
  fireEvent.press(view.getByTestId("card-scan-zoom-2"))
  expect(mockCameraProps.zoom).toBe(2)
  fireEvent.press(view.getByTestId("card-scan-zoom-3"))
  expect(mockCameraProps.zoom).toBe(3)
  fireEvent.press(view.getByTestId("card-scan-zoom-1"))
  expect(mockCameraProps.zoom).toBe(1)
})

test("scans cards with numbers in their title like Earth, Sector 001", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  show("Earth, Sector 001")
  show("Earth, Sector 001")
  await finish(view)
  expect(addCards.mock.calls.flat(2)).toEqual(["Earth, Sector 001"])
})

test("skips tokens whose title matches a real card", async () => {
  const { view, addCards } = renderScanner({ singleton: false })
  act(() => {
    const tokenPhoto = {
      width: 960,
      height: 1280,
      lines: [
        {
          text: "Sicarian Infiltrator",
          x: 0,
          y: 0,
          width: 100,
          height: 20,
          angle: 0,
          confidence: 1,
        },
      ],
      bottomLines: [
        { text: "008/023 T", x: 0, y: 900, width: 100, height: 20, angle: 0, confidence: 1 },
        {
          text: "40K • EN XAVIER RIBEIRO",
          x: 0,
          y: 920,
          width: 100,
          height: 20,
          angle: 0,
          confidence: 1,
        },
      ],
    }
    mockOnText?.({ nativeEvent: tokenPhoto })
    mockOnText?.({ nativeEvent: tokenPhoto })
  })
  await finish(view)
  expect(addCards).not.toHaveBeenCalled()
})

test("falls back to set and collector number when the title is non-Latin", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "neo-plains-294",
        cardId: "ora-plains",
        name: "Plains",
        nameNormalized: "plains",
        setCode: "neo",
        collectorNumber: "294",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v1",
  )
  const { view, addCards } = renderScanner({ singleton: false })
  const jpPlains = {
    width: 960,
    height: 1280,
    lines: [],
    bottomLines: [
      { text: "294/302 L", x: 0, y: 900, width: 100, height: 20, angle: 0, confidence: 1 },
      { text: "NEO • JP TOMOHITO", x: 0, y: 920, width: 100, height: 20, angle: 0, confidence: 1 },
    ],
  }
  act(() => {
    mockOnText?.({ nativeEvent: jpPlains })
    mockOnText?.({ nativeEvent: jpPlains })
  })
  await finish(view)
  expect(addCards).toHaveBeenCalledWith(
    ["Plains"],
    [
      expect.objectContaining({
        printingId: "neo-plains-294",
        setCode: "neo",
        collectorNumber: "294",
        language: "jp",
      }),
    ],
  )
  catalogDb.clearAll()
})

test("keeps peeking card cooldown warm and ignores brief 2-frame hand passes", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    show("Warp Core")
    show("Warp Core")
    show()
    show()
    show("Warp Core")
    show("Warp Core")
    show("Warp Core", "Isolinear Processor")
    show("Warp Core", "Isolinear Processor")
    act(() => jest.advanceTimersByTime(3_000))
    show("Warp Core", "Isolinear Processor")
    act(() => jest.advanceTimersByTime(3_000))
    show("Warp Core")
    show("Warp Core")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Warp Core", "Isolinear Processor"])
  } finally {
    jest.useRealTimers()
  }
})

test("accepts an outlined second copy after another card and shows the paused same-card pill", async () => {
  jest.useFakeTimers()
  try {
    const { view, addCards } = renderScanner({ singleton: false })
    const outlined = (text: string) =>
      act(() =>
        mockOnText?.({
          nativeEvent: {
            width: 960,
            height: 1280,
            lines: [{ text, x: 0, y: 0, width: 100, height: 20, angle: 0, confidence: 1 }],
            cardCorners: [
              { x: 100, y: 100 },
              { x: 800, y: 100 },
              { x: 800, y: 1100 },
              { x: 100, y: 1100 },
            ],
          },
        }),
      )
    outlined("Warp Core")
    expect(view.getByTestId("card-scan-same-pill")).toBeTruthy()
    outlined("Isolinear Processor")
    outlined("Warp Core")
    await act(async () => jest.advanceTimersByTime(1_500))
    expect(addCards.mock.calls.flat(2)).toEqual(["Warp Core", "Isolinear Processor"])
    outlined("Warp Core")
    await finish(view)
    expect(addCards.mock.calls.flat(2)).toEqual(["Warp Core", "Isolinear Processor", "Warp Core"])
  } finally {
    jest.useRealTimers()
  }
})

test("reconcileReadWithHint promotes foil-dropped base names via collector ratio and falls back to unique ratio or passcode", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "pokemon",
    [
      {
        game: "pokemon",
        printingId: "em-4",
        cardId: "em-4",
        name: "Gardevoir",
        nameNormalized: "gardevoir",
        setCode: "em",
        collectorNumber: "4/106",
        finishes: ["nonfoil"],
      },
      {
        game: "pokemon",
        printingId: "bw1-112",
        cardId: "bw1-112",
        name: "Metal Energy",
        nameNormalized: "metal energy",
        setCode: "blw",
        collectorNumber: "112/114",
        finishes: ["nonfoil"],
      },
      {
        game: "pokemon",
        printingId: "xy11-112",
        cardId: "xy11-112",
        name: "M Gardevoir EX",
        nameNormalized: "m gardevoir ex",
        setCode: "sts",
        collectorNumber: "112/114",
        finishes: ["foil"],
      },
      {
        game: "pokemon",
        printingId: "sv04.5-025",
        cardId: "sv04.5-025",
        name: "Natu",
        nameNormalized: "natu",
        setCode: "paf",
        collectorNumber: "025/91",
        finishes: ["nonfoil"],
      },
      {
        game: "pokemon",
        printingId: "swsh2-139",
        cardId: "swsh2-139",
        name: "Zacian",
        nameNormalized: "zacian",
        setCode: "rcl",
        collectorNumber: "139/192",
        finishes: ["nonfoil", "reverse_holo"],
      },
      {
        game: "pokemon",
        printingId: "svp-193",
        cardId: "svp-193",
        name: "Hop's Zacian ex",
        nameNormalized: "hops zacian ex",
        setCode: "svp",
        collectorNumber: "193/225",
        finishes: ["foil"],
      },
      {
        game: "pokemon",
        printingId: "svp-198",
        cardId: "svp-198",
        name: "Zacian ex",
        nameNormalized: "zacian ex",
        setCode: "svp",
        collectorNumber: "198/225",
        finishes: ["foil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrintings(
    "ygo",
    [
      {
        game: "ygo",
        printingId: "tcg:687136",
        cardId: "66975205",
        name: "Yummyusment☆Mignon",
        nameNormalized: "yummyusment☆mignon",
        setCode: "ra05",
        collectorNumber: "RA05-EN073",
        finishes: ["first_ed"],
      },
    ],
    "v1",
  )

  expect(
    reconcileReadWithHint(
      "pokemon",
      { name: "Gardevoir", similarity: 1 },
      { collectorNumber: "112", collectorDenominator: "114" },
    ),
  ).toEqual({
    read: { name: "M Gardevoir EX", similarity: 0.99 },
    usedCollectorFallback: true,
  })
  expect(
    reconcileReadWithHint("pokemon", undefined, {
      collectorNumber: "25",
      collectorDenominator: "91",
    }),
  ).toEqual({
    read: { name: "Natu", similarity: 0.99 },
    usedCollectorFallback: true,
  })
  expect(
    reconcileReadWithHint("pokemon", { name: "Zacian", similarity: 1 }, { ruleBoxSuffix: "ex" }),
  ).toEqual({
    read: { name: "Zacian ex", similarity: 0.99 },
    usedCollectorFallback: true,
  })
  expect(
    reconcileReadWithHint("pokemon", { name: "Zacian", similarity: 1 }, { setCode: "svp" }),
  ).toEqual({
    read: { name: "Zacian ex", similarity: 0.99 },
    usedCollectorFallback: true,
  })
  expect(reconcileReadWithHint("ygo", undefined, { passcode: "66975205" })).toEqual({
    read: { name: "Yummyusment☆Mignon", similarity: 0.99 },
    usedCollectorFallback: true,
  })
  catalogDb.clearAll()
})

test("holding a Pokémon card while bottom-strip OCR flickers on and off adds the strip's printing once", async () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "pokemon",
    [
      {
        game: "pokemon",
        printingId: "sm12-78",
        cardId: "sm12-78",
        name: "Natu",
        nameNormalized: "natu",
        setCode: "cec",
        collectorNumber: "78/236",
        finishes: ["nonfoil"],
      },
      {
        game: "pokemon",
        printingId: "sv04.5-025",
        cardId: "sv04.5-025",
        name: "Natu",
        nameNormalized: "natu",
        setCode: "paf",
        collectorNumber: "025/91",
        finishes: ["nonfoil"],
      },
      {
        game: "pokemon",
        printingId: "swsh2-139",
        cardId: "swsh2-139",
        name: "Zacian",
        nameNormalized: "zacian",
        setCode: "rcl",
        collectorNumber: "139/192",
        finishes: ["nonfoil", "reverse_holo"],
      },
      {
        game: "pokemon",
        printingId: "svp-193",
        cardId: "svp-193",
        name: "Hop's Zacian ex",
        nameNormalized: "hops zacian ex",
        setCode: "svp",
        collectorNumber: "193/225",
        finishes: ["foil"],
      },
      {
        game: "pokemon",
        printingId: "svp-198",
        cardId: "svp-198",
        name: "Zacian ex",
        nameNormalized: "zacian ex",
        setCode: "svp",
        collectorNumber: "198/225",
        finishes: ["foil"],
      },
    ],
    "v1",
  )
  const onScanPrinting = jest.fn()
  const onUpdatePrinting = jest.fn()
  const view = render(
    <ThemeProvider>
      <CardScanner
        game="pokemon"
        nameIndex={cardNameIndex(["Natu"])}
        singleton={false}
        copiesInDeck={() => 0}
        addCards={jest.fn(async () => [])}
        onScanPrinting={onScanPrinting}
        onUpdatePrinting={onUpdatePrinting}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
  const frame = (bottomText?: string) =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [
            { text: "BASIC Natu", x: 100, y: 120, width: 200, height: 30, angle: 0, confidence: 1 },
          ],
          ...(bottomText
            ? {
                bottomLines: [
                  {
                    text: bottomText,
                    x: 100,
                    y: 1050,
                    width: 250,
                    height: 24,
                    angle: 0,
                    confidence: 1,
                  },
                ],
              }
            : {}),
          cardCorners: [
            { x: 100, y: 100 },
            { x: 800, y: 100 },
            { x: 800, y: 1100 },
            { x: 100, y: 1100 },
          ],
        },
      }),
    )

  frame()
  frame()
  expect(onScanPrinting).not.toHaveBeenCalled()

  frame("PAF EN 025/091")
  await act(async () => {})
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  expect(onScanPrinting).toHaveBeenLastCalledWith(
    expect.objectContaining({ printingId: "sv04.5-025" }),
  )

  frame()
  frame("PAF EN 025/091")
  frame()
  expect(onScanPrinting).toHaveBeenCalledTimes(1)
  expect(onUpdatePrinting).not.toHaveBeenCalled()
  catalogDb.clearAll()
})

test("switching the scan system keeps the scanner modal presented", () => {
  function Scanner() {
    const [game, setGame] = useState("mtg")
    return (
      <ThemeProvider initialContext="dark">
        <CardScanner
          game={game}
          onGameChange={setGame}
          nameIndex={nameIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    )
  }
  const view = render(<Scanner />)
  const scannerModal = () =>
    view.UNSAFE_getAllByType(Modal).find((modal) => modal.props.animationType === "slide")
  const before = scannerModal()

  fireEvent.press(view.getByTestId("card-scan-system"))
  fireEvent.press(view.getByText("One Piece"))

  expect(within(view.getByTestId("card-scan-system")).getByText("One Piece")).toBeTruthy()
  expect(scannerModal()).toBe(before)
  expect(scannerModal()?.props.visible).toBe(true)
})

describe("scan error telemetry", () => {
  const errors = () =>
    jest
      .mocked(captureAnalytics)
      .mock.calls.filter(([event]) => event === "card_scan_error")
      .map(([, properties]) => properties)

  beforeEach(() => jest.mocked(captureAnalytics).mockClear())
  afterEach(() => catalogDb.clearAll())

  test("reports a Wrong card replacement with the scanned and corrected printings", async () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "tmc-sol",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "tmc",
          collectorNumber: "100",
          finishes: ["nonfoil", "foil"],
        },
        {
          game: "mtg",
          printingId: "arc-signet",
          cardId: "arc-signet",
          name: "Arcane Signet",
          nameNormalized: "arcane signet",
          setCode: "arc",
          collectorNumber: "001",
          finishes: ["nonfoil", "foil"],
        },
      ],
      "v1",
    )
    const { view } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    fireEvent.press(view.getByText("Wrong card"))
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    expect(errors()).toEqual([
      expect.objectContaining({
        system: "mtg",
        kind: "wrong_card",
        scanned_printing_id: "tmc-sol",
        corrected_printing_id: "arc-signet",
        finish: "nonfoil",
        language: "en",
      }),
    ])
  })

  test("reports printing, finish, and language corrections from the readout", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      { id: "m10-sol", set: "m10", number: "216" },
    )
    const { view } = renderPrintingScanner()
    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")
    fireEvent.press(view.getByTestId("card-scan-preview"))
    fireEvent.press(view.getByTestId("printing-option-m10-sol"))
    await act(async () => fireEvent.press(view.getByTestId("printing-picker-confirm")))
    expect(errors().at(-1)).toEqual(
      expect.objectContaining({
        kind: "printing",
        scanned_printing_id: "tmc-sol",
        corrected_printing_id: "m10-sol",
      }),
    )
    fireEvent.press(view.getByTestId("card-scan-bar-finish"))
    await act(async () => fireEvent.press(view.getByTestId("deck-action-foil")))
    expect(errors().at(-1)).toEqual(
      expect.objectContaining({ kind: "finish", scanned_printing_id: "m10-sol" }),
    )
    fireEvent.press(view.getByTestId("card-scan-bar-finish"))
    await act(async () => fireEvent.press(view.getByTestId("deck-action-nonfoil")))
    expect(errors()).toHaveLength(2)
    fireEvent.press(view.getByTestId("card-scan-bar-language"))
    await act(async () => fireEvent.press(view.getByTestId("card-scan-language-ja")))
    expect(errors().at(-1)).toEqual(
      expect.objectContaining({ kind: "language", scanned_printing_id: "m10-sol" }),
    )
  })
})

describe("printing certainty counts on Done", () => {
  const completed = () =>
    jest
      .mocked(captureAnalytics)
      .mock.calls.findLast(([event]) => event === "card_scan_completed")?.[1]

  beforeEach(() => jest.mocked(captureAnalytics).mockClear())
  afterEach(() => catalogDb.clearAll())

  test("a stamped sibling read by its code would prompt, and picking it on the bar counts as a prompted edit", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      {
        id: "tmc-sol-pre",
        set: "tmc",
        number: "100",
        finishes: ["nonfoil"],
        variant: "Prerelease",
      },
    )
    const { view } = renderPrintingScanner()
    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")
    fireEvent.press(view.getByTestId("card-scan-bar-finish"))
    await act(async () => fireEvent.press(view.getByTestId("deck-action-variant:prerelease")))
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({
        system: "mtg",
        camera_add_count: 1,
        card_confirmed_count: 1,
        printing_prompt_count: 1,
        printing_auto_refined_count: 0,
        printing_prompt_edited_count: 1,
        printing_unprompted_edited_count: 0,
      }),
    )
  })

  test("a set-only read that a later collector number pins counts once as auto-refined", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      { id: "tmc-sol-ext", set: "tmc", number: "200" },
    )
    const { view } = renderPrintingScanner()
    collectorFrame("TMC • EN")
    collectorFrame("TMC • EN")
    for (let frame = 0; frame < 3; frame++) collectorFrame("200/350 U TMC • EN")
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({
        camera_add_count: 1,
        card_confirmed_count: 1,
        printing_prompt_count: 0,
        printing_auto_refined_count: 1,
      }),
    )
  })

  test("a held frame whose art refutes its code does not clear a would-prompt", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100", artHash: "0000000000000000" },
      { id: "tmc-sol-ext", set: "tmc", number: "200", artHash: "0000000000000000" },
    )
    const { view } = renderPrintingScanner()
    collectorFrame("TMC • EN")
    collectorFrame("TMC • EN")
    collectorFrame("200/350 U TMC • EN", { artHash: "ffffffffffffffff" })
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({ printing_prompt_count: 1, printing_auto_refined_count: 0 }),
    )
  })

  test("a +1 copy is not a camera add", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      { id: "m10-sol", set: "m10", number: "216" },
    )
    const { view } = renderScanner({ singleton: false })
    jest.useFakeTimers()
    try {
      scan("Sol Ring")
      act(() => jest.advanceTimersByTime(400))
      fireEvent.press(view.getByTestId("card-scan-bar-add"))
    } finally {
      jest.useRealTimers()
    }
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({ added_count: 2, camera_add_count: 1, printing_prompt_count: 1 }),
    )
  })

  test("a card fixed with Wrong card leaves the printing counts", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      { id: "m10-sol", set: "m10", number: "216" },
    )
    const { view } = renderScanner({ singleton: false })
    show("Arcane Signet", "Sol Ring")
    show("Arcane Signet", "Sol Ring")
    fireEvent.press(view.getByText("Wrong card"))
    await act(async () => fireEvent.press(view.getByText("Arcane Signet")))
    await finish(view)
    expect(completed()).toEqual(
      expect.objectContaining({ fixed_count: 1, camera_add_count: 0, printing_prompt_count: 0 }),
    )
  })
})

describe("printing review offered in development builds", () => {
  const reviews = () =>
    jest
      .mocked(captureAnalytics)
      .mock.calls.filter(([event]) => event === "card_scan_printing_review")
      .map(([, properties]) => properties)
  const picker = (view: ReturnType<typeof render>) => view.queryByTestId("printing-picker-sheet")
  const stampedSiblings = () =>
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      {
        id: "tmc-sol-pre",
        set: "tmc",
        number: "100",
        finishes: ["nonfoil"],
        variant: "Prerelease",
      },
      { id: "m10-sol", set: "m10", number: "216" },
    )
  const addAmbiguous = () => {
    for (let frame = 0; frame < 3; frame++) collectorFrame("100/350 U TMC • EN")
  }
  const waitOutRefinement = async () => {
    act(() => jest.advanceTimersByTime(2_500))
    await act(async () => {})
  }

  beforeEach(() => {
    jest.mocked(captureAnalytics).mockClear()
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    catalogDb.clearAll()
    delete process.env.EXPO_PUBLIC_SCAN_PRINTING_REVIEW
  })

  test("opens once the refinement window passes, pauses the camera, ranks the scan's printings first, and edits the scanned card", async () => {
    stampedSiblings()
    const { view, onScanPrinting, onUpdatePrinting } = renderPrintingScanner()
    addAmbiguous()
    const scanId = onScanPrinting.mock.calls[0][0].id
    act(() => jest.advanceTimersByTime(2_499))
    await act(async () => {})
    expect(picker(view)).toBeNull()
    act(() => jest.advanceTimersByTime(1))
    await act(async () => {})
    expect(picker(view)).toBeTruthy()
    expect(mockCameraProps.active).toBe(false)
    const rows = view
      .getAllByTestId(/^printing-option-/)
      .map((row) => row.props.testID.replace("printing-option-", ""))
    expect(rows).toEqual(["tmc-sol", "tmc-sol-pre", "m10-sol"])

    jest.useRealTimers()
    fireEvent.press(view.getByTestId("printing-option-tmc-sol-pre"))
    await act(async () => fireEvent.press(view.getByTestId("printing-picker-confirm")))
    expect(picker(view)).toBeNull()
    expect(mockCameraProps.active).toBe(true)
    expect(onUpdatePrinting).toHaveBeenLastCalledWith(
      scanId,
      expect.objectContaining({ printingId: "tmc-sol-pre" }),
    )
    expect(reviews()).toEqual([{ system: "mtg", review: "changed", candidate_count: 2, rank: 2 }])
  })

  test("a frame already queued when the picker opens does not add a card", async () => {
    stampedSiblings()
    const { view, onScanPrinting } = renderPrintingScanner()
    addAmbiguous()
    const line = { x: 0, y: 0, width: 100, height: 20, angle: 0, confidence: 1 }
    const signet = { width: 960, height: 1280, lines: [{ ...line, text: "Arcane Signet" }] }
    await act(async () => {
      jest.advanceTimersByTime(2_500)
      for (let tick = 0; tick < 5; tick++) await Promise.resolve()
      for (let frame = 0; frame < 2; frame++) {
        mockQueueText?.({ nativeEvent: signet })
        jest.advanceTimersByTime(0)
      }
    })
    expect(picker(view)).toBeTruthy()
    expect(onScanPrinting).toHaveBeenCalledTimes(1)
  })

  test("dismissing reports it, keeps the printing, and does not ask again for that card", async () => {
    stampedSiblings()
    const { view, onUpdatePrinting } = renderPrintingScanner()
    addAmbiguous()
    await waitOutRefinement()
    act(() => fireEvent(view.getByTestId("printing-picker-sheet"), "close"))
    expect(picker(view)).toBeNull()
    addAmbiguous()
    await waitOutRefinement()
    expect(picker(view)).toBeNull()
    expect(onUpdatePrinting).not.toHaveBeenCalled()
    expect(reviews()).toEqual([{ system: "mtg", review: "dismissed", candidate_count: 2 }])
  })

  test("picking the scanned printing reports a confirmation at rank 1", async () => {
    stampedSiblings()
    const { view } = renderPrintingScanner()
    addAmbiguous()
    await waitOutRefinement()
    jest.useRealTimers()
    fireEvent.press(view.getByTestId("printing-option-tmc-sol"))
    await act(async () => fireEvent.press(view.getByTestId("printing-picker-confirm")))
    expect(reviews()).toEqual([{ system: "mtg", review: "confirmed", candidate_count: 2, rank: 1 }])
  })

  test("ranks only the printings a later frame left possible", async () => {
    stampedSiblings()
    const { view } = renderPrintingScanner()
    collectorFrame("EN")
    collectorFrame("EN")
    addAmbiguous()
    await waitOutRefinement()
    jest.useRealTimers()
    fireEvent.press(view.getByTestId("printing-option-tmc-sol"))
    await act(async () => fireEvent.press(view.getByTestId("printing-picker-confirm")))
    expect(reviews()).toEqual([{ system: "mtg", review: "confirmed", candidate_count: 2, rank: 1 }])
  })

  test.each([
    [
      "the dev opt-out is set",
      () => {
        process.env.EXPO_PUBLIC_SCAN_PRINTING_REVIEW = "off"
        return renderPrintingScanner()
      },
      addAmbiguous,
    ],
    [
      "a later frame pins the printing",
      () => {
        solRingPrintings(
          { id: "tmc-sol", set: "tmc", number: "100" },
          { id: "tmc-sol-ext", set: "tmc", number: "200" },
        )
        return renderPrintingScanner()
      },
      () => {
        collectorFrame("TMC • EN")
        collectorFrame("TMC • EN")
        for (let frame = 0; frame < 3; frame++) collectorFrame("200/350 U TMC • EN")
      },
    ],
    [
      "a newer card was added first",
      renderPrintingScanner,
      () => {
        addAmbiguous()
        show()
        show("Arcane Signet")
        show("Arcane Signet")
      },
    ],
    [
      "the finish was edited on the bar first",
      renderPrintingScanner,
      (view: ReturnType<typeof render>) => {
        addAmbiguous()
        fireEvent.press(view.getByTestId("card-scan-bar-finish"))
        fireEvent.press(view.getByTestId("deck-action-foil"))
      },
    ],
    [
      "another sheet is open",
      renderPrintingScanner,
      (view: ReturnType<typeof render>) => {
        addAmbiguous()
        fireEvent.press(view.getByTestId("card-scan-settings"))
      },
    ],
  ])("does not open when %s", async (_case, renderIt, act_) => {
    stampedSiblings()
    const { view } = renderIt()
    act_(view)
    await act(async () => {})
    act(() => jest.advanceTimersByTime(10_000))
    await act(async () => {})
    expect(picker(view)).toBeNull()
    expect(reviews()).toEqual([])
  })

  test("waits for a deck add still settling, so a refinement it then confirms is not asked about", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100" },
      { id: "tmc-sol-ext", set: "tmc", number: "200" },
    )
    let settle: (adds: ScannedCardAdd[]) => void = () => undefined
    const { view, addCards } = renderScanner({
      singleton: false,
      onUpdatePrinting: () => true,
      addCards: () => new Promise((resolve) => (settle = resolve)),
    })
    collectorFrame("TMC • EN")
    collectorFrame("TMC • EN")
    act(() => jest.advanceTimersByTime(1_600))
    expect(addCards).toHaveBeenCalledTimes(1)
    for (let frame = 0; frame < 3; frame++) collectorFrame("200/350 U TMC • EN")
    act(() => jest.advanceTimersByTime(1_000))
    await act(async () => {})
    expect(picker(view)).toBeNull()
    await act(async () => settle([{}]))
    await act(async () => {})
    expect(picker(view)).toBeNull()
    expect(reviews()).toEqual([])
  })

  describe("for Pokémon variants that each carry their own card ID", () => {
    const completed = () =>
      jest
        .mocked(captureAnalytics)
        .mock.calls.findLast(([event]) => event === "card_scan_completed")?.[1]
    const cells = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      (_, i) => 64 + (i % FACE_SIGNATURE_COLS) * 4 + Math.floor(i / FACE_SIGNATURE_COLS) * 2,
    )
    const stampedCells = cells.map((value, i) => {
      const row = Math.floor(i / FACE_SIGNATURE_COLS)
      const col = i % FACE_SIGNATURE_COLS
      return row >= 13 && row <= 18 && col >= 16 && col <= 21 ? Math.max(0, value - 80) : value
    })
    const stampedSignature = {
      signature: stampedCells.map((value) => value.toString(16).padStart(2, "0")).join(""),
      signatureCols: FACE_SIGNATURE_COLS,
      signatureRows: FACE_SIGNATURE_ROWS,
    }
    const phantump = () => {
      const [base, stamped] = buildFaceSignatureDescriptors([cells, stampedCells])
      const row = (printingId: string, collectorNumber: string, extra = {}) => ({
        game: "pokemon",
        printingId,
        cardId: printingId,
        name: "Phantump",
        nameNormalized: "phantump",
        setCode: "twm",
        collectorNumber,
        finishes: ["nonfoil"],
        ...extra,
      })
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon",
        [
          row("sv06-012", "012/167", { faceSignature: base }),
          row("tcg:570363", "012/167", { variant: "Trick or Trade 2024", faceSignature: stamped }),
          row("sv06-185", "185/167"),
        ],
        "v1",
      )
      return renderPrintingScanner(undefined, {
        game: "pokemon",
        nameIndex: cardNameIndex(["Phantump"]),
      })
    }
    const frame = (bottom: string, extra: Partial<CardPhotoText> = {}) =>
      act(() =>
        mockOnText?.({
          nativeEvent: {
            width: 960,
            height: 1280,
            lines: [
              { text: "Phantump", x: 0, y: 100, width: 100, height: 20, angle: 0, confidence: 1 },
            ],
            bottomLines: [
              { text: bottom, x: 0, y: 1100, width: 100, height: 20, angle: 0, confidence: 1 },
            ],
            ...extra,
          },
        }),
      )
    const addBySetAndNumber = () => {
      for (let read = 0; read < 3; read++) frame("TWM EN 012/167")
    }

    test("asks once which printing, listing the siblings the read left first", async () => {
      const { view, onScanPrinting } = phantump()
      addBySetAndNumber()
      expect(onScanPrinting).toHaveBeenCalledTimes(1)
      await waitOutRefinement()
      expect(picker(view)).toBeTruthy()
      const rows = view
        .getAllByTestId(/^printing-option-/)
        .map((row) => row.props.testID.replace("printing-option-", ""))
      expect(rows.slice(0, 2)).toEqual(["sv06-012", "tcg:570363"])
      act(() => fireEvent(view.getByTestId("printing-picker-sheet"), "close"))
      await finish(view)
      expect(reviews()).toEqual([{ system: "pokemon", review: "dismissed", candidate_count: 2 }])
      expect(completed()).toEqual(
        expect.objectContaining({
          camera_add_count: 1,
          card_confirmed_count: 1,
          printing_prompt_count: 1,
          printing_auto_refined_count: 0,
        }),
      )
    })

    test("does not ask once a later face signature picks the sibling", async () => {
      const { view, onUpdatePrinting } = phantump()
      addBySetAndNumber()
      frame("TWM EN 012/167", stampedSignature)
      await waitOutRefinement()
      expect(onUpdatePrinting).toHaveBeenLastCalledWith(
        expect.any(Number),
        expect.objectContaining({ printingId: "tcg:570363" }),
      )
      expect(picker(view)).toBeNull()
      await finish(view)
      expect(reviews()).toEqual([])
      expect(completed()).toEqual(
        expect.objectContaining({
          card_confirmed_count: 1,
          printing_prompt_count: 0,
          printing_auto_refined_count: 1,
        }),
      )
    })

    test("does not add or ask while the read leaves two printed numbers", async () => {
      const { view, onScanPrinting } = phantump()
      for (let read = 0; read < 3; read++) frame("TWM EN")
      await waitOutRefinement()
      expect(onScanPrinting).not.toHaveBeenCalled()
      expect(picker(view)).toBeNull()
      expect(reviews()).toEqual([])
    })
  })

  test("does not open after Done, nor in a deck flow that keeps only names", async () => {
    stampedSiblings()
    const scanner = renderPrintingScanner()
    addAmbiguous()
    await finish(scanner.view)
    act(() => jest.advanceTimersByTime(10_000))
    await act(async () => {})
    expect(picker(scanner.view)).toBeNull()
    scanner.view.unmount()

    const { view } = renderScanner({ singleton: false })
    addAmbiguous()
    act(() => jest.advanceTimersByTime(10_000))
    await act(async () => {})
    expect(picker(view)).toBeNull()
    expect(reviews()).toEqual([])
  })

  describe("Japanese Pokémon opt-in pilot", () => {
    afterEach(() => {
      mockSupportsJapaneseCardText = true
      mockJapaneseOcrStatus = "ready"
      mockGetJapaneseOcrStatusOverride = undefined
      mockDownloadJapaneseOcr = async () => {
        mockJapaneseOcrStatus = "ready"
      }
      storage.remove("decks.pokemonScannerLanguage.v1")
      catalogDb.clearAll()
    })

    test("shows English and disabled Chinese options in language picker when pokemon-ja catalog is unavailable", () => {
      catalogDb.clearAll()
      const en = renderPrintingScanner(undefined, {
        game: "pokemon",
        nameIndex: cardNameIndex(["Bulbasaur"]),
      })
      fireEvent.press(en.view.getByTestId("card-scan-catalog-language"))
      expect(en.view.getByTestId("card-scan-catalog-language-sheet")).toBeTruthy()
      const enOption = en.view.getByTestId("deck-action-catalog-language-en")
      expect(enOption.props.accessibilityState).toEqual({ disabled: false, selected: true })
      expect(en.view.queryByTestId("deck-action-catalog-language-ja")).toBeNull()
      const zhsOption = en.view.getByTestId("deck-action-catalog-language-zhs")
      expect(zhsOption.props.accessibilityState).toEqual({ disabled: true, selected: undefined })
      expect(zhsOption.props.accessibilityHint).toBe("Coming soon")
      const zhtOption = en.view.getByTestId("deck-action-catalog-language-zht")
      expect(zhtOption.props.accessibilityState).toEqual({ disabled: true, selected: undefined })
      expect(zhtOption.props.accessibilityHint).toBe("Coming soon")
      en.view.unmount()
    })

    test("uses pokemon-ja names and prices on explicit opt-in without falling back to English", async () => {
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon",
        [
          {
            game: "pokemon",
            printingId: "sv03.5-001",
            cardId: "sv03.5-001",
            name: "Bulbasaur",
            nameNormalized: "bulbasaur",
            setCode: "mew",
            setName: "151",
            collectorNumber: "001/165",
            finishes: ["nonfoil"],
          },
        ],
        "2026-01-01",
      )
      catalogDb.replacePrices("pokemon", [
        {
          game: "pokemon",
          printingId: "sv03.5-001",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 999,
          updatedAt: "2026-01-01",
        },
      ])

      const sendCard = (title: string, bottom: string) =>
        act(() =>
          mockOnText?.({
            nativeEvent: {
              width: 960,
              height: 1280,
              lines: [
                { text: title, x: 0.1, y: 0.05, width: 0.4, height: 0.05, angle: 0, confidence: 1 },
              ],
              bottomLines: [
                {
                  text: bottom,
                  x: 0.05,
                  y: 0.92,
                  width: 0.35,
                  height: 0.04,
                  angle: 0,
                  confidence: 1,
                },
              ],
            },
          }),
        )

      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "ja:SV2a-001",
            cardId: "ja:SV2a-001",
            name: "フシギダネ",
            nameNormalized: "フシギダネ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "001/165",
            finishes: ["nonfoil"],
          },
          {
            game: "pokemon-ja",
            printingId: "ja:tcg:566706",
            cardId: "ja:SV2a-001",
            name: "フシギダネ",
            nameNormalized: "フシギダネ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "001/165",
            variant: "Master Ball Pattern",
            finishes: ["reverse_holo"],
          },
        ],
        "2026-12-20",
      )
      catalogDb.replacePrices("pokemon-ja", [
        {
          game: "pokemon-ja",
          printingId: "ja:SV2a-001",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 20,
          updatedAt: "2026-12-20",
        },
        {
          game: "pokemon-ja",
          printingId: "ja:tcg:566706",
          finish: "reverse_holo",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 1850,
          updatedAt: "2026-12-20",
        },
      ])

      const ja = renderPrintingScanner(undefined, {
        game: "pokemon",
        nameIndex: cardNameIndex(["Bulbasaur"]),
      })
      fireEvent.press(ja.view.getByTestId("card-scan-catalog-language"))
      fireEvent.press(ja.view.getByTestId("deck-action-catalog-language-ja"))
      sendCard("フシギダネ", "G SV2a 001/165 C")
      sendCard("フシギダネ", "G SV2a 001/165 C")
      expect(ja.onScanPrinting).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "フシギダネ",
          printingId: "ja:SV2a-001",
          setCode: "sv2a",
          language: "ja",
          retailCents: 20,
        }),
      )
      await waitOutRefinement()
      expect(picker(ja.view)).toBeTruthy()
      const rows = ja.view
        .getAllByTestId(/^printing-option-/)
        .map((row) => row.props.testID.replace("printing-option-", ""))
      expect(rows).toEqual(["ja:SV2a-001", "ja:tcg:566706"])

      jest.useRealTimers()
      fireEvent.press(ja.view.getByTestId("printing-option-ja:tcg:566706"))
      await act(async () => fireEvent.press(ja.view.getByTestId("printing-picker-confirm")))
      expect(picker(ja.view)).toBeNull()
      expect(ja.onUpdatePrinting).toHaveBeenLastCalledWith(
        expect.any(Number),
        expect.objectContaining({
          printingId: "ja:tcg:566706",
          language: "ja",
        }),
      )
      ja.view.unmount()
    })

    test("shows language mismatch hint once after repeated steady Japanese frames and switches on tap", () => {
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "ja:SV2a-025",
            cardId: "ja:SV2a-025",
            name: "ピカチュウ",
            nameNormalized: "ピカチュウ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "025/165",
            finishes: ["nonfoil"],
          },
        ],
        "2026-01-01",
      )
      const scanner = renderPrintingScanner(undefined, {
        game: "pokemon",
        nameIndex: cardNameIndex(["Bulbasaur"]),
      })
      const sendJaFrame = () =>
        act(() =>
          mockOnText?.({
            nativeEvent: {
              width: 960,
              height: 1280,
              lines: [
                {
                  text: "ピカチュウ",
                  x: 0.1,
                  y: 0.05,
                  width: 0.4,
                  height: 0.05,
                  angle: 0,
                  confidence: 1,
                },
              ],
              bottomLines: [
                {
                  text: "SV2a 025/165",
                  x: 0.05,
                  y: 0.92,
                  width: 0.35,
                  height: 0.04,
                  angle: 0,
                  confidence: 1,
                },
              ],
            },
          }),
        )

      sendJaFrame()
      sendJaFrame()
      expect(scanner.view.queryByTestId("card-scan-language-hint")).toBeNull()

      sendJaFrame()
      expect(scanner.view.getByTestId("card-scan-language-hint")).toBeTruthy()

      fireEvent.press(scanner.view.getByTestId("card-scan-language-hint"))
      expect(scanner.view.queryByTestId("card-scan-language-hint")).toBeNull()
      expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBe("ja")
      scanner.view.unmount()
    })

    test("scopes iOS name-band OCR languages to ja-JP + en-US while keeping the bottom band default", () => {
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "ja:SV2a-025",
            cardId: "ja:SV2a-025",
            name: "ピカチュウ",
            nameNormalized: "ピカチュウ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "025/165",
            finishes: ["nonfoil"],
          },
        ],
        "2026-01-01",
      )
      const scanner = renderScanner({ game: "pokemon", singleton: false })
      const enBands = mockCameraProps.ocrBands as Array<{
        level?: string
        fallback?: boolean
        languages?: readonly string[]
      }>
      expect(enBands[0]).toMatchObject({
        level: "fast",
        fallback: true,
        languages: ["ja-JP", "en-US"],
      })
      expect(enBands[1]?.languages).toBeUndefined()

      fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
      fireEvent.press(scanner.view.getByTestId("deck-action-catalog-language-ja"))
      const jaBands = mockCameraProps.ocrBands as Array<{
        level?: string
        fallback?: boolean
        languages?: readonly string[]
      }>
      expect(jaBands[0]).toMatchObject({
        level: "accurate",
        fallback: false,
        languages: ["ja-JP", "en-US"],
      })
      expect(jaBands[1]?.languages).toBeUndefined()
      scanner.view.unmount()
    })

    test("keeps Android English mode Latin-only and scopes Japanese OCR to the name band only after opt-in", async () => {
      const originalOs = Platform.OS
      Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
      mockSupportsJapaneseCardText = true
      try {
        catalogDb.clearAll()
        catalogDb.replacePrintings(
          "pokemon-ja",
          [
            {
              game: "pokemon-ja",
              printingId: "ja:SV2a-025",
              cardId: "ja:SV2a-025",
              name: "ピカチュウ",
              nameNormalized: "ピカチュウ",
              setCode: "sv2a",
              setName: "ポケモンカード151",
              collectorNumber: "025/165",
              finishes: ["nonfoil"],
            },
          ],
          "2026-01-01",
        )

        const scanner = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })

        const enBands = mockCameraProps.ocrBands as Array<{
          level?: string
          fallback?: boolean
          languages?: readonly string[]
        }>
        expect(enBands[0]?.languages).toBeUndefined()
        expect(enBands[1]?.languages).toBeUndefined()

        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
        fireEvent.press(scanner.view.getByTestId("deck-action-catalog-language-ja"))

        const jaBands = mockCameraProps.ocrBands as Array<{
          level?: string
          fallback?: boolean
          languages?: readonly string[]
        }>
        expect(jaBands[0]).toMatchObject({
          level: "accurate",
          fallback: false,
          languages: ["ja-JP", "en-US"],
        })
        expect(jaBands[1]?.languages).toBeUndefined()
        scanner.view.unmount()
      } finally {
        Object.defineProperty(Platform, "OS", { configurable: true, value: originalOs })
      }
    })

    test.each([
      { label: "old or incapable Android", os: "android" as const, nativeReader: false },
      { label: "web", os: "web" as const, nativeReader: false },
      { label: "iOS without native reader", os: "ios" as const, nativeReader: false },
    ])(
      "gates Japanese toggle, stale preference, hint, OCR bands, and network access on $label while keeping offline data intact",
      async ({ os, nativeReader }) => {
        const originalOs = Platform.OS
        const fetchSpy = jest.spyOn(globalThis, "fetch")
        Object.defineProperty(Platform, "OS", { configurable: true, value: os })
        mockSupportsJapaneseCardText = nativeReader
        try {
          catalogDb.clearAll()
          storage.set("decks.pokemonScannerLanguage.v1", "ja")
          catalogDb.replacePrintings(
            "pokemon-ja",
            [
              {
                game: "pokemon-ja",
                printingId: "ja:SV2a-025",
                cardId: "ja:SV2a-025",
                name: "ピカチュウ",
                nameNormalized: "ピカチュウ",
                setCode: "sv2a",
                setName: "ポケモンカード151",
                collectorNumber: "025/165",
                finishes: ["nonfoil"],
              },
            ],
            "2026-01-01",
          )

          const scanner = renderScanner({
            game: "pokemon",
            singleton: false,
            nameIndex: cardNameIndex(["Bulbasaur"]),
          })

          fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
          expect(scanner.view.queryByTestId("deck-action-catalog-language-ja")).toBeNull()
          expect(
            scanner.view.getByTestId("deck-action-catalog-language-zhs").props.accessibilityState,
          ).toEqual({ disabled: true, selected: undefined })
          expect(
            scanner.view.getByTestId("deck-action-catalog-language-zht").props.accessibilityState,
          ).toEqual({ disabled: true, selected: undefined })
          fireEvent.press(scanner.view.getByTestId("deck-action-catalog-language-en"))
          const bands = mockCameraProps.ocrBands as Array<{ languages?: readonly string[] }>
          expect(bands[0]?.languages).toBeUndefined()

          for (let i = 0; i < 4; i++) {
            act(() =>
              mockOnText?.({
                nativeEvent: {
                  width: 960,
                  height: 1280,
                  lines: [
                    {
                      text: "ピカチュウ",
                      x: 0.1,
                      y: 0.05,
                      width: 0.4,
                      height: 0.05,
                      angle: 0,
                      confidence: 1,
                    },
                  ],
                  bottomLines: [],
                },
              }),
            )
          }
          expect(scanner.view.queryByTestId("card-scan-language-hint")).toBeNull()
          expect(scanner.addCards).not.toHaveBeenCalled()

          const pokemonJaFetches = fetchSpy.mock.calls.filter(([input]) =>
            String(input).includes("pokemon-ja"),
          )
          expect(pokemonJaFetches).toHaveLength(0)

          expect(catalogDb.hasPrintings("pokemon-ja")).toBe(true)
          expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBe("ja")

          scanner.view.unmount()
        } finally {
          fetchSpy.mockRestore()
          Object.defineProperty(Platform, "OS", { configurable: true, value: originalOs })
          mockSupportsJapaneseCardText = true
        }
      },
    )

    test("shows nonblocking Chinese coming-soon hint only after repeated strong Chinese-specific evidence", () => {
      catalogDb.clearAll()
      const scanner = renderScanner({
        game: "pokemon",
        singleton: false,
        nameIndex: cardNameIndex(["Bulbasaur", "Ditto"]),
      })

      const sendLines = (top: string, bottom: string) =>
        act(() =>
          mockOnText?.({
            nativeEvent: {
              width: 960,
              height: 1280,
              lines: [
                {
                  text: top,
                  x: 0.1,
                  y: 0.05,
                  width: 0.4,
                  height: 0.05,
                  angle: 0,
                  confidence: 1,
                },
              ],
              bottomLines: [
                {
                  text: bottom,
                  x: 0.1,
                  y: 0.9,
                  width: 0.5,
                  height: 0.04,
                  angle: 0,
                  confidence: 1,
                },
              ],
            },
          }),
        )

      for (let i = 0; i < 4; i += 1) sendLines("百變怪 HP 60", "121/103")
      expect(scanner.view.queryByTestId("card-scan-chinese-hint")).toBeNull()
      expect(scanner.addCards).not.toHaveBeenCalled()

      sendLines("基礎 百變怪 HP 60", "SV4aF 121/103")
      sendLines("基礎 百變怪 HP 60", "SV4aF 121/103")
      expect(scanner.view.queryByTestId("card-scan-chinese-hint")).toBeNull()

      sendLines("基礎 百變怪 HP 60", "SV4aF 121/103")
      expect(scanner.view.getByTestId("card-scan-chinese-hint")).toBeTruthy()
      expect(scanner.view.queryByTestId("card-scan-language-hint")).toBeNull()
      expect(scanner.addCards).not.toHaveBeenCalled()
      expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBeUndefined()

      scanner.view.unmount()
    })

    test("handles single Japanese download flow: Download, Downloading, Retry on failure, Available offline, and selected checkmark", async () => {
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "ja:SV2a-025",
            cardId: "ja:SV2a-025",
            name: "ピカチュウ",
            nameNormalized: "ピカチュウ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "025/165",
            finishes: ["nonfoil"],
          },
        ],
        "2026-01-01",
      )
      const originalOs = Platform.OS
      Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
      mockJapaneseOcrStatus = "notDownloaded"
      let rejectDownload: (() => void) | undefined
      let resolveDownload: (() => void) | undefined
      mockDownloadJapaneseOcr = () =>
        new Promise<void>((resolve, reject) => {
          resolveDownload = () => {
            mockJapaneseOcrStatus = "ready"
            resolve()
          }
          rejectDownload = () => {
            mockJapaneseOcrStatus = "failed"
            reject(new Error("download failed"))
          }
        })

      try {
        const scanner = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })
        await act(async () => {
          await Promise.resolve()
        })

        fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
        await act(async () => {
          await Promise.resolve()
        })
        const jaOption = scanner.view.getByTestId("deck-action-catalog-language-ja")
        expect(jaOption.props.accessibilityHint).toBe("Download")
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBeUndefined()

        fireEvent.press(jaOption)
        await act(async () => {
          await Promise.resolve()
        })
        expect(
          scanner.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Downloading...")
        expect(
          scanner.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityState,
        ).toEqual({ disabled: true, selected: false })
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBeUndefined()

        await act(async () => {
          rejectDownload?.()
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(
          scanner.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Retry")
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBeUndefined()

        fireEvent.press(scanner.view.getByTestId("deck-action-catalog-language-ja"))
        await act(async () => {
          await Promise.resolve()
        })
        await act(async () => {
          resolveDownload?.()
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBe("ja")

        fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
        expect(
          scanner.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityState,
        ).toEqual({ disabled: false, selected: true })

        fireEvent.press(scanner.view.getByTestId("deck-action-catalog-language-en"))
        fireEvent.press(scanner.view.getByTestId("card-scan-catalog-language"))
        expect(
          scanner.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Available offline")

        scanner.view.unmount()
      } finally {
        Object.defineProperty(Platform, "OS", { configurable: true, value: originalOs })
      }
    })

    test("recovers from in-flight shared download on reopen, failed status refresh after rejection, and respects later English choice", async () => {
      jest.useFakeTimers()
      catalogDb.clearAll()
      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "ja:SV2a-025",
            cardId: "ja:SV2a-025",
            name: "ピカチュウ",
            nameNormalized: "ピカチュウ",
            setCode: "sv2a",
            setName: "ポケモンカード151",
            collectorNumber: "025/165",
            finishes: ["nonfoil"],
          },
        ],
        "2026-01-01",
      )
      const originalOs = Platform.OS
      Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
      mockJapaneseOcrStatus = "downloading"

      try {
        const reopened = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(reopened.view.getByTestId("card-scan-catalog-language"))
        await act(async () => {
          await Promise.resolve()
        })
        expect(
          reopened.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Downloading...")

        mockJapaneseOcrStatus = "ready"
        await act(async () => {
          jest.advanceTimersByTime(1000)
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(
          reopened.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Available offline")
        reopened.view.unmount()

        mockJapaneseOcrStatus = "notDownloaded"
        let finishLateDownload: (() => void) | undefined
        mockDownloadJapaneseOcr = () =>
          new Promise<void>((resolve) => {
            finishLateDownload = () => {
              mockJapaneseOcrStatus = "ready"
              resolve()
            }
          })
        const late = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(late.view.getByTestId("card-scan-catalog-language"))
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(late.view.getByTestId("deck-action-catalog-language-ja"))
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(late.view.getByTestId("deck-action-catalog-language-en"))
        await act(async () => {
          finishLateDownload?.()
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBeUndefined()
        late.view.unmount()

        mockJapaneseOcrStatus = "notDownloaded"
        let statusCalls = 0
        mockGetJapaneseOcrStatusOverride = async () => {
          statusCalls += 1
          if (statusCalls >= 4) throw new Error("status check failed")
          return mockJapaneseOcrStatus
        }
        mockDownloadJapaneseOcr = async () => {
          throw new Error("download rejected")
        }
        const retryable = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(retryable.view.getByTestId("card-scan-catalog-language"))
        await act(async () => {
          await Promise.resolve()
        })
        fireEvent.press(retryable.view.getByTestId("deck-action-catalog-language-ja"))
        await act(async () => {
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(
          retryable.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityHint,
        ).toBe("Retry")
        expect(
          retryable.view.getByTestId("deck-action-catalog-language-ja").props.accessibilityState,
        ).toEqual({ disabled: false, selected: false })
        retryable.view.unmount()

        storage.set("decks.pokemonScannerLanguage.v1", "ja")
        let resolveDeferredStatus:
          | ((value: "notDownloaded" | "downloading" | "ready" | "unavailable" | "failed") => void)
          | undefined
        mockGetJapaneseOcrStatusOverride = () =>
          new Promise((resolve) => {
            resolveDeferredStatus = resolve
          })
        const deferred = renderScanner({
          game: "pokemon",
          singleton: false,
          nameIndex: cardNameIndex(["Bulbasaur"]),
        })
        fireEvent.press(deferred.view.getByTestId("card-scan-catalog-language"))
        fireEvent.press(deferred.view.getByTestId("deck-action-catalog-language-en"))
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBe("en")
        await act(async () => {
          resolveDeferredStatus?.("ready")
          await Promise.resolve()
        })
        expect(storage.getString("decks.pokemonScannerLanguage.v1")).toBe("en")
        deferred.view.unmount()
      } finally {
        jest.useRealTimers()
        Object.defineProperty(Platform, "OS", { configurable: true, value: originalOs })
      }
    })
  })
})

describe("CardScanner openGamePicker", () => {
  test("opens the game picker sheet immediately and keeps it closed after switching games", () => {
    function Harness() {
      const [game, setGame] = useState("mtg")
      return (
        <ThemeProvider initialContext="dark">
          <CardScanner
            game={game}
            openGamePicker
            onGameChange={setGame}
            nameIndex={nameIndex}
            singleton={false}
            copiesInDeck={() => 0}
            addCards={async (names) => names.map(() => ({}))}
            onClose={jest.fn()}
          />
        </ThemeProvider>
      )
    }
    const view = render(<Harness />)
    expect(view.getByTestId("card-scan-system-sheet")).toBeTruthy()

    fireEvent.press(view.getByTestId("deck-action-scan-system-pokemon"))
    expect(view.queryByTestId("card-scan-system-sheet")).toBeNull()
  })
})

describe("CardScanner onMatchScan symbol-only printing upgrade", () => {
  const seedEnergyPrintings = () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "sve-2",
          cardId: "card-fire-energy",
          name: "Fire Energy",
          nameNormalized: "fire energy",
          setCode: "sve",
          setName: "Scarlet & Violet Energies",
          collectorNumber: "002",
          finishes: ["nonfoil"],
        },
        {
          game: "pokemon",
          printingId: "mew-207",
          cardId: "card-fire-energy",
          name: "Fire Energy",
          nameNormalized: "fire energy",
          setCode: "mew",
          setName: "151",
          collectorNumber: "207/165",
          finishes: ["foil"],
        },
        {
          game: "pokemon",
          printingId: "mew-208",
          cardId: "card-fire-energy",
          name: "Fire Energy",
          nameNormalized: "fire energy",
          setCode: "mew",
          setName: "151",
          collectorNumber: "208/165",
          finishes: ["foil"],
        },
      ],
      "v1",
    )
  }

  const mountScanner = (onMatchScan: jest.Mock) => {
    const pokemonIndex = cardNameIndex(["Fire Energy"])
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardScanner
          game="pokemon"
          nameIndex={pokemonIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          onMatchScan={onMatchScan}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    const layout = { x: 0, y: 0, width: 400, height: 700 }
    for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
      fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
    return view
  }

  const emitSymbolOnly = () =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [],
          bottomLines: [],
          energy: energySamples.fire,
        },
      }),
    )

  const emitBottomLine = (text: string) =>
    act(() =>
      mockOnText?.({
        nativeEvent: {
          width: 960,
          height: 1280,
          lines: [],
          bottomLines: [
            {
              text,
              x: 0,
              y: 1100,
              width: 240,
              height: 24,
              angle: 0,
              confidence: 1,
            },
          ],
          energy: energySamples.fire,
        },
      }),
    )

  test("omits the default printing on symbol-only scans and matches only once printing is confirmed", () => {
    seedEnergyPrintings()
    const onMatchDefaultPrinting = jest.fn((scan: { printingId?: string; name: string }) => {
      if (scan.printingId === "sve-2") {
        return { kind: "matched" as const, message: `${scan.name} (1/1)` }
      }
      return { kind: "notFound" as const, message: `${scan.name} is not on this pull list` }
    })

    const wrongCardView = mountScanner(onMatchDefaultPrinting)
    emitSymbolOnly()
    emitSymbolOnly()
    expect(onMatchDefaultPrinting).toHaveBeenCalledTimes(1)
    expect(onMatchDefaultPrinting.mock.calls[0][0].printingId).toBeUndefined()
    expect(wrongCardView.getByText("Fire Energy is not on this pull list")).toBeTruthy()

    emitBottomLine("MEW EN 207/165")
    expect(onMatchDefaultPrinting).toHaveBeenCalledTimes(2)
    expect(onMatchDefaultPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "Fire Energy",
        printingId: "mew-207",
        setCode: "mew",
        collectorNumber: "207/165",
      }),
    )
    expect(wrongCardView.getByText("Fire Energy is not on this pull list")).toBeTruthy()
    wrongCardView.unmount()

    onMatchDefaultPrinting.mockClear()
    const confirmedDefaultView = mountScanner(onMatchDefaultPrinting)
    emitSymbolOnly()
    emitSymbolOnly()
    expect(onMatchDefaultPrinting).toHaveBeenCalledTimes(1)
    expect(onMatchDefaultPrinting.mock.calls[0][0].printingId).toBeUndefined()

    emitBottomLine("SVE EN 002")
    expect(onMatchDefaultPrinting).toHaveBeenCalledTimes(2)
    expect(onMatchDefaultPrinting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "Fire Energy",
        printingId: "sve-2",
        setCode: "sve",
        collectorNumber: "002",
      }),
    )
    expect(confirmedDefaultView.getByText("Fire Energy (1/1)")).toBeTruthy()
    confirmedDefaultView.unmount()
    catalogDb.clearAll()
  })

  test("retries onMatchScan when a later frame confirms a printing selected by an ambiguous upgrade", () => {
    seedEnergyPrintings()
    const onMatchMew207 = jest.fn((scan: { printingId?: string; name: string }) => {
      if (scan.printingId === "mew-207") {
        return { kind: "matched" as const, message: `${scan.name} (1/1)` }
      }
      return { kind: "notFound" as const, message: `${scan.name} is not on this pull list` }
    })
    const ambiguousView = mountScanner(onMatchMew207)
    emitSymbolOnly()
    emitSymbolOnly()
    expect(onMatchMew207).toHaveBeenCalledTimes(1)
    expect(onMatchMew207.mock.calls[0][0].printingId).toBeUndefined()

    emitBottomLine("MEW EN")
    expect(onMatchMew207).toHaveBeenCalledTimes(1)

    emitBottomLine("MEW EN 207/165")
    expect(onMatchMew207).toHaveBeenCalledTimes(2)
    expect(onMatchMew207).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "Fire Energy",
        printingId: "mew-207",
        setCode: "mew",
        collectorNumber: "207/165",
      }),
    )
    expect(ambiguousView.getByText("Fire Energy (1/1)")).toBeTruthy()
    ambiguousView.unmount()
    catalogDb.clearAll()
  })

  test("matches generic rows immediately on symbol-only scans without re-matching on later upgrades", () => {
    seedEnergyPrintings()
    const alreadyMatched = jest.fn((scan: { printingId?: string; name: string }) => ({
      kind: "matched" as const,
      message: `${scan.name} (1/1)`,
    }))
    const genericView = mountScanner(alreadyMatched)
    emitSymbolOnly()
    emitSymbolOnly()
    expect(alreadyMatched).toHaveBeenCalledTimes(1)
    expect(alreadyMatched.mock.calls[0][0].printingId).toBeUndefined()

    emitBottomLine("MEW EN 207/165")
    expect(alreadyMatched).toHaveBeenCalledTimes(1)
    genericView.unmount()
    catalogDb.clearAll()
  })

  test("keeps +1 copies on the generic row until printing is confirmed, including after ambiguous refinements", () => {
    seedEnergyPrintings()
    jest.useFakeTimers()
    try {
      const pullItems = [
        {
          id: "exact-sve",
          name: "Fire Energy",
          cardId: "card-fire-energy",
          printingId: "sve-2",
          setCode: "sve",
          collectorNumber: "002",
          quantity: 2,
          pulled: 0,
        },
        {
          id: "exact-mew",
          name: "Fire Energy",
          cardId: "card-fire-energy",
          printingId: "mew-207",
          setCode: "mew",
          collectorNumber: "207/165",
          quantity: 2,
          pulled: 0,
        },
        {
          id: "generic-fire",
          name: "Fire Energy",
          cardId: "card-fire-energy",
          quantity: 4,
          pulled: 0,
        },
      ]
      const onMatchScan = jest.fn(
        (scan: {
          name: string
          cardId?: string
          printingId?: string
          setCode?: string
          collectorNumber?: string
        }) => {
          const match = matchPullListScan(pullItems, scan)
          if (match.kind === "match") {
            match.item.pulled += 1
            return {
              kind: "matched" as const,
              message: `${match.item.name} (${match.item.pulled}/${match.item.quantity})`,
            }
          }
          return { kind: "notFound" as const, message: `${scan.name} is not on this pull list` }
        },
      )

      const view = mountScanner(onMatchScan)
      emitSymbolOnly()
      emitSymbolOnly()
      expect(pullItems.find((item) => item.id === "generic-fire")?.pulled).toBe(1)
      expect(pullItems.find((item) => item.id === "exact-sve")?.pulled).toBe(0)
      expect(pullItems.find((item) => item.id === "exact-mew")?.pulled).toBe(0)

      emitBottomLine("MEW EN")
      act(() => jest.advanceTimersByTime(400))
      fireEvent.press(view.getByTestId("card-scan-bar-add"))
      expect(onMatchScan).toHaveBeenCalledTimes(2)
      expect(onMatchScan.mock.calls[1][0].printingId).toBeUndefined()
      expect(pullItems.find((item) => item.id === "generic-fire")?.pulled).toBe(2)
      expect(pullItems.find((item) => item.id === "exact-sve")?.pulled).toBe(0)
      expect(pullItems.find((item) => item.id === "exact-mew")?.pulled).toBe(0)
      view.unmount()

      onMatchScan.mockClear()
      const confirmedView = mountScanner(onMatchScan)
      emitSymbolOnly()
      emitSymbolOnly()
      expect(pullItems.find((item) => item.id === "generic-fire")?.pulled).toBe(3)

      emitBottomLine("MEW EN 207/165")
      act(() => jest.advanceTimersByTime(400))
      fireEvent.press(confirmedView.getByTestId("card-scan-bar-add"))
      expect(onMatchScan).toHaveBeenCalledTimes(2)
      expect(onMatchScan.mock.calls[1][0].printingId).toBe("mew-207")
      expect(pullItems.find((item) => item.id === "exact-mew")?.pulled).toBe(1)
      expect(pullItems.find((item) => item.id === "generic-fire")?.pulled).toBe(3)
      confirmedView.unmount()
    } finally {
      jest.useRealTimers()
      catalogDb.clearAll()
    }
  })

  it("shows offline guidance instead of endless loading when the Pokémon catalog is missing, and recovers on reconnect or retry", async () => {
    const mockUseNetworkState = jest.mocked(useNetworkState)
    const originalFetch = global.fetch
    let shouldFail = false
    const fetchSpy = jest.fn(async (input: string | URL | Request) => {
      if (shouldFail) throw new Error("network error")
      const url = String(input)
      if (url.includes("/manifest.json")) {
        return new Response(
          JSON.stringify({
            printings: "0123456789abcdef0123456789abcdef",
            prices: "fedcba9876543210fedcba9876543210",
            pricesAsOf: 1,
          }),
          { status: 200 },
        )
      }
      if (url.includes("printings")) {
        return new Response(
          JSON.stringify({
            version: "2026-12-20",
            sets: { sv01: "Scarlet & Violet" },
            rows: [["sv01-1", "sv01-1", "Pikachu", "sv01", "1", "c", 1, 0, "front/1/2/card.jpg"]],
          }),
          { status: 200 },
        )
      }
      if (url.includes("prices")) {
        return new Response(
          JSON.stringify({ version: "2026-12-20", asOf: 1, prices: { "sv01-1": [100] } }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected url: ${url}`)
    })

    function Harness({ onScanPrinting }: { onScanPrinting: jest.Mock }) {
      const nameIndex = useCardNameIndex("pokemon", "device", true)
      return (
        <ThemeProvider>
          <CardScanner
            game="pokemon"
            nameIndex={nameIndex}
            singleton={false}
            copiesInDeck={() => 0}
            addCards={jest.fn(async () => [])}
            onScanPrinting={onScanPrinting}
            onClose={jest.fn()}
          />
        </ThemeProvider>
      )
    }

    try {
      catalogDb.clearAll()
      clearCardNameIndexCache()
      global.fetch = fetchSpy as unknown as typeof fetch

      mockUseNetworkState.mockReturnValue({ isConnected: false })
      const onScanPrinting = jest.fn()
      const view = render(<Harness onScanPrinting={onScanPrinting} />)
      expect(view.getByTestId("card-scan-catalog-offline")).toBeTruthy()
      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/datasets/pokemon/"))).toBe(
        false,
      )

      mockUseNetworkState.mockReturnValue({ isConnected: true })
      view.rerender(<Harness onScanPrinting={onScanPrinting} />)
      await waitFor(() => expect(catalogDb.hasPrintings("pokemon")).toBe(true))
      await waitFor(() => expect(view.queryByTestId("card-scan-catalog-offline")).toBeNull())
      await waitFor(() => expect(view.queryByTestId("card-scan-catalog-loading")).toBeNull())
      view.unmount()

      catalogDb.clearAll()
      clearCardNameIndexCache()
      shouldFail = true
      mockUseNetworkState.mockReturnValue({ isConnected: true })
      const retryView = render(<Harness onScanPrinting={jest.fn()} />)
      await waitFor(() => expect(retryView.getByTestId("card-scan-catalog-retry")).toBeTruthy())

      shouldFail = false
      fireEvent.press(retryView.getByTestId("card-scan-catalog-retry"))
      await waitFor(() => expect(catalogDb.hasPrintings("pokemon")).toBe(true))
      await waitFor(() => expect(retryView.queryByTestId("card-scan-catalog-retry")).toBeNull())
      retryView.unmount()
    } finally {
      mockUseNetworkState.mockReturnValue({})
      global.fetch = originalFetch
      catalogDb.clearAll()
      clearCardNameIndexCache()
    }
  })

  it("shows offline guidance immediately when connectivity drops mid-download", async () => {
    const mockUseNetworkState = jest.mocked(useNetworkState)
    const originalFetch = global.fetch
    let rejectPrintings: ((reason?: unknown) => void) | undefined
    const fetchSpy = jest.fn((input: string | URL | Request) => {
      const url = String(input)
      if (url.includes("/manifest.json")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              printings: "0123456789abcdef0123456789abcdef",
              prices: "fedcba9876543210fedcba9876543210",
              pricesAsOf: 1,
            }),
            { status: 200 },
          ),
        )
      }
      if (url.includes("/packs/printings-")) {
        return new Promise<Response>((_resolve, reject) => {
          rejectPrintings = reject
        })
      }
      return Promise.reject(new Error("offline"))
    })

    function Harness() {
      const nameIndex = useCardNameIndex("pokemon", "device", true)
      return (
        <ThemeProvider>
          <CardScanner
            game="pokemon"
            nameIndex={nameIndex}
            singleton={false}
            copiesInDeck={() => 0}
            addCards={jest.fn(async () => [])}
            onScanPrinting={jest.fn()}
            onClose={jest.fn()}
          />
        </ThemeProvider>
      )
    }

    try {
      catalogDb.clearAll()
      clearCardNameIndexCache()
      global.fetch = fetchSpy as unknown as typeof fetch
      mockUseNetworkState.mockReturnValue({ isConnected: true })

      const view = render(<Harness />)
      await waitFor(() => expect(view.getByTestId("card-scan-catalog-loading")).toBeTruthy())

      mockUseNetworkState.mockReturnValue({ isConnected: false })
      view.rerender(<Harness />)
      expect(view.getByTestId("card-scan-catalog-offline")).toBeTruthy()
      expect(view.queryByTestId("card-scan-catalog-loading")).toBeNull()

      rejectPrintings?.(new Error("offline"))
      await waitFor(() => expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(3))
      view.unmount()
    } finally {
      rejectPrintings?.(new Error("cleanup"))
      mockUseNetworkState.mockReturnValue({})
      global.fetch = originalFetch
      catalogDb.clearAll()
      clearCardNameIndexCache()
    }
  })
})

describe("scan review log remove and undo", () => {
  it("opens long-press menu, removes one copy without Wrong card telemetry, and restores on Undo", async () => {
    jest.useFakeTimers()
    try {
      const { view, removeCard, restoreCard } = renderScanner({
        singleton: false,
        onUpdatePrinting: () => true,
      })
      show("Sol Ring")
      show("Sol Ring")
      await act(async () => {
        jest.advanceTimersByTime(1500)
        await Promise.resolve()
      })

      fireEvent.press(view.getByTestId("card-scan-review"))

      fireEvent(view.getByLabelText("Sol Ring"), "longPress")
      expect(view.getByTestId("card-scan-review-menu")).toBeTruthy()
      expect(view.getByText("Edit printing")).toBeTruthy()
      expect(view.getByText("Remove")).toBeTruthy()

      fireEvent.press(view.getByText("Remove"))
      expect(removeCard).toHaveBeenCalledWith("Sol Ring", 0)
      expect(view.getByTestId("card-scan-undo-bar")).toBeTruthy()
      expect(view.getByText("Removed Sol Ring")).toBeTruthy()
      expect(view.queryByTestId("card-scan-review-row-0")).toBeNull()

      fireEvent.press(view.getByTestId("card-scan-undo"))
      expect(restoreCard).toHaveBeenCalledWith(0)
      expect(view.queryByTestId("card-scan-undo-bar")).toBeNull()
      expect(view.getByTestId("card-scan-review-row-0")).toBeTruthy()

      fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
      await finish(view)
      const completed = (captureAnalytics as jest.Mock).mock.calls.findLast(
        ([event]) => event === "card_scan_completed",
      )?.[1]
      expect(completed?.fixed_count).toBe(0)
      expect(
        (captureAnalytics as jest.Mock).mock.calls.some(
          ([event, payload]) => event === "card_scan_error" && payload?.kind === "wrong_card",
        ),
      ).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })

  it("cancels a pending scan on remove without calling removeCard and re-queues on Undo", async () => {
    jest.useFakeTimers()
    try {
      const { view, addCards, removeCard, restoreCard } = renderScanner({ singleton: false })
      show("Arcane Signet")
      show("Arcane Signet")

      fireEvent.press(view.getByTestId("card-scan-review"))
      fireEvent(view.getByLabelText("Arcane Signet"), "longPress")
      fireEvent.press(view.getByText("Remove"))

      expect(removeCard).not.toHaveBeenCalled()
      expect(view.getByTestId("card-scan-undo-bar")).toBeTruthy()

      fireEvent.press(view.getByTestId("card-scan-undo"))
      expect(restoreCard).not.toHaveBeenCalled()
      await act(async () => {
        jest.advanceTimersByTime(1500)
        await Promise.resolve()
      })
      expect(addCards).toHaveBeenCalledWith(["Arcane Signet"])

      fireEvent.press(view.getByTestId("card-scan-keep-scanning"))
      await finish(view)
      const completed = (captureAnalytics as jest.Mock).mock.calls.findLast(
        ([event]) => event === "card_scan_completed",
      )?.[1]
      expect(completed?.failed_count).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe("scanner tray, finish dropdown, and log flow", () => {
  afterEach(() => catalogDb.clearAll())

  test("shows destination and 0 added before the first scan, surfaces individual price, and opens picker directly on tap", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100", variant: "Surge Foil" },
      { id: "m10-sol", set: "m10", number: "216" },
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "tmc-sol",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 125,
        updatedAt: "2026-12-14T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "tmc-sol",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 890,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])
    const onInto = jest.fn()
    const { view, onUpdatePrinting } = renderPrintingScanner(undefined, {
      into: {
        title: "Scan into Unsorted",
        options: [{ id: "into-unsorted", label: "Unsorted", selected: true, onPress: onInto }],
      },
      sessionTotalCents: 125,
    })

    expect(within(view.getByTestId("card-scan-into")).getByText("Scan into Unsorted")).toBeTruthy()
    expect(within(view.getByTestId("card-scan-review")).getByText("0 added")).toBeTruthy()
    expect(view.getByTestId("card-scan-review").props.accessibilityState).toEqual({
      disabled: true,
    })

    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")

    expect(within(view.getByTestId("card-scan-preview")).getByText("$1.25")).toBeTruthy()
    expect(within(view.getByTestId("card-scan-review")).getByText("1 added · $1.25")).toBeTruthy()
    expect(view.queryByTestId("card-scan-bar-printing")).toBeNull()

    fireEvent.press(view.getByTestId("card-scan-bar-finish"))
    const finishSheet = view.getByTestId("card-scan-finish-sheet")
    expect(within(finishSheet).getByText("Nonfoil")).toBeTruthy()
    expect(within(finishSheet).getByText("$1.25")).toBeTruthy()
    expect(within(finishSheet).getByText("Surge Foil")).toBeTruthy()
    expect(within(finishSheet).getByText("$8.90")).toBeTruthy()
    await act(async () => fireEvent.press(view.getByTestId("deck-action-variant:surge foil")))
    expect(onUpdatePrinting).toHaveBeenLastCalledWith(
      expect.any(Number),
      expect.objectContaining({ printingId: "tmc-sol", finish: "foil", retailCents: 890 }),
    )
    expect(within(view.getByTestId("card-scan-preview")).getByText("$8.90")).toBeTruthy()

    fireEvent.press(view.getByTestId("card-scan-preview"))
    expect(view.getByTestId("printing-picker-sheet")).toBeTruthy()
    expect(view.queryByTestId("card-scan-preview-sheet")).toBeNull()
  })

  test("editing a card from the log opens the printing picker directly and returns to the log", async () => {
    solRingPrintings(
      { id: "tmc-sol", set: "tmc", number: "100", variant: "Surge Foil" },
      { id: "m10-sol", set: "m10", number: "216" },
    )
    const { view, onUpdatePrinting } = renderPrintingScanner()
    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")

    fireEvent.press(view.getByTestId("card-scan-bar-finish"))
    await act(async () => fireEvent.press(view.getByTestId("deck-action-variant:surge foil")))

    fireEvent.press(view.getByTestId("card-scan-review"))
    const list = view.getByTestId("card-scan-review-list")
    expect(within(list).getByText(/Surge Foil/)).toBeTruthy()
    expect(view.queryByTestId("card-scan-flag-0")).toBeNull()

    fireEvent.press(within(list).getByText("Sol Ring"))
    expect(view.getByTestId("printing-picker-sheet")).toBeTruthy()
    expect(view.getByTestId("card-scan-review-sheet")).toBeTruthy()
    fireEvent.press(view.getByTestId("printing-option-m10-sol"))
    await act(async () => fireEvent.press(view.getByTestId("printing-picker-confirm")))
    expect(onUpdatePrinting).toHaveBeenLastCalledWith(
      expect.any(Number),
      expect.objectContaining({ printingId: "m10-sol" }),
    )
    expect(view.getByTestId("card-scan-review-sheet")).toBeTruthy()
  })

  test("Android modal back dismisses the review menu and review overlay without closing the scanner or discarding Undo", async () => {
    solRingPrintings({ id: "tmc-sol", set: "tmc", number: "100" })
    const { view, onClose } = renderPrintingScanner()
    collectorFrame("100/350 U TMC • EN")
    collectorFrame("100/350 U TMC • EN")

    fireEvent.press(view.getByTestId("card-scan-review"))
    expect(view.getByTestId("card-scan-review-sheet")).toBeTruthy()

    fireEvent(view.getByLabelText("Sol Ring"), "longPress")
    expect(view.getByTestId("card-scan-review-menu")).toBeTruthy()

    const modal = view.UNSAFE_getByType(Modal)
    await act(async () => modal.props.onRequestClose())
    expect(view.queryByTestId("card-scan-review-menu")).toBeNull()
    expect(view.getByTestId("card-scan-review-sheet")).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => modal.props.onRequestClose())
    expect(view.queryByTestId("card-scan-review-sheet")).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})
