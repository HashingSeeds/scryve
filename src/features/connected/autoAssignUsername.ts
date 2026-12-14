import { useEffect, useRef, useSyncExternalStore } from "react"
import { useUser } from "@clerk/expo"
import { type ConvexReactClient, useConvex, useConvexAuth } from "convex/react"

import { translate } from "@/i18n/translate"

import { useConvexOnline } from "./useConvexOnline"
import { describeUsernameFailure } from "./username"
import { api } from "../../../convex/_generated/api"

export const ASSIGN_PROPAGATION_TIMEOUT_MS = 5000

export type AutoAssignResult =
  | { ok: true; username: string }
  | { ok: false; reason: "disabled" | "failed" | "cancelled"; message?: string }

export type ManualUsernameResult =
  | { ok: true; username: string }
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "failed"; message: string }

export interface UsernameClientUser {
  id: string
  username?: string | null
  reload?: () => Promise<unknown>
  update?: (params: { username: string }) => Promise<unknown>
}

export type UsernameConvexClient = Partial<Pick<ConvexReactClient, "action" | "query">>

export type AutoAssignStatus = "idle" | "assigning" | "assigned" | "failed" | "disabled"

interface PendingManualState {
  target?: string
  saving?: boolean
}

interface UserAutoAssignRecord {
  status: AutoAssignStatus
  error?: string
  mismatch?: boolean
  manualClaimed?: boolean
  pendingManual?: PendingManualState
  generation: number
}

interface InFlightAutoAssign {
  generation: number
  promise: Promise<AutoAssignResult>
}

const DEFAULT_RECORD: UserAutoAssignRecord = { status: "idle", generation: 0 }
const recordsByUserId = new Map<string, UserAutoAssignRecord>()
const inFlightByUserId = new Map<string, InFlightAutoAssign>()
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getRecord(userId: string | undefined): UserAutoAssignRecord {
  if (!userId) return DEFAULT_RECORD
  return recordsByUserId.get(userId) ?? DEFAULT_RECORD
}

function setRecord(userId: string, next: UserAutoAssignRecord) {
  recordsByUserId.set(userId, next)
  emitChange()
}

function sameUsername(actual: string | null | undefined, expected: string): boolean {
  return typeof actual === "string" && actual.trim().toLowerCase() === expected.trim().toLowerCase()
}

function returnedUnexpectedUsername(updated: unknown, expected: string): boolean {
  if (typeof updated !== "object" || updated === null || !("username" in updated)) return false
  const value = (updated as { username?: unknown }).username
  return typeof value !== "string" || !sameUsername(value, expected)
}

export function resetAutoAssignUsernameForTests() {
  recordsByUserId.clear()
  inFlightByUserId.clear()
  emitChange()
}

function clearMismatchFailures() {
  let changed = false
  for (const [id, record] of recordsByUserId) {
    if (record.mismatch) {
      recordsByUserId.set(id, { status: "idle", generation: record.generation + 1 })
      changed = true
    }
  }
  if (changed) emitChange()
}

export function beginManualUsernameSave(userId: string, username: string) {
  const current = getRecord(userId)
  setRecord(userId, {
    status: "idle",
    manualClaimed: true,
    pendingManual: { target: username.trim(), saving: true },
    generation: current.generation + 1,
  })
}

export function holdManualUsernameForm(userId: string) {
  const current = getRecord(userId)
  setRecord(userId, {
    ...current,
    manualClaimed: true,
    pendingManual: { saving: false },
  })
}

export function clearManualUsernameSave(userId: string) {
  const current = getRecord(userId)
  if (!current.pendingManual) return
  setRecord(userId, {
    ...current,
    pendingManual: undefined,
  })
}

