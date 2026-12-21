import { View } from "react-native"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"

import {
  supportsCardScanning,
  supportsDeckScanning,
  SYSTEM_COMMERCE_CAPABILITIES,
} from "@/features/collection/systemCapabilities"
import { syncLocalCards } from "@/features/rules/localCards"
import { ThemeProvider } from "@/theme/context"

import { CardSearchScreen } from "./CardSearchScreen"
import { encodeLocalCards } from "../../../convex/lib/localCards"
import type { CardPhotoText } from "../../../modules/card-text-reader"

const mockAction = jest.fn()
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction, query: jest.fn() }),
  useAction: () => jest.fn(),
  useQuery: () => undefined,
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
let mockOnText: ((event: { nativeEvent: CardPhotoText }) => void) | undefined
jest.mock("../../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../../modules/card-text-reader"),
  canReadCardText: true,
  CardTextCamera: (props: { onText: NonNullable<typeof mockOnText> }) => {
    mockOnText = props.onText
    return null
  },
  scanHaptic: jest.fn(),
  prepareScanHaptics: jest.fn(),
}))
jest.mock("./cardTextLayout", () => ({
  cardIsUpsideDown: () => false,
  framedRowsFromCardTop: (photo: CardPhotoText) => photo.lines.map((line) => [line.text]),
  outlinedCardInView: () => undefined,
  framedLineObjectsFromCardBottom: (photo: CardPhotoText) => photo.bottomLines ?? [],
  framedLinesFromCardBottom: (photo: CardPhotoText) =>
    (photo.bottomLines ?? []).map((line) => line.text),
}))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))

const LORCANA_CARDS = [
  ["1", "Mickey Mouse - Brave Little Tailor", "Character"],
  ["2", "Mickey Mouse - Wayward Sorcerer", "Character"],
  ["3", "Judy Hopps - Lead Detective", "Character"],
  ["4", "Olaf - Helping Hand", "Character"],
  ["5", "Helping Hand", "Action"],
  ["6", "Lantern", "Item"],
] as const

async function syncLorcana() {
  const pack = encodeLocalCards(
    "v1",
    LORCANA_CARDS.map(([cardId, name, category]) => ({
      cardId,
      name,
      category,
      identityNamespace: "lorcanajson-card",
      providerCardId: cardId,
      printingId: `${cardId}-first-printing`,
      setCode: "1",
      collectorNumber: cardId,
      rarity: "Common",
    })),
  )
  await syncLocalCards("lorcana", {
    fetcher: jest.fn().mockResolvedValue(new Response(pack)),
    now: Date.now(),
  })
}

function line(text: string, y: number) {
  return { text, x: 0, y, width: 100, height: 20, angle: 0, confidence: 1 }
}

/** why: a card counts once it holds for two frames and then leaves the frame. */
function scan(title: readonly string[], bottom: readonly string[] = []) {
  const frame = {
    width: 960,
    height: 1280,
    lines: title.map((text, index) => line(text, index * 20)),
    bottomLines: bottom.map((text, index) => line(text, 1100 + index * 20)),
  }
  jest.useFakeTimers()
  for (const nativeEvent of [
    frame,
    frame,
    ...Array(4).fill({ width: 960, height: 1280, lines: [] }),
  ])
    act(() => {
      mockOnText?.({ nativeEvent })
      jest.advanceTimersByTime(0)
    })
  jest.useRealTimers()
}

async function openScanner(onAdd = jest.fn(), onRemove?: jest.Mock) {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen
        game="lorcana"
        format="core"
        onAdd={onAdd}
        onRemove={onRemove}
        onGameChange={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  const button = await waitFor(() => view.getByTestId("card-scan-button"))
  fireEvent.press(button)
  const layout = { x: 0, y: 0, width: 400, height: 700 }
  for (const laidOut of view.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout))
    fireEvent(laidOut, "layout", { nativeEvent: { layout }, persist: () => undefined })
  await waitFor(() => expect(mockOnText).toBeDefined())
  return { view, onAdd }
}

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined)
  mockOnText = undefined
  mockAction.mockReset()
})

it("hides the Lorcana deck scanner until the offline card file is on the device", async () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen game="lorcana" format="core" onAdd={jest.fn()} onClose={jest.fn()} />
    </ThemeProvider>,
  )
  expect(view.queryByTestId("card-scan-button")).toBeNull()
  view.unmount()
})

it("adds Lorcana cards to a deck list by canonical name with no printing", async () => {
  await syncLorcana()
  const { view, onAdd } = await openScanner()
  expect(view.getByTestId("card-scan-system").props.accessibilityRole).toBeUndefined()

  scan(["MICKEY MOUSE"], ["2/10"])
  scan(["MICKEY MOUSE", "Storyborn • Hero"])
  scan(["MICKEY MOUSE", "Brave Little Tailor", "Storyborn • Hero • Prince"], ["13/PD1 • EN • 14"])
  scan(["OLAF", "Helping Hand", "Storyborn • Hero • Ally"])
  scan(["Helping Hand", "Action"])
  scan(["Lantern", "Item"])
  await act(async () => fireEvent.press(view.getByText("Done")))

  const added = onAdd.mock.calls.map(([entry]) => entry)
  expect(added.map((entry) => entry.name)).toEqual([
    "Mickey Mouse - Brave Little Tailor",
    "Olaf - Helping Hand",
    "Helping Hand",
    "Lantern",
  ])
  for (const entry of added) {
    expect(entry).toMatchObject({ game: "lorcana", identityNamespace: "lorcanajson-card" })
    expect(entry.printingId).toBeUndefined()
    expect(entry).not.toHaveProperty("finish")
  }
  expect(added[0]).toMatchObject({ cardId: "1", section: "main" })
  expect(mockAction).not.toHaveBeenCalled()
})

it("removes each copy of a Lorcana card scanned twice and marked wrong", async () => {
  await syncLorcana()
  const onRemove = jest.fn()
  const { view, onAdd } = await openScanner(jest.fn(), onRemove)
  scan(["Lantern", "Item"])
  scan(["Lantern", "Item"])
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2))

  fireEvent.press(view.getByTestId("card-scan-review"))
  const list = view.getByTestId("card-scan-review-list")
  for (const index of [1, 0]) {
    const rows = within(list).getAllByTestId(/^card-scan-review-row-\d+$/)
    fireEvent(within(rows[index]).getByRole("button"), "longPress")
    await act(async () =>
      fireEvent.press(within(view.getByTestId("card-scan-review-menu")).getByText("Remove")),
    )
  }
  expect(onRemove).toHaveBeenCalledTimes(2)
  expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ name: "Lantern" }))
})

it("keeps Lorcana out of collection scanning while other games keep theirs", () => {
  expect(supportsCardScanning("lorcana")).toBe(false)
  expect(supportsDeckScanning("lorcana")).toBe(true)
  expect(supportsCardScanning("mtg")).toBe(true)
  expect(supportsDeckScanning("pokemon")).toBe(true)
  for (const [game, capabilities] of Object.entries(SYSTEM_COMMERCE_CAPABILITIES)) {
    if (supportsDeckScanning(game))
      expect([game, capabilities.scanProfile]).toEqual([game, expect.any(String)])
  }
})
