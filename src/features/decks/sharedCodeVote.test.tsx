import { View } from "react-native"
import { fireEvent, act, render } from "@testing-library/react-native"

import { normalizePrintingName } from "@/features/collection/cardPricing"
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
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))

let queueText: ((event: { nativeEvent: CardPhotoText }) => void) | undefined

const catalog = [
  {
    printingId: "tcg:st07-013",
    cardId: "st07-013",
    name: "Prometheus",
    setCode: "st07",
    collectorNumber: "ST07-013",
    artHash: "0c0c88b024267650",
  },
  {
    printingId: "tcg:op17-118",
    cardId: "op17-118",
    name: "Rocks.D.Xebec",
    setCode: "op17",
    collectorNumber: "OP17-118",
  },
  {
    printingId: "tcg:op17-039",
    cardId: "op17-039",
    name: "Rocks.D.Xebec",
    setCode: "op17",
    collectorNumber: "OP17-039",
  },
  {
    printingId: "tcg:op05-067",
    cardId: "op05-067",
    name: "Zoro-Juurou",
    setCode: "op05",
    collectorNumber: "OP05-067",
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

function renderScanner(game: "onepiece" | "gundam", cards: typeof catalog) {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    game,
    cards.map((row) => ({
      game,
      ...row,
      nameNormalized: normalizePrintingName(row.name),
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
        game={game}
        nameIndex={cardNameIndex(cards.map((row) => row.name))}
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

  return { frame, view, onScanPrinting }
}

test("Gundam rejects a shared starter code alone and adds the matching title and code", () => {
  const { frame, view, onScanPrinting } = renderScanner("gundam", [
    {
      printingId: "tcg:intervention",
      cardId: "ST07-013",
      name: "Armed Intervention",
      setCode: "st07",
      collectorNumber: "ST07-013",
    },
  ])
  const bottomLines = [
    { text: "ST07-013", x: 470, y: 175, width: 150, height: 24, angle: 0, confidence: 1 },
  ]
  frame({ bottomLines })
  frame({ bottomLines })
  expect(onScanPrinting).not.toHaveBeenCalled()
  frame({
    bottomLines,
    lines: [
      {
        text: "Armed Intervention",
        x: 160,
        y: 660,
        width: 280,
        height: 28,
        angle: 0,
        confidence: 1,
      },
    ],
  })
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:intervention" }),
  )
  view.unmount()
})

test("shared ST code: wrong-layout and refuted-art reads never add; the genuine card adds; glare does not block forever", () => {
  const { frame, view, onScanPrinting } = renderScanner("onepiece", catalog)
  frame(wrongLayoutFrame)
  frame(wrongLayoutFrame)
  frame(wrongLayoutFrame)
  expect(onScanPrinting).not.toHaveBeenCalled()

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

test("a refuted-art frame never counts toward the next code-only frame's vote", () => {
  const { frame, view, onScanPrinting } = renderScanner("onepiece", catalog)
  frame(codeOnlyGundamFrame("ffffffffffffffff"))
  frame(codeOnlyGundamFrame())
  expect(onScanPrinting).not.toHaveBeenCalled()
  view.unmount()
})

test("a name spanning several cards never adds the default; the code picks the card; a unique name adds", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    catalog.map((row) => ({
      game: "onepiece",
      ...row,
      nameNormalized: normalizePrintingName(row.name),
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
  const rocksNameOnly: Partial<CardPhotoText> = {
    lines: [
      { text: "CHARACTER", x: 240, y: 850, width: 160, height: 22, angle: 0, confidence: 1 },
      { text: "Rocks.D.Xebec", x: 120, y: 880, width: 300, height: 30, angle: 0, confidence: 1 },
      { text: "Rocks Pirates", x: 200, y: 916, width: 200, height: 22, angle: 0, confidence: 1 },
    ],
    bottomLines: [],
  }
  frame(rocksNameOnly)
  frame(rocksNameOnly)
  frame(rocksNameOnly)
  expect(onScanPrinting).not.toHaveBeenCalled()
  const rocksCoded: Partial<CardPhotoText> = {
    ...rocksNameOnly,
    bottomLines: [
      { text: "OP17-118", x: 470, y: 965, width: 150, height: 24, angle: 0, confidence: 1 },
    ],
  }
  frame({ ...rocksCoded, cardCorners: undefined })
  frame(rocksNameOnly)
  expect(onScanPrinting).not.toHaveBeenCalled()
  frame(rocksCoded)
  frame(rocksCoded)
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:op17-118" }),
  )
  view.unmount()
})

test("invalid collector codes on an ambiguous name never add, from fresh state", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    catalog.map((row) => ({
      game: "onepiece",
      ...row,
      nameNormalized: normalizePrintingName(row.name),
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
  const rocksNameOnly: Partial<CardPhotoText> = {
    lines: [
      { text: "CHARACTER", x: 240, y: 850, width: 160, height: 22, angle: 0, confidence: 1 },
      { text: "Rocks.D.Xebec", x: 120, y: 880, width: 300, height: 30, angle: 0, confidence: 1 },
      { text: "Rocks Pirates", x: 200, y: 916, width: 200, height: 22, angle: 0, confidence: 1 },
    ],
    bottomLines: [],
  }
  const titleOnlyCode = {
    lines: [
      ...(rocksNameOnly.lines ?? []),
      { text: "OP17-0390", x: 470, y: 920, width: 150, height: 24, angle: 0, confidence: 1 },
    ],
    bottomLines: [],
  }
  frame(titleOnlyCode)
  frame(titleOnlyCode)
  expect(onScanPrinting).not.toHaveBeenCalled()
  const realSetWrongNumber: Partial<CardPhotoText> = {
    ...rocksNameOnly,
    bottomLines: [
      { text: "OP17-999", x: 470, y: 965, width: 150, height: 24, angle: 0, confidence: 1 },
    ],
  }
  frame(realSetWrongNumber)
  frame(realSetWrongNumber)
  frame(realSetWrongNumber)
  expect(onScanPrinting).not.toHaveBeenCalled()
  const nonexistentSet: Partial<CardPhotoText> = {
    ...rocksNameOnly,
    bottomLines: [
      { text: "OP99-999", x: 470, y: 965, width: 150, height: 24, angle: 0, confidence: 1 },
    ],
  }
  frame(nonexistentSet)
  frame(nonexistentSet)
  frame(nonexistentSet)
  expect(onScanPrinting).not.toHaveBeenCalled()
  view.unmount()
})

test("a unique-name read adds without a code, from fresh state", () => {
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "onepiece",
    catalog.map((row) => ({
      game: "onepiece",
      ...row,
      nameNormalized: normalizePrintingName(row.name),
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
  const zoroNameOnly: Partial<CardPhotoText> = {
    lines: [
      { text: "CHARACTER", x: 240, y: 850, width: 160, height: 22, angle: 0, confidence: 1 },
      { text: "Zoro-Juurou", x: 120, y: 880, width: 260, height: 30, angle: 0, confidence: 1 },
      { text: "Straw Hat Crew", x: 200, y: 916, width: 220, height: 22, angle: 0, confidence: 1 },
    ],
    bottomLines: [],
  }
  frame(zoroNameOnly)
  frame(zoroNameOnly)
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:op05-067" }),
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
      nameNormalized: normalizePrintingName(row.name),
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
  frame({ ...genuineFrame, artHash: "ffffffffffffffff" })
  expect(onScanPrinting).not.toHaveBeenCalled()
  frame(genuineFrame)
  expect(onScanPrinting).toHaveBeenCalledWith(
    expect.objectContaining({ printingId: "tcg:st07-013" }),
  )
  view.unmount()
})

test("pokemon keeps its original two-frame vote when a peeking card shares the band", () => {
  expect(
    safeVoteAdd({
      printingLevelIdentity: true,
      usesCollectorCodes: false,
      collectorNumber: undefined,
      conflictingNames: 1,
      sublineSuspect: false,
    }),
  ).toBe(true)
  expect(
    safeVoteAdd({
      printingLevelIdentity: true,
      usesCollectorCodes: true,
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
