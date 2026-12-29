import { AppState } from "react-native"

import { analyticsEnabled, analyticsId, resetAnalyticsId, setAnalyticsEnabled } from "./analytics"
import { storage } from "./storage"

const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
const storedText = () =>
  storage
    .getAllKeys()
    .map((key) => storage.getString(key) ?? "")
    .join("\n")

beforeAll(() => {
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "phc_test"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.test"
})

afterEach(() => setAnalyticsEnabled(false))

const appStateListeners = jest.spyOn(AppState, "addEventListener")
const foreground = () =>
  appStateListeners.mock.calls.forEach(([type, listener]) => {
    if (type === "change") listener("active")
  })

it("drops the old analytics ID everywhere, including the SDK's own saved state", async () => {
  setAnalyticsEnabled(true)
  await settle()
  const before = analyticsId()
  if (!before) throw new Error("Analytics never got an ID")
  expect(storedText()).toContain(`"anonymous_id":"${before}"`)

  resetAnalyticsId()
  await settle()

  const after = analyticsId()
  expect(after).toBeTruthy()
  expect(after).not.toBe(before)
  expect(analyticsEnabled()).toBe(true)
  expect(storedText()).toContain(`"anonymous_id":"${after}"`)
  expect(storedText()).not.toContain(before)

  // why: the SDK never drops its app-state listener, so the replaced client wakes too and saves its whole state.
  const writes = jest.spyOn(storage, "set")
  foreground()
  await settle()
  expect(writes).toHaveBeenCalled()
  expect(JSON.stringify(writes.mock.calls)).not.toContain(before)
})

it("forgets the ID without turning analytics on for a player who left it off", () => {
  setAnalyticsEnabled(true)
  setAnalyticsEnabled(false)
  expect(analyticsId()).toBeTruthy()

  resetAnalyticsId()

  expect(analyticsId()).toBeNull()
  expect(analyticsEnabled()).toBe(false)
})
