import { AppState, type AppStateStatus } from "react-native"
import { router, useRootNavigationState } from "expo-router"
import { act, render } from "@testing-library/react-native"
import i18n from "i18next"

import { QuickActionsSync } from "./QuickActionsSync"
import {
  addQuickActionListener,
  consumeInitialQuickAction,
  setQuickActions,
} from "../../../modules/quick-actions"

jest.mock("../../../modules/quick-actions", () => ({
  quickActionsAvailable: true,
  setQuickActions: jest.fn(async () => undefined),
  consumeInitialQuickAction: jest.fn(() => null),
  addQuickActionListener: jest.fn(() => jest.fn()),
}))

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useRootNavigationState: jest.fn(() => ({ key: "root" })),
}))

describe("QuickActionsSync", () => {
  const originalState = AppState.currentState
  let appStateListener: ((state: AppStateStatus) => void) | undefined
  let quickActionListener: ((id: string) => void) | undefined

  beforeEach(() => {
    jest.clearAllMocks()
    appStateListener = undefined
    quickActionListener = undefined
    Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" })
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      appStateListener = listener as (state: AppStateStatus) => void
      return { remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>
    })
    jest.mocked(consumeInitialQuickAction).mockReturnValue(null)
    jest.mocked(addQuickActionListener).mockImplementation((cb) => {
      quickActionListener = cb
      return jest.fn()
    })
    jest.mocked(useRootNavigationState).mockReturnValue({ key: "root" } as never)
  })

  afterEach(() => {
    Object.defineProperty(AppState, "currentState", { configurable: true, value: originalState })
    jest.restoreAllMocks()
  })

  it("registers shortcuts while active and refreshes on foreground or language change", async () => {
    Object.defineProperty(AppState, "currentState", { configurable: true, value: "background" })
    render(<QuickActionsSync />)
    expect(setQuickActions).not.toHaveBeenCalled()

    Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" })
    act(() => appStateListener?.("active"))
    expect(setQuickActions).toHaveBeenCalledTimes(1)

    await act(async () => {
      i18n.emit("languageChanged", "es")
    })
    expect(setQuickActions).toHaveBeenCalledTimes(2)
  })

  it("waits for root navigation readiness before handling a cold-start or warm action", () => {
    jest.mocked(consumeInitialQuickAction).mockReturnValueOnce("search-cards")
    jest.mocked(useRootNavigationState).mockReturnValue(undefined as never)

    const view = render(<QuickActionsSync />)
    expect(router.navigate).not.toHaveBeenCalled()

    jest.mocked(useRootNavigationState).mockReturnValue({ key: "root" } as never)
    view.rerender(<QuickActionsSync />)
    expect(router.navigate).toHaveBeenCalledTimes(1)
    expect(router.navigate).toHaveBeenCalledWith({
      pathname: "/cards",
      params: { focus: expect.any(String) },
    })

    act(() => quickActionListener?.("new-game"))
    expect(router.navigate).toHaveBeenCalledTimes(2)
    expect(router.navigate).toHaveBeenLastCalledWith("/game/new?mode=local")
  })
})
