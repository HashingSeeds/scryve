import { type ComponentProps, type memo, Profiler } from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CardSearchScreen } from "@/features/decks/CardSearchScreen"
import { ThemeProvider } from "@/theme/context"

import { expectWithinBudget } from "./budget"

const mockRenderCounts = new Map<string, number>()
function mockRecordRender(name: string) {
  mockRenderCounts.set(name, (mockRenderCounts.get(name) ?? 0) + 1)
}

jest.mock("@legendapp/list/react-native", () => require("../support/legendListAsFlatList"))
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: jest.fn(), query: jest.fn() }),
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
jest.mock("@/features/decks/useCardNameIndex", () => ({ useCardNameIndex: () => undefined }))
jest.mock("@/features/decks/useMagicCards", () => ({ useMagicCards: () => undefined }))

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

describe("card filter sheet render budget", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("toggling one filter pill in CardSearchScreen re-renders only its group", async () => {
    const view = render(
      <Profiler id="card-filters" onRender={() => mockRecordRender("commits")}>
        <ThemeProvider initialContext="dark">
          <CardSearchScreen
            game="mtg"
            format="commander"
            initialSection="commander"
            commanderCards={[]}
            onAdd={jest.fn()}
            onClose={jest.fn()}
          />
        </ThemeProvider>
      </Profiler>,
    )

    fireEvent.press(view.getByTestId("card-filters-button"))
    await act(async () => {
      jest.runOnlyPendingTimers()
    })

    const renderedGroups = [...mockRenderCounts.keys()].filter((key) =>
      key.startsWith("CardFilterGroup "),
    )
    expect(renderedGroups.length).toBeGreaterThanOrEqual(2)

    const pill = view.getByTestId("card-filter-rarity-rare")
    mockRenderCounts.clear()

    fireEvent.press(pill)
    await act(async () => {
      jest.runOnlyPendingTimers()
    })

    expectWithinBudget(Object.fromEntries(mockRenderCounts), {
      "commits": 6,
      "CardFilterGroup rarity": 1,
    })
  })
})