export function assignSuggestedUsername(
  convex: UsernameConvexClient | undefined,
  user: UsernameClientUser,
  options?: { isCurrentUser?: () => boolean },
): Promise<AutoAssignResult> {
  const initial = getRecord(user.id)
  const existing = inFlightByUserId.get(user.id)
  if (existing && existing.generation === initial.generation) return existing.promise

  if (initial.manualClaimed) {
    return Promise.resolve({ ok: false, reason: "cancelled" })
  }
  const generation = initial.generation
  setRecord(user.id, { status: "assigning", generation })

  const stillAllowed = () => {
    const current = getRecord(user.id)
    return !current.manualClaimed && current.generation === generation
  }

  const run = (async (): Promise<AutoAssignResult> => {
    if (typeof convex?.action !== "function") {
      if (stillAllowed()) {
        setRecord(user.id, { status: "failed", generation })
      }
      return { ok: false, reason: "failed" }
    }
    try {
      const result = await convex.action(api.users.ensureUsername, {
        expectedClerkUserId: user.id,
      })
      if (result.status === "wrong_account") {
        if (stillAllowed()) {
          if (options?.isCurrentUser?.()) {
            setRecord(user.id, { status: "failed", mismatch: true, generation })
          } else {
            setRecord(user.id, { status: "idle", generation })
          }
        }
        return { ok: false, reason: "cancelled" }
      }
      if (result.status === "assigned") {
        const current = getRecord(user.id)
        const shouldReload =
          !current.pendingManual?.saving && (!options?.isCurrentUser || options.isCurrentUser())
        if (shouldReload) {
          await user.reload?.().catch(() => undefined)
        }
        if (!stillAllowed()) return { ok: false, reason: "cancelled" }
        setRecord(user.id, { status: "assigned", generation })
        return { ok: true, username: result.username }
      }
      if (!stillAllowed()) return { ok: false, reason: "cancelled" }
      if (result.status === "disabled") {
        const message = translate("connected:username.errors.disabled")
        setRecord(user.id, { status: "disabled", error: message, generation })
        return { ok: false, reason: "disabled", message }
      }
      setRecord(user.id, {
        status: "failed",
        error: result.status === "failed" ? result.message : undefined,
        generation,
      })
      return {
        ok: false,
        reason: "failed",
        message: result.status === "failed" ? result.message : undefined,
      }
    } catch (cause) {
      if (!stillAllowed()) return { ok: false, reason: "cancelled" }
      const message = describeUsernameFailure(cause)
      setRecord(user.id, { status: "failed", error: message, generation })
      return { ok: false, reason: "failed", message }
    }
  })()

  inFlightByUserId.set(user.id, { generation, promise: run })
  const clear = () => {
    if (inFlightByUserId.get(user.id)?.promise === run) inFlightByUserId.delete(user.id)
  }
  void run.then(clear, clear)
  return run
}

export async function saveManualUsername(
  convex: UsernameConvexClient | undefined,
  user: UsernameClientUser,
  username: string,
  options?: { shouldProceed?: () => boolean },
): Promise<ManualUsernameResult> {
  const trimmed = username.trim()
  const current = getRecord(user.id)
  setRecord(user.id, {
    status: "idle",
    manualClaimed: true,
    pendingManual: current.pendingManual,
    generation: current.generation + 1,
  })
  try {
    if (typeof convex?.action === "function") {
      const result = await convex.action(api.users.setUsername, {
        username: trimmed,
        expectedClerkUserId: user.id,
      })
      if (
        (options?.shouldProceed && !options.shouldProceed()) ||
        result.status === "wrong_account"
      ) {
        return { ok: false, reason: "cancelled" }
      }
      if (result.status === "saved") {
        await user.reload?.().catch(() => undefined)
        if (options?.shouldProceed && !options.shouldProceed()) {
          return { ok: false, reason: "cancelled" }
        }
        return { ok: true, username: result.username }
      }
      if (result.status === "not_allowed") {
        return {
          ok: false,
          reason: "failed",
          message: translate("connected:gate.username.notAllowed"),
        }
      }
      if (result.status === "taken") {
        return {
          ok: false,
          reason: "failed",
          message: translate("connected:username.errors.taken"),
        }
      }
      if (result.status === "disabled") {
        return {
          ok: false,
          reason: "failed",
          message: translate("connected:username.errors.disabled"),
        }
      }
      if (result.status !== "unavailable") {
        return {
          ok: false,
          reason: "failed",
          message:
            result.status === "failed" && result.message
              ? result.message
              : translate("connected:username.errors.saveFailed"),
        }
      }
    }

    // why: local Convex dev deployments run without CLERK_SECRET_KEY, so manual saves still work directly via Clerk there.
    if (typeof convex?.query === "function") {
      const check = await convex.query(api.moderation.usernameIsAcceptable, {
        username: trimmed,
      })
      if (options?.shouldProceed && !options.shouldProceed()) {
        return { ok: false, reason: "cancelled" }
      }
      if (!check.acceptable) {
        return {
          ok: false,
          reason: "failed",
          message: translate("connected:gate.username.notAllowed"),
        }
      }
    }
    if (typeof user.update !== "function") {
      return {
        ok: false,
        reason: "failed",
        message: translate("connected:username.errors.saveFailed"),
      }
    }
    const updated = await user.update({ username: trimmed })
    if (options?.shouldProceed && !options.shouldProceed()) {
      return { ok: false, reason: "cancelled" }
    }
    if (returnedUnexpectedUsername(updated, trimmed)) {
      return {
        ok: false,
        reason: "failed",
        message: translate("connected:username.errors.saveFailed"),
      }
    }
    return { ok: true, username: trimmed }
  } catch (cause) {
    if (options?.shouldProceed && !options.shouldProceed()) {
      return { ok: false, reason: "cancelled" }
    }
    return { ok: false, reason: "failed", message: describeUsernameFailure(cause) }
  }
}

