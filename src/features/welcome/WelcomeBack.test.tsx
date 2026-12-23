import { act, fireEvent, render } from "@testing-library/react-native"
import type { FunctionReference } from "convex/server"

import { AUTH_LOAD_TIMEOUT_MS } from "@/features/auth/authLoadTimeout"
import { ThemeProvider } from "@/theme/context"

import { WelcomeBack } from "./WelcomeBack"

const mockResults: Record<string, unknown> = {}

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server")
  return {
    useQuery: (query: FunctionReference<"query">) => {
      const result = mockResults[getFunctionName(query)]
      if (result instanceof Error) throw result
      return result
    },
  }
})
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => ({}) }))
jest.mock("@/features/connected/useConnectedProfile", () => ({
  ConnectedProfileProvider: ({ children }: { children: React.ReactNode }) => children,
  useConnectedProfile: () => ({ status: "ready" }),
}))
jest.mock("@/features/collection/collectionView", () => ({ collectionTotals: () => [] }))

const EMPTY_ACCOUNT = {
  "decks:listMine": { decks: [] },
  "history:entries": { page: [], isDone: true },
  "events:mine": [],
  "entitlements:current": { proDecksLimit: false },
}

function open(results: Record<string, unknown>) {
  for (const key of Object.keys(mockResults)) delete mockResults[key]
  Object.assign(mockResults, results)
  const onEmpty = jest.fn()
  const onContinue = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <WelcomeBack ownerId="user_1" onEmpty={onEmpty} onContinue={onContinue} />
    </ThemeProvider>,
  )
  return { view, onEmpty, onContinue }
}

describe("WelcomeBack", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("shows what the account holds and continues with its newest deck", () => {
    const deck = { game: "mtg", format: "commander" }
    const { view, onEmpty, onContinue } = open({
      ...EMPTY_ACCOUNT,
      "decks:listMine": { decks: [deck] },
    })
    expect(view.getByText("Decks")).toBeTruthy()
    expect(view.queryByText("Events")).toBeNull()
    fireEvent.press(view.getByTestId("welcome-back-continue"))
    expect(onContinue).toHaveBeenCalledWith(deck)
    expect(onEmpty).not.toHaveBeenCalled()
  })

  it("sends an empty account to the questions, but not a paid one whose cards are still downloading", () => {
    expect(open(EMPTY_ACCOUNT).onEmpty).toHaveBeenCalled()

    const paid = open({ ...EMPTY_ACCOUNT, "entitlements:current": { proDecksLimit: true } })
    expect(paid.onEmpty).not.toHaveBeenCalled()
    expect(paid.view.getByTestId("welcome-back-continue")).toBeTruthy()
  })

  it.each([
    ["never answers", {}, AUTH_LOAD_TIMEOUT_MS],
    ["fails", { "decks:listMine": new Error("down") }, 0],
  ])("offers Continue when the account %s", (_, results, waitMs) => {
    jest.spyOn(console, "error").mockImplementation(() => undefined)
    const { view, onContinue } = open(results)
    act(() => jest.advanceTimersByTime(waitMs))
    fireEvent.press(view.getByTestId("welcome-back-continue"))
    expect(onContinue).toHaveBeenCalledWith()
  })
})
