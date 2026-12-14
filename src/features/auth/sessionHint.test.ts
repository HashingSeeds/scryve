import { act, renderHook } from "@testing-library/react-native"

import * as storage from "@/utils/storage"
import { remove, save } from "@/utils/storage"

import {
  clearSessionRecoveryToastCooldown,
  dismissSessionRecoveryToast,
  isSessionRecoveryToastCoolingDown,
  readSessionHint,
  SESSION_RECOVERY_TOAST_COOLDOWN_MS,
  useSessionHint,
  useSessionState,
  writeSessionHint,
} from "./sessionHint"

const KEY = "count.auth.session-hint.v1"
const DISMISSED_KEY = "count.auth.session-recovery-dismissed.v1"
let mockConvexUrl = "https://dev.convex.cloud"
jest.mock("./config", () => ({
  readPublicCloudConfig: () => ({
    configured: true,
    value: { clerkPublishableKey: "pk_test_scope", convexUrl: mockConvexUrl },
  }),
}))

describe("session hint", () => {
  beforeEach(() => {
    remove(KEY)
    remove(DISMISSED_KEY)
    mockConvexUrl = "https://dev.convex.cloud"
  })

  it.each([
    ["missing", undefined],
    ["an empty id", { userId: "" }],
    ["a non-string id", { userId: 7 }],
    ["a malformed record", "user-1"],
    ["an unscoped record", { userId: "user-1" }],
  ])("ignores %s", (_, stored) => {
    if (stored !== undefined) save(KEY, stored)
    expect(readSessionHint()).toBeUndefined()
  })

  it("round-trips a signed-in account, metadata, and explicit sign-out", () => {
    writeSessionHint({
      userId: "user-1",
      lastUserId: "user-1",
      lastHandle: "@ada",
      signedOutByUser: false,
    })
    expect(readSessionHint()).toEqual({
      userId: "user-1",
      lastUserId: "user-1",
      lastHandle: "@ada",
      signedOutByUser: false,
    })
    writeSessionHint({ userId: null, signedOutByUser: true })
    expect(readSessionHint()).toEqual({ userId: null, signedOutByUser: true })
  })

  it("reads legacy session hints that only stored userId", () => {
    save(KEY, { userId: "user-legacy", scope: "pk_test_scope|https://dev.convex.cloud" })
    expect(readSessionHint()).toEqual({ userId: "user-legacy" })
  })

  it("drops the previous hint when a write fails", () => {
    writeSessionHint({ userId: "user-1" })
    const failingSave = jest.spyOn(storage, "save").mockReturnValue(false)
    try {
      writeSessionHint({ userId: null })
    } finally {
      failingSave.mockRestore()
    }
    expect(readSessionHint()).toBeUndefined()
  })

  it("ignores a hint written for another Clerk instance or Convex deployment", () => {
    writeSessionHint({ userId: "user-1" })
    mockConvexUrl = "https://prod.convex.cloud"
    expect(readSessionHint()).toBeUndefined()
  })

  it("offers the launch hint only until Clerk loads", () => {
    writeSessionHint({ userId: "user-1" })
    const { result, rerender } = renderHook(useSessionHint, {
      initialProps: { isLoaded: false, isSignedIn: false, userId: undefined as string | undefined },
    })
    expect(result.current).toEqual({ userId: "user-1" })

    rerender({ isLoaded: true, isSignedIn: true, userId: "user-1" })
    expect(result.current).toBeUndefined()
  })

  it("never offers the launch hint again once Clerk has loaded, as during a sign-out", () => {
    writeSessionHint({ userId: "user-1" })
    const { result, rerender } = renderHook(useSessionHint, {
      initialProps: { isLoaded: false, isSignedIn: false, userId: undefined as string | undefined },
    })
    rerender({ isLoaded: true, isSignedIn: true, userId: "user-2" })
    rerender({ isLoaded: false, isSignedIn: false, userId: undefined })
    expect(result.current).toBeUndefined()
  })

  it("distinguishes silent session expiry from explicit sign-out", () => {
    writeSessionHint({
      userId: "user-1",
      lastUserId: "user-1",
      lastHandle: "@ada",
      signedOutByUser: false,
    })
    const expiredView = renderHook(useSessionState, {
      initialProps: {
        isLoaded: false,
        isSignedIn: false,
        userId: undefined as string | undefined,
        handle: undefined as string | undefined,
        signingOut: false,
      },
    })
    expect(expiredView.result.current.expiredAccount).toBeUndefined()

    expiredView.rerender({
      isLoaded: true,
      isSignedIn: false,
      userId: undefined,
      handle: undefined,
      signingOut: false,
    })
    expect(expiredView.result.current.expiredAccount).toEqual({
      userId: "user-1",
      handle: "@ada",
    })
    expect(readSessionHint()).toEqual({
      userId: null,
      lastUserId: "user-1",
      lastHandle: "@ada",
      signedOutByUser: false,
    })

    expiredView.rerender({
      isLoaded: true,
      isSignedIn: true,
      userId: "user-1",
      handle: "@ada",
      signingOut: false,
    })
    expect(expiredView.result.current.expiredAccount).toBeUndefined()

    act(() => writeSessionHint({ userId: null, signedOutByUser: true }))
    expiredView.rerender({
      isLoaded: true,
      isSignedIn: false,
      userId: undefined,
      handle: undefined,
      signingOut: true,
    })
    expect(expiredView.result.current.expiredAccount).toBeUndefined()
    expect(readSessionHint()).toEqual({ userId: null, signedOutByUser: true })
  })

  it("never reports a legacy signed-out hint as an expired session", () => {
    save(KEY, { userId: null, scope: "pk_test_scope|https://dev.convex.cloud" })
    const { result } = renderHook(useSessionState, {
      initialProps: { isLoaded: true, isSignedIn: false, userId: undefined },
    })
    expect(result.current.expiredAccount).toBeUndefined()
  })

  it("leaves the hint alone while Clerk is loading or has not reported a user id", () => {
    writeSessionHint({ userId: "user-1" })
    const { rerender } = renderHook(useSessionHint, {
      initialProps: { isLoaded: false, isSignedIn: false, userId: undefined as string | undefined },
    })
    rerender({ isLoaded: true, isSignedIn: true, userId: undefined })
    expect(readSessionHint()).toEqual({ userId: "user-1" })
  })

  it("tracks Play toast cooldown per account and clears on sign-in", () => {
    expect(isSessionRecoveryToastCoolingDown("user-1", 1000)).toBe(false)
    dismissSessionRecoveryToast("user-1", 1000)
    expect(isSessionRecoveryToastCoolingDown("user-1", 1000 + 60_000)).toBe(true)
    expect(isSessionRecoveryToastCoolingDown("user-2", 1000 + 60_000)).toBe(false)
    expect(
      isSessionRecoveryToastCoolingDown("user-1", 1000 + SESSION_RECOVERY_TOAST_COOLDOWN_MS + 1),
    ).toBe(false)

    clearSessionRecoveryToastCooldown()
    expect(isSessionRecoveryToastCoolingDown("user-1", 1000 + 60_000)).toBe(false)
  })

  it("does not overwrite explicit sign-out while Clerk still reports signed in and clears cooldown", () => {
    const view = renderHook(useSessionState, {
      initialProps: {
        isLoaded: true,
        isSignedIn: true,
        userId: "user-1" as string | undefined,
        handle: "@ada" as string | undefined,
        signingOut: false,
      },
    })
    dismissSessionRecoveryToast("user-1", 1000)
    expect(isSessionRecoveryToastCoolingDown("user-1", 1500)).toBe(true)

    view.rerender({
      isLoaded: true,
      isSignedIn: true,
      userId: "user-1",
      handle: "@ada",
      signingOut: true,
    })
    expect(readSessionHint()).toEqual({ userId: null, signedOutByUser: true })
    expect(isSessionRecoveryToastCoolingDown("user-1", 1500)).toBe(false)

    view.rerender({
      isLoaded: true,
      isSignedIn: false,
      userId: undefined,
      handle: undefined,
      signingOut: false,
    })
    expect(view.result.current.expiredAccount).toBeUndefined()
    expect(readSessionHint()).toEqual({ userId: null, signedOutByUser: true })
  })
})
