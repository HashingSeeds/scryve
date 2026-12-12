import { useFonts } from "expo-font"
import { SplashScreen } from "expo-router"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { reportCrash } from "@/utils/crashReporting"

import {
  LAUNCH_DEADLINE_MS,
  LAUNCH_FALLBACK_REVEAL_MS,
  useLaunchReadiness,
} from "./useLaunchReadiness"

jest.mock("expo-router", () => ({
  SplashScreen: { hideAsync: jest.fn(() => Promise.resolve()) },
}))
jest.mock("expo-font", () => ({ useFonts: jest.fn() }))
jest.mock("@/utils/crashReporting", () => ({ reportCrash: jest.fn() }))

const mockLanguage = { i18n: { isInitialized: true }, languageLoaded: Promise.resolve() }
jest.mock("@/i18n", () => ({
  get i18n() {
    return mockLanguage.i18n
  },
  get languageLoaded() {
    return mockLanguage.languageLoaded
  },
}))

const useFontsMock = jest.mocked(useFonts)
const reportCrashMock = jest.mocked(reportCrash)
const hideSplashMock = jest.mocked(SplashScreen.hideAsync)

describe("useLaunchReadiness", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    useFontsMock.mockReturnValue([false, null])
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("hands a normal fast launch straight from the native splash without blocking on runtime card-symbol fonts", () => {
    useFontsMock.mockReturnValue([false, null])

    const hook = renderHook(() => useLaunchReadiness())

    expect(hook.result.current).toBe(true)
    expect(hideSplashMock).toHaveBeenCalledTimes(1)

    hook.rerender({})
    expect(hideSplashMock).toHaveBeenCalledTimes(1)
  })

  it("waits for a language that loads after launch, such as a web language chunk", async () => {
    let finishLoading = () => {}
    mockLanguage.i18n = { isInitialized: false }
    mockLanguage.languageLoaded = new Promise<void>((resolve) => (finishLoading = resolve))
    useFontsMock.mockReturnValue([false, null])

    const hook = renderHook(() => useLaunchReadiness())
    expect(hook.result.current).toBe(false)

    await act(async () => finishLoading())
    expect(hook.result.current).toBe(true)

    mockLanguage.i18n = { isInitialized: true }
    mockLanguage.languageLoaded = Promise.resolve()
  })

  it("reports the error when runtime fonts fail to load", async () => {
    const fontError = new Error("font unavailable")
    useFontsMock.mockReturnValue([false, fontError])

    const hook = renderHook(() => useLaunchReadiness())

    await waitFor(() => expect(hook.result.current).toBe(true))
    expect(reportCrashMock).toHaveBeenCalledWith(fontError)
  })

  it("reveals the React launch fallback after 700ms and enters the degraded path at 8000ms when language stalls", () => {
    jest.useFakeTimers()
    mockLanguage.i18n = { isInitialized: false }
    mockLanguage.languageLoaded = new Promise<void>(() => {})
    useFontsMock.mockReturnValue([false, null])

    try {
      const hook = renderHook(() => useLaunchReadiness())

      act(() => void jest.advanceTimersByTime(LAUNCH_FALLBACK_REVEAL_MS - 1))
      expect(hook.result.current).toBe(false)
      expect(hideSplashMock).not.toHaveBeenCalled()

      act(() => void jest.advanceTimersByTime(1))
      expect(hook.result.current).toBe(false)
      expect(hideSplashMock).toHaveBeenCalledTimes(1)

      act(() => void jest.advanceTimersByTime(LAUNCH_DEADLINE_MS - LAUNCH_FALLBACK_REVEAL_MS - 1))
      expect(hook.result.current).toBe(false)

      act(() => void jest.advanceTimersByTime(1))
      expect(hook.result.current).toBe(true)
      expect(hideSplashMock).toHaveBeenCalledTimes(1)
    } finally {
      mockLanguage.i18n = { isInitialized: true }
      mockLanguage.languageLoaded = Promise.resolve()
    }
  })
})
