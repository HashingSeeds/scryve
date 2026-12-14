import { Platform } from "react-native"
import { act, renderHook } from "@testing-library/react-native"

import { SESSION_SYNC_GRACE_MS, usePendingAuthAction } from "./usePendingAuthAction"

let mockAuth = { authVisible: false, authDismissing: false, authAttempt: 0, isSignedIn: false }
jest.mock("./AuthContext", () => ({
  useAuthAccess: () => mockAuth,
}))

describe("usePendingAuthAction", () => {
  const originalOS = Platform.OS

  beforeEach(() => {
    jest.useFakeTimers()
    Platform.OS = "ios"
    mockAuth = { authVisible: false, authDismissing: false, authAttempt: 0, isSignedIn: false }
  })

  afterEach(() => {
    Platform.OS = originalOS
    jest.useRealTimers()
  })

  it("runs onContinue once sign-in finishes and native dismissal completes", () => {
    const onContinue = jest.fn()
    const triggerAuth = jest.fn(() => {
      mockAuth = { ...mockAuth, authVisible: true, authAttempt: mockAuth.authAttempt + 1 }
    })
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePendingAuthAction({ ready, onContinue }),
      { initialProps: { ready: false } },
    )

    act(() => result.current.start(triggerAuth))
    expect(triggerAuth).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBe(true)
    rerender({ ready: false })
    expect(onContinue).not.toHaveBeenCalled()

    mockAuth = { ...mockAuth, authVisible: false, authDismissing: true, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).not.toHaveBeenCalled()

    mockAuth = { ...mockAuth, authVisible: false, authDismissing: false, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBe(false)
  })

  it("cancels if sign-in closes and no session arrives within the grace window", () => {
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePendingAuthAction({ ready, onContinue }),
      { initialProps: { ready: false } },
    )

    act(() => result.current.start(jest.fn()))
    mockAuth = { ...mockAuth, authVisible: true, authAttempt: 1 }
    rerender({ ready: false })
    mockAuth = { ...mockAuth, authVisible: false }
    rerender({ ready: false })

    act(() => jest.advanceTimersByTime(SESSION_SYNC_GRACE_MS))
    expect(result.current.pending).toBe(false)

    mockAuth = { ...mockAuth, authVisible: false, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).not.toHaveBeenCalled()
  })

  it("does not time out after 5 seconds on web while Clerk's web modal stays open", () => {
    Platform.OS = "web"
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePendingAuthAction({ ready, onContinue }),
      { initialProps: { ready: false } },
    )

    act(() => result.current.start(jest.fn()))
    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 1 }
    rerender({ ready: false })

    act(() => jest.advanceTimersByTime(SESSION_SYNC_GRACE_MS * 3))
    expect(result.current.pending).toBe(true)

    mockAuth = { ...mockAuth, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).toHaveBeenCalledTimes(1)
  })

  it("triggers onNextStep even when it arrives on a later render after sign-in, and cancels if dismissed", () => {
    const onNextStep = jest.fn()
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready, stepActive, next }: { ready: boolean; stepActive: boolean; next?: () => void }) =>
        usePendingAuthAction({ ready, stepActive, onNextStep: next, onContinue }),
      {
        initialProps: {
          ready: false,
          stepActive: false,
          next: undefined as (() => void) | undefined,
        },
      },
    )

    act(() => result.current.start(jest.fn()))
    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 1, isSignedIn: true }
    rerender({ ready: false, stepActive: false, next: undefined })
    expect(onNextStep).not.toHaveBeenCalled()

    rerender({ ready: false, stepActive: false, next: onNextStep })
    expect(onNextStep).toHaveBeenCalledTimes(1)
    expect(onContinue).not.toHaveBeenCalled()

    rerender({ ready: false, stepActive: true, next: onNextStep })
    rerender({ ready: false, stepActive: false, next: onNextStep })
    expect(result.current.pending).toBe(false)

    rerender({ ready: true, stepActive: false, next: undefined })
    expect(onContinue).not.toHaveBeenCalled()
  })

  it("keeps the action pending when the username step completes before ready turns true", () => {
    const onNextStep = jest.fn()
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready, stepActive, next }: { ready: boolean; stepActive: boolean; next?: () => void }) =>
        usePendingAuthAction({ ready, stepActive, onNextStep: next, onContinue }),
      {
        initialProps: {
          ready: false,
          stepActive: false,
          next: undefined as (() => void) | undefined,
        },
      },
    )

    act(() => result.current.start(jest.fn()))
    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 1, isSignedIn: true }
    rerender({ ready: false, stepActive: false, next: onNextStep })
    expect(onNextStep).toHaveBeenCalledTimes(1)

    rerender({ ready: false, stepActive: true, next: onNextStep })
    rerender({ ready: false, stepActive: false, next: undefined })
    expect(result.current.pending).toBe(true)
    expect(onContinue).not.toHaveBeenCalled()

    rerender({ ready: true, stepActive: false, next: undefined })
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBe(false)
  })

  it("cancels if a newer sign-in attempt starts from elsewhere", () => {
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePendingAuthAction({ ready, onContinue }),
      { initialProps: { ready: false } },
    )

    act(() => result.current.start(jest.fn()))
    mockAuth = { ...mockAuth, authVisible: true, authAttempt: 1 }
    rerender({ ready: false })
    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 1 }
    rerender({ ready: false })
    mockAuth = { ...mockAuth, authVisible: true, authAttempt: 2 }
    rerender({ ready: false })
    expect(result.current.pending).toBe(false)

    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 2, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).not.toHaveBeenCalled()
  })

  it("does not run onContinue after explicit cancel", () => {
    const onContinue = jest.fn()
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePendingAuthAction({ ready, onContinue }),
      { initialProps: { ready: false } },
    )

    act(() => result.current.start(jest.fn()))
    act(() => result.current.cancel())
    mockAuth = { ...mockAuth, authVisible: false, isSignedIn: true }
    rerender({ ready: true })
    expect(onContinue).not.toHaveBeenCalled()
  })
})
