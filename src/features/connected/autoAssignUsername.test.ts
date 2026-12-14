import { act, renderHook, waitFor } from "@testing-library/react-native"

import {
  ASSIGN_PROPAGATION_TIMEOUT_MS,
  assignSuggestedUsername,
  beginManualUsernameSave,
  clearManualUsernameSave,
  holdManualUsernameForm,
  resetAutoAssignUsernameForTests,
  saveManualUsername,
  useAutoAssignUsername,
} from "./autoAssignUsername"

let mockUser: {
  id: string
  username: string | null
  reload: () => Promise<unknown>
  update: (params: { username: string }) => Promise<unknown>
} | null = null

const mockAction = jest.fn()
const mockQuery = jest.fn()
const mockClient = {
  action: mockAction as never,
  query: mockQuery as never,
}

jest.mock("@clerk/expo", () => ({
  useUser: () => ({ isLoaded: true, user: mockUser }),
}))
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction, query: mockQuery }),
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
jest.mock("./useConvexOnline", () => ({
  useConvexOnline: () => true,
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: {
    users: {
      ensureUsername: "users.ensureUsername",
      setUsername: "users.setUsername",
    },
    moderation: {
      usernameIsAcceptable: "moderation.usernameIsAcceptable",
    },
  },
}))

describe("autoAssignUsername", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetAutoAssignUsernameForTests()
    mockUser = null
  })

  it("calls ensureUsername on Convex and reloads Clerk user on success", async () => {
    mockAction.mockResolvedValueOnce({ status: "assigned", username: "clever-otter-42" })
    const reload = jest.fn(async () => undefined)
    const result = await assignSuggestedUsername(mockClient, { id: "user-1", reload })
    expect(result).toEqual({ ok: true, username: "clever-otter-42" })
    expect(mockAction).toHaveBeenCalledWith("users.ensureUsername", {
      expectedClerkUserId: "user-1",
    })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("stops with disabled when Convex reports usernames are disabled in Clerk", async () => {
    mockAction.mockResolvedValueOnce({ status: "disabled" })
    const result = await assignSuggestedUsername(mockClient, { id: "user-2" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("disabled")
  })

  it("resets status to idle after wrong_account so re-signing into the same account retries cleanly", async () => {
    mockAction.mockResolvedValueOnce({ status: "wrong_account" })
    mockAction.mockResolvedValueOnce({ status: "assigned", username: "clever-otter-42" })
    const reload = jest.fn(async () => undefined)
    await expect(
      assignSuggestedUsername(mockClient, { id: "user-switch", reload }),
    ).resolves.toEqual({ ok: false, reason: "cancelled" })
    expect(reload).not.toHaveBeenCalled()

    mockUser = {
      id: "user-switch",
      username: null,
      reload,
      update: jest.fn(async () => undefined),
    }
    const hook = renderHook(() => useAutoAssignUsername(true))
    await waitFor(() => expect(hook.result.current.status).toBe("assigned"))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("stops retrying on wrong_account during the same session and resets when a new session starts", async () => {
    mockAction.mockResolvedValueOnce({ status: "wrong_account" })
    mockAction.mockResolvedValueOnce({ status: "assigned", username: "fresh-otter-09" })
    const reload = jest.fn(async () => undefined)
    mockUser = {
      id: "user-mismatch",
      username: null,
      reload,
      update: jest.fn(async () => undefined),
    }
    const hook = renderHook(() => useAutoAssignUsername(true))
    await waitFor(() => expect(hook.result.current.failed).toBe(true))
    expect(mockAction).toHaveBeenCalledTimes(1)

    mockUser = null
    hook.rerender(undefined)

    mockUser = {
      id: "user-mismatch",
      username: null,
      reload,
      update: jest.fn(async () => undefined),
    }
    hook.rerender(undefined)
    await waitFor(() => expect(hook.result.current.status).toBe("assigned"))
    expect(mockAction).toHaveBeenCalledTimes(2)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("deduplicates concurrent auto-assign calls for the same user", async () => {
    let resolveAction!: (value: unknown) => void
    mockAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve
        }),
    )
    const first = assignSuggestedUsername(mockClient, { id: "user-dedupe" })
    const second = assignSuggestedUsername(mockClient, { id: "user-dedupe" })
    expect(first).toBe(second)
    expect(mockAction).toHaveBeenCalledTimes(1)
    resolveAction({ status: "assigned", username: "swift-falcon-12" })
    await expect(first).resolves.toEqual({ ok: true, username: "swift-falcon-12" })
  })

  it("saves manual usernames via Convex action and falls back locally only when unavailable", async () => {
    mockAction.mockResolvedValueOnce({ status: "saved", username: "swift-falcon-09" })
    const reload = jest.fn(async () => undefined)
    await expect(
      saveManualUsername(mockClient, { id: "user-m1", reload }, "swift-falcon-09"),
    ).resolves.toEqual({ ok: true, username: "swift-falcon-09" })
    expect(reload).toHaveBeenCalledTimes(1)

    mockAction.mockResolvedValueOnce({ status: "taken" })
    const taken = await saveManualUsername(mockClient, { id: "user-m1" }, "taken-name")
    expect(taken.ok).toBe(false)
    if (!taken.ok && taken.reason === "failed") expect(taken.message).toContain("taken")

    mockAction.mockResolvedValueOnce({ status: "unavailable" })
    mockQuery.mockResolvedValueOnce({ acceptable: true })
    const noopUpdate = jest.fn(async () => ({ id: "user-m1", username: "old-name" }))
    const noop = await saveManualUsername(
      mockClient,
      { id: "user-m1", update: noopUpdate },
      "brand-new-name",
    )
    expect(noop.ok).toBe(false)
  })

  it("shares failed state across consumers and falls back when Convex stalls or reload never propagates", async () => {
    mockAction.mockResolvedValueOnce({ status: "failed" })
    mockUser = {
      id: "user-shared",
      username: null,
      reload: jest.fn(async () => undefined),
      update: jest.fn(async () => undefined),
    }
    const first = renderHook(() => useAutoAssignUsername(true))
    await waitFor(() => expect(first.result.current.failed).toBe(true))
    expect(mockAction).toHaveBeenCalledTimes(1)

    const second = renderHook(() => useAutoAssignUsername(true))
    expect(second.result.current.failed).toBe(true)
    expect(mockAction).toHaveBeenCalledTimes(1)

    jest.useFakeTimers()
    try {
      mockAction.mockResolvedValueOnce({ status: "assigned", username: "clever-otter-42" })
      mockUser = {
        id: "user-stuck",
        username: null,
        reload: jest.fn(async () => undefined),
        update: jest.fn(async () => undefined),
      }
      const hook = renderHook(() => useAutoAssignUsername(true))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(hook.result.current.status).toBe("assigned")
      act(() => jest.advanceTimersByTime(ASSIGN_PROPAGATION_TIMEOUT_MS))
      expect(hook.result.current.failed).toBe(true)

      let resolveStalled!: (value: unknown) => void
      mockAction.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStalled = resolve
          }),
      )
      const stalledReload = jest.fn(async () => undefined)
      mockUser = {
        id: "user-stalled",
        username: null,
        reload: stalledReload,
        update: jest.fn(async () => undefined),
      }
      const stalledHook = renderHook(() => useAutoAssignUsername(true))
      expect(stalledHook.result.current.assigning).toBe(true)
      act(() => jest.advanceTimersByTime(ASSIGN_PROPAGATION_TIMEOUT_MS))
      expect(stalledHook.result.current.failed).toBe(true)

      await act(async () => {
        resolveStalled({ status: "assigned", username: "late-otter-11" })
        await Promise.resolve()
      })
      expect(stalledReload).toHaveBeenCalledTimes(1)

      let resolveAfterReject!: (value: unknown) => void
      mockAction.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAfterReject = resolve
          }),
      )
      const afterRejectReload = jest.fn(async () => undefined)
      mockUser = {
        id: "user-after-reject",
        username: null,
        reload: afterRejectReload,
        update: jest.fn(async () => undefined),
      }
      const afterRejectHook = renderHook(() => useAutoAssignUsername(true))
      act(() => holdManualUsernameForm("user-after-reject"))
      await act(async () => {
        resolveAfterReject({ status: "assigned", username: "late-otter-22" })
        await Promise.resolve()
      })
      expect(afterRejectReload).toHaveBeenCalledTimes(1)
      expect(afterRejectHook.result.current.pendingManual).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it("keeps pendingManual active when a generated handle arrives before the chosen name or during held error", () => {
    const baseUser = {
      id: "user-hold",
      username: null as string | null,
      reload: jest.fn(async () => undefined),
      update: jest.fn(async () => undefined),
    }
    mockUser = baseUser
    const hook = renderHook(() => useAutoAssignUsername(false))
    act(() => beginManualUsernameSave("user-hold", "chosen-handle-07"))
    expect(hook.result.current.pendingManual).toBe(true)

    mockUser = { ...baseUser, username: "auto-otter-01" }
    hook.rerender(undefined)
    expect(hook.result.current.pendingManual).toBe(true)

    act(() => holdManualUsernameForm("user-hold"))
    expect(hook.result.current.pendingManual).toBe(true)

    act(() => clearManualUsernameSave("user-hold"))
    expect(hook.result.current.pendingManual).toBe(false)
  })
})