export function useAutoAssignUsername(enabled = true) {
  const { isLoaded, user } = useUser()
  const convex = useConvex()
  const latestUser = useRef(user)
  latestUser.current = user
  const latestConvex = useRef(convex)
  latestConvex.current = convex
  const userId = user?.id

  const record = useSyncExternalStore(
    subscribe,
    () => getRecord(userId),
    () => DEFAULT_RECORD,
  )

  const previousUserIdRef = useRef<string | undefined>(userId)
  useEffect(() => {
    if (previousUserIdRef.current !== userId) {
      previousUserIdRef.current = userId
      clearMismatchFailures()
    }
  }, [userId])

  const pendingManual = Boolean(
    record.pendingManual &&
    (!record.pendingManual.target || !sameUsername(user?.username, record.pendingManual.target)),
  )

  const needsUsername = Boolean(
    enabled && isLoaded && userId && user.username === null && !record.manualClaimed,
  )

  useEffect(() => {
    if (
      user?.username &&
      userId &&
      !pendingManual &&
      (record.status !== "idle" || record.manualClaimed || record.pendingManual)
    ) {
      setRecord(userId, { status: "idle", generation: record.generation })
    }
  }, [
    user?.username,
    userId,
    pendingManual,
    record.status,
    record.manualClaimed,
    record.pendingManual,
    record.generation,
  ])

  useEffect(() => {
    const target = latestUser.current
    if (!needsUsername || !userId || !target || record.status !== "idle") return
    void assignSuggestedUsername(latestConvex.current, target, {
      isCurrentUser: () => latestUser.current?.id === userId,
    })
  }, [needsUsername, userId, record.status, record.generation])

  useEffect(() => {
    if (
      !needsUsername ||
      !userId ||
      (record.status !== "assigning" && record.status !== "assigned")
    ) {
      return
    }
    const timer = setTimeout(() => {
      const current = getRecord(userId)
      if (
        (current.status === "assigning" || current.status === "assigned") &&
        current.generation === record.generation
      ) {
        setRecord(userId, { status: "failed", generation: current.generation + 1 })
      }
    }, ASSIGN_PROPAGATION_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [needsUsername, userId, record.status, record.generation])

  const effectiveStatus: AutoAssignStatus = !needsUsername
    ? "idle"
    : record.status === "idle"
      ? "assigning"
      : record.status

  return {
    status: effectiveStatus,
    assigning: effectiveStatus === "assigning" || effectiveStatus === "assigned",
    failed: effectiveStatus === "failed" || effectiveStatus === "disabled",
    pendingManual,
    error: record.error,
  }
}

export function AutoAssignUsernameSession({ signedIn = true }: { signedIn?: boolean } = {}) {
  const online = useConvexOnline()
  const { isAuthenticated, isRefreshing } = useConvexAuth()
  useAutoAssignUsername(signedIn && online && isAuthenticated && !isRefreshing)
  return null
}
