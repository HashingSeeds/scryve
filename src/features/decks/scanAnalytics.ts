import type { AppStateStatus } from "react-native"

import { createClientId } from "@/features/game/domain"
import {
  analyticsConsentRevision,
  captureAnalytics,
  type CardScanSummaryProperties,
  flushAnalytics,
} from "@/utils/analytics"

export const SCAN_CHECKPOINT_INTERVAL_MS = 30_000

export type ScanAnalyticsSnapshot = Omit<CardScanSummaryProperties, "scan_session_id">

type ScanAnalyticsOptions = {
  system: string
  getSnapshot: () => ScanAnalyticsSnapshot
  checkpointIntervalMs?: number
  capture?: typeof captureAnalytics
  flush?: typeof flushAnalytics
  getConsentRevision?: typeof analyticsConsentRevision
}

type ProgressFingerprint = {
  added_count: number
  failed_count: number
  skipped_count: number
  fixed_count: number
  read_count: number
  outlined_read_count: number
}

function fingerprintOf(snapshot: ScanAnalyticsSnapshot): ProgressFingerprint {
  return {
    added_count: snapshot.added_count,
    failed_count: snapshot.failed_count,
    skipped_count: snapshot.skipped_count,
    fixed_count: snapshot.fixed_count,
    read_count: snapshot.read_count,
    outlined_read_count: snapshot.outlined_read_count,
  }
}

function hasProgressChange(previous: ProgressFingerprint | undefined, next: ProgressFingerprint) {
  if (!previous) {
    return (
      next.added_count > 0 ||
      next.failed_count > 0 ||
      next.skipped_count > 0 ||
      next.fixed_count > 0 ||
      next.read_count > 0 ||
      next.outlined_read_count > 0
    )
  }
  return (
    next.added_count !== previous.added_count ||
    next.failed_count !== previous.failed_count ||
    next.skipped_count !== previous.skipped_count ||
    next.fixed_count !== previous.fixed_count ||
    next.read_count !== previous.read_count ||
    next.outlined_read_count !== previous.outlined_read_count
  )
}

/** why: checkpoints are cumulative snapshots; queries must take the terminal event or highest checkpoint_seq per scan_session_id, never sum checkpoints. */
export function createScanAnalyticsController({
  system,
  getSnapshot,
  checkpointIntervalMs = SCAN_CHECKPOINT_INTERVAL_MS,
  capture = captureAnalytics,
  flush = flushAnalytics,
  getConsentRevision = analyticsConsentRevision,
}: ScanAnalyticsOptions) {
  const sessionId = createClientId("scan")
  let started = false
  let ended = false
  let closing = false
  let backgrounded = false
  let checkpointSeq = 0
  let lastCheckpoint: ProgressFingerprint | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  function stopTimer() {
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }

  const initialConsent = getConsentRevision()
  const canEmit = () => initialConsent !== undefined && initialConsent === getConsentRevision()
  const flushNow = () => {
    if (typeof flush === "function") flush()
  }

  function emitProgress(reason: "periodic" | "background") {
    if (ended || !canEmit()) return false
    const snapshot = getSnapshot()
    const nextFingerprint = fingerprintOf(snapshot)
    if (!hasProgressChange(lastCheckpoint, nextFingerprint)) return false
    lastCheckpoint = nextFingerprint
    checkpointSeq += 1
    capture("card_scan_progress", {
      system: snapshot.system,
      scan_session_id: sessionId,
      checkpoint_seq: checkpointSeq,
      checkpoint_reason: reason,
      duration_ms: snapshot.duration_ms,
      added_count: snapshot.added_count,
      failed_count: snapshot.failed_count,
      skipped_count: snapshot.skipped_count,
      fixed_count: snapshot.fixed_count,
      read_count: snapshot.read_count,
      outlined_read_count: snapshot.outlined_read_count,
    })
    return true
  }

  function start() {
    if (started || ended) return
    started = true
    if (canEmit()) {
      capture("card_scan_started", {
        system,
        scan_session_id: sessionId,
      })
    }
    if (initialConsent !== undefined && checkpointIntervalMs > 0) {
      timer = setInterval(() => {
        if (!backgrounded && emitProgress("periodic")) flushNow()
      }, checkpointIntervalMs)
    }
  }

  function handleAppStateChange(nextState: AppStateStatus) {
    if (ended) return
    if (nextState !== "active" && !backgrounded) {
      backgrounded = true
      if (canEmit()) {
        emitProgress("background")
        flushNow()
      }
    } else if (nextState === "active" && backgrounded) {
      backgrounded = false
    }
  }

  function beginClose() {
    if (ended) return
    closing = true
  }

  function complete(finalSnapshot: ScanAnalyticsSnapshot) {
    if (ended) return false
    ended = true
    stopTimer()
    if (canEmit()) {
      capture("card_scan_completed", {
        ...finalSnapshot,
        scan_session_id: sessionId,
      })
      flushNow()
    }
    return true
  }

  function interrupt(reason: "switch_game" | "unmount") {
    if (ended) return false
    ended = true
    stopTimer()
    if (canEmit()) {
      const snapshot = getSnapshot()
      capture("card_scan_interrupted", {
        ...snapshot,
        scan_session_id: sessionId,
        exit_reason: reason === "unmount" && closing ? "close_aborted" : reason,
      })
      flushNow()
    }
    return true
  }

  function dispose() {
    interrupt("unmount")
  }

  return {
    sessionId,
    start,
    handleAppStateChange,
    beginClose,
    complete,
    interrupt,
    dispose,
  }
}
