import { type ComponentProps, type memo, Profiler } from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CardScanner } from "@/features/decks/CardScanner"
import { ThemeProvider } from "@/theme/context"

import { expectWithinBudget } from "./budget"

const mockRenderCounts = new Map<string, number>()
function mockRecordRender(name: string) {
  mockRenderCounts.set(name, (mockRenderCounts.get(name) ?? 0) + 1)
}

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}))
jest.mock("../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../modules/card-text-reader"),
  CardTextCamera: () => {
    const { View } = jest.requireActual<typeof import("react-native")>("react-native")
    return <View testID="camera" />
  },
}))
jest.mock("@/features/decks/useMagicCards", () => ({
  useMagicCards: () => undefined,
  useMagicCardsFailed: () => false,
}))
jest.mock("@/components/Header", () => ({
  ...jest.requireActual("@/components/Header"),
  Header: () => {
    mockRecordRender("scanner")
    return null
  },
}))
jest.mock("@/features/decks/CardFilterGroup", () => {
  const { memo: rememo }: typeof import("react") = jest.requireActual("react")
  const actual: typeof import("@/features/decks/CardFilterGroup") = jest.requireActual(
    "@/features/decks/CardFilterGroup",
  )
  const { type: GroupView, compare } = actual.CardFilterGroup as typeof actual.CardFilterGroup & {
    compare: Parameters<typeof memo>[1]
  }
  const CountedGroup = (props: ComponentProps<typeof actual.CardFilterGroup>) => {
    mockRecordRender(`CardFilterGroup ${props.filter.id}`)
    return GroupView(props)
  }
  return { ...actual, CardFilterGroup: rememo(CountedGroup, compare) }
})

it("picking what to look for re-renders its own group and never the scanner", async () => {
  const view = render(
    <Profiler id="looking-for" onRender={() => mockRecordRender("commits")}>
      <ThemeProvider initialContext="dark">
        <CardScanner
          game="mtg"
          nameIndex={undefined}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={jest.fn()}
          onScanPrinting={jest.fn()}
          onClose={jest.fn()}
          canLookFor
        />
      </ThemeProvider>
    </Profiler>,
  )
  const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } }
  fireEvent(view.getByTestId("camera"), "layout", layout)
  fireEvent(view.getByTestId("card-scan-frame-slot"), "layout", layout)
  fireEvent.press(view.getByTestId("card-scan-settings"))
  fireEvent.press(view.getByTestId("card-scan-looking-for"))
  await act(async () => undefined)
  mockRenderCounts.clear()

  fireEvent.press(view.getByTestId("card-filter-rarity-rare"))
  await act(async () => undefined)

  expectWithinBudget(Object.fromEntries(mockRenderCounts), {
    "commits": 1,
    "CardFilterGroup rarity": 1,
  })
})
