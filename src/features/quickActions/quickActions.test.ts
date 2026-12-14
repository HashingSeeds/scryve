import { Platform } from "react-native"

import {
  buildQuickActions,
  onQuickActionOpened,
  quickActionHref,
  registerQuickActions,
} from "./quickActions"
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

describe("quickActions", () => {
  const originalPlatform = Platform.OS

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(consumeInitialQuickAction).mockReturnValue(null)
    Object.defineProperty(Platform, "OS", { configurable: true, value: originalPlatform })
  })

  afterAll(() => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: originalPlatform })
  })

  it("builds the 4 localized quick actions with platform icons", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" })
    expect(buildQuickActions()).toEqual([
      { id: "new-game", title: "New Game", icon: "plus.circle" },
      { id: "host-game", title: "Host Game", icon: "person.2" },
      { id: "scan-to-join", title: "Scan to Join", icon: "qrcode.viewfinder" },
      { id: "search-cards", title: "Search Cards", icon: "magnifyingglass" },
    ])

    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
    expect(buildQuickActions().map((action) => action.icon)).toEqual([
      "ic_quick_action_new_game",
      "ic_quick_action_host_game",
      "ic_quick_action_scan",
      "ic_quick_action_search_cards",
    ])
  })

  it("maps only allowlisted quick action ids to routes and bumps search-cards focus", () => {
    expect(quickActionHref("new-game")).toBe("/game/new?mode=local")
    expect(quickActionHref("host-game")).toBe("/game/new?mode=connected")
    expect(quickActionHref("scan-to-join")).toBe("/connected/scan")
    const firstCards = quickActionHref("search-cards")
    const secondCards = quickActionHref("search-cards")
    expect(firstCards).toEqual({ pathname: "/cards", params: { focus: expect.any(String) } })
    expect(secondCards).not.toEqual(firstCards)
    expect(quickActionHref("unknown")).toBeNull()
    expect(quickActionHref(null)).toBeNull()
  })

  it("registers items and swallows native setQuickActions errors", async () => {
    await registerQuickActions()
    expect(setQuickActions).toHaveBeenCalledWith(buildQuickActions())

    jest.mocked(setQuickActions).mockRejectedValueOnce(new Error("no foreground activity"))
    await expect(registerQuickActions()).resolves.toBeUndefined()
  })

  it("consumes a cold-start action once and forwards warm actions", () => {
    let listener: ((id: string) => void) | undefined
    const unsubscribe = jest.fn()
    jest.mocked(addQuickActionListener).mockImplementation((cb) => {
      listener = cb
      return unsubscribe
    })
    jest.mocked(consumeInitialQuickAction).mockReturnValueOnce("scan-to-join")

    const open = jest.fn()
    const stopFirst = onQuickActionOpened(open)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith("/connected/scan")
    stopFirst()
    expect(unsubscribe).toHaveBeenCalledTimes(1)

    const stopSecond = onQuickActionOpened(open)
    expect(open).toHaveBeenCalledTimes(1)

    listener?.("host-game")
    listener?.("untrusted")
    expect(open).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenLastCalledWith("/game/new?mode=connected")
    stopSecond()
  })
})
