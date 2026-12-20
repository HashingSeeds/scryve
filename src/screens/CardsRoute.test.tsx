import { router } from "expo-router"
import { act, fireEvent, render } from "@testing-library/react-native"

import CardsRoute from "@/app/cards"
import DecksRoute from "@/app/connected/decks"
import { ThemeProvider } from "@/theme/context"

const mockAction = jest.fn()
let mockParams: { system?: string; focus?: string; tab?: "cards" | "search" } = {}
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction, query: jest.fn().mockResolvedValue([]) }),
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("@/features/decks/useCardNameIndex", () => ({ useCardNameIndex: () => undefined }))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ configured: false, isSignedIn: false, openAuth: jest.fn() }),
}))
jest.mock("@/features/auth/CloudScreen", () => ({ CloudScreen: () => null }))
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn(), push: jest.fn() },
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => mockParams,
}))

it("searches the game picked on the standalone Search tab", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardsRoute />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("collection-filter-button"))
  fireEvent.press(view.getByTestId("collection-filter-system"))
  fireEvent.press(view.getByTestId("collection-filter-system-option-pokemon"))
  fireEvent.changeText(view.getByTestId("card-search-input"), "pikachu")
  await act(async () => jest.advanceTimersByTime(400))
  jest.useRealTimers()
  expect(mockAction).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ game: "pokemon", query: expect.stringContaining("pikachu") }),
  )
})

it("offers no rules from a card search with no results", async () => {
  mockAction.mockResolvedValue([])
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardsRoute />
    </ThemeProvider>,
  )
  fireEvent.changeText(view.getByTestId("card-search-input"), "zzqx")
  for (let waited = 0; !view.queryByText("No cards found.") && waited < 3000; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  expect(view.getByText("No cards found.")).toBeTruthy()
  expect(view.queryByText("Search rules")).toBeNull()
})

it("switches to My cards and back to Search in place, keeping the search", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardsRoute />
    </ThemeProvider>,
  )
  fireEvent.changeText(view.getByTestId("card-search-input"), "bolt")
  fireEvent.press(view.getByTestId("app-tab-cards"))
  expect(view.getByTestId("collection-place-all")).toBeTruthy()
  expect(view.queryByTestId("card-search-input")).toBeNull()
  fireEvent.press(view.getByTestId("app-tab-search"))
  expect(view.getByText("bolt")).toBeTruthy()
  expect(view.queryByTestId("collection-place-all")).toBeNull()
  expect(router.push).not.toHaveBeenCalled()
  expect(router.replace).not.toHaveBeenCalled()
})

it("returns to the Search tab when a new focus param arrives from a quick action", () => {
  mockParams = {}
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardsRoute />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("app-tab-cards"))
  expect(view.queryByTestId("card-search-input")).toBeNull()

  mockParams = { focus: "1" }
  view.rerender(
    <ThemeProvider initialContext="dark">
      <CardsRoute />
    </ThemeProvider>,
  )
  expect(view.getByTestId("card-search-input")).toBeTruthy()
  mockParams = {}
})

it("opens Search on the game My cards is filtered to", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([])
  mockParams = { system: "pokemon" }
  try {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DecksRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("app-tab-search"))
    fireEvent.changeText(view.getByTestId("card-search-input"), "pikachu")
    await act(async () => jest.advanceTimersByTime(400))
    expect(mockAction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ game: "pokemon", query: expect.stringContaining("pikachu") }),
    )
  } finally {
    mockParams = {}
    jest.useRealTimers()
  }
})
