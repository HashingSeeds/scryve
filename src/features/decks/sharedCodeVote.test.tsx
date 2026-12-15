import { View } from "react-native"
import { fireEvent, act, render } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"

import { cardNameIndex, firstUnambiguousCardName } from "./cardNameMatch"
import { CardScanner } from "./CardScanner"
import { safeVoteAdd } from "./scanReconcile"
import type { CardPhotoText } from "../../../modules/card-text-reader"

jest.mock("../../../modules/card-text-reader", () => ({
  CardTextCamera: (props: Record<string, unknown>) => {
    queueText = props.onText as typeof queueText
    return null
  },
  prepareScanHaptics: jest.fn(),
  scanHaptic: jest.fn(),
}))
jest.mock("@/utils/analytics", () => ({ captureAnalytics: jest.fn() }))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))

let queueText: ((event: { nativeEvent: CardPhotoText }) => void) | undefined

// why: One Piece ST07-013 is a real printing ("Prometheus") and the same printed code exists on a Gundam card, so the namespace is shared.
const catalog = [
  {
    printingId: "tcg:st07-013",
    cardId: "st07-013",
    name: "Prometheus",
    setCode: "st07",
    collectorNumber: "ST07-013",
    artHash: "0c0c88b024267650",
  },
]

const wrongLayoutFrame: Partial<CardPhotoText> = {
  lines: [
    { text: "ST07-013 BSM ©", x: 120, y: 880, width: 240, height: 26, angle: 90, confidence: 1 },
  ],
  bottomLines: [],
}
const codeOnlyGundamFrame = (artHash?: string): Partial<CardPhotoText> => ({
  lines: [
    { text: "Burst Draw 1", x: 120, y: 880, width: 220, height: 26, angle: 90, confidence: 1 },
  ],
  bottomLines: [
    { text: "ST07-013", x: 470, y: 965, width: 150, height: 24, angle: 90, confidence: 1 },
  ],
  ...(artHash ? { artHash } : {}),
})
const genuineFrame: Partial<CardPhotoText> = {
  lines: [{ text: "Prometheus", x: 120, y: 880, width: 240, height: 30, angle: 0, confidence: 1 }],
  bottomLines: [
    { text: "ST07-013", x: 470, y: 965, width: 150, height: 24, angle: 0, confidence: 1 },
  ],
}

test("shared ST code: wrong-layout and refuted-art reads never add; the genuine card adds; glare does not block forever", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    catalog.map((row) => ({
      game: "onepiece",
      ...row,
      nameNormalized: row.name.toLowerCase(),
      setName: row.setCode,
      rarity: "r",
      finishes: ["nonfoil"],
      tcgplayerId: 1,
    })),
    "v1",
  )
  const onScanPrinting = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="onepiece"
        nameIndex={cardNameIndex(catalog.map((row) => row.name))}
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
  const frame = (overrides: Partial<CardPhotoText>) => {
    jest.useFakeTimers()
    try {
      queueText?.({
        nativeEvent: {
          width: 768,
          height: 1024,
          lines: [],
          bottomLines: [],
          cardCorners: [
            { x: 100, y: 150 },
            { x: 640, y: 150 },
            { x: 640, y: 950 },
            { x: 100, y: 950 },
          ],
          ...overrides,
        },
      })
      act(() => {
        jest.advanceTimersByTime(0)
      })
    } finally {
      jest.useRealTimers()
    }
  }

  // why: the code text sits in the title band and the bottom band never read, so the layout marker blocks it.
  frame(wrongLayoutFrame)
  frame(wrongLayoutFrame)
  frame(wrongLayoutFrame)
  expect(onScanPrinting).not.toHaveBeenCalled()

  // why: the code reads in its own band but the frame's art does not match the code's reference hash.
  frame(codeOnlyGundamFrame("ffffffffffffffff"))
  frame(codeOnlyGundamFrame("ffffffffffffffff"))
  expect(onScanPrinting).not.toHaveBeenCalled()

  frame(genuineFrame)
  frame(genuineFrame)
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:st07-013" }),
  )
  view.unmount()
})

test("shared ST code: a glare-saturated hash delays one frame but a corrected hash adds", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    catalog.map((row) => ({
      game: "onepiece",
      ...row,
      nameNormalized: row.name.toLowerCase(),
      setName: row.setCode,
      rarity: "r",
      finishes: ["nonfoil"],
      tcgplayerId: 1,
    })),
    "v1",
  )
  const onScanPrinting = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardScanner
        game="onepiece"
        nameIndex={cardNameIndex(catalog.map((row) => row.name))}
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
  const frame = (overrides: Partial<CardPhotoText>) => {
    jest.useFakeTimers()
    try {
      queueText?.({
        nativeEvent: {
          width: 768,
          height: 1024,
          lines: [],
          bottomLines: [],
          cardCorners: [
            { x: 100, y: 150 },
            { x: 640, y: 150 },
            { x: 640, y: 950 },
            { x: 100, y: 950 },
          ],
          ...overrides,
        },
      })
      act(() => {
        jest.advanceTimersByTime(0)
      })
    } finally {
      jest.useRealTimers()
    }
  }
  // why: a glare-saturated art hash delays the corroborated read one frame, and a corrected hash must not stay blocked.
  frame({ ...genuineFrame, artHash: "ffffffffffffffff" })
  expect(onScanPrinting).not.toHaveBeenCalled()
  frame(genuineFrame)
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:st07-013" }),
  )
  view.unmount()
})

test("pokemon keeps its original two-frame vote when a peeking card shares the band", () => {
  // why: only stacked-title profiles (One Piece) apply the stacked-band safety checks.
  expect(
    safeVoteAdd({
      printingLevelIdentity: true,
      stackedTitleLayout: false,
      collectorNumber: undefined,
      conflictingNames: 1,
      sublineSuspect: false,
    }),
  ).toBe(true)
  expect(
    safeVoteAdd({
      printingLevelIdentity: true,
      stackedTitleLayout: true,
      collectorNumber: undefined,
      conflictingNames: 1,
      sublineSuspect: false,
    }),
  ).toBe(false)
})

test("shared ST code: the title band resolves the printed name", () => {
  const index = cardNameIndex(["Prometheus", "Portgas.D.Ace"])
  expect(firstUnambiguousCardName(index, ["Prometheus"])?.name).toBe("Prometheus")
})
