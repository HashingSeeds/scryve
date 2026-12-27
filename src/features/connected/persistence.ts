import { readPublicCloudConfig } from "@/features/auth/config"
import { NO_PLAY_SYSTEM } from "@/features/game/playSystems"
import {
  type DurableOutboxCodec,
  type DurableOutboxLimits,
  type DurableStringStorage,
  type FieldName,
} from "@/features/sync/durableOutbox"
import { createOutbox, type Outbox, type OutboxSender } from "@/features/sync/outbox"
import { storage as mmkvStorage } from "@/utils/storage"

import type { ResumableGame } from "./connectedCopy"
import type {
  CommanderDamageResolvedEvent,
  CommanderDamageSubmittedEvent,
  ConnectedActionEvent,
  ConnectedProjection,
  FailedLifeAction,
  PendingLifeAction,
  TableActionEvent,
} from "./model"
import { compareQueued, nextQueuedSequence, toConnectedProjection } from "./model"
import { matchesValidator, tableActionValidator } from "../../../convex/lib/table"
import {
  asActorId,
  asDeviceId,
  asGameId,
  asOperationId,
  asPlayerId,
  isCommanderDamageDelta,
  isCommanderSlot,
  isLifeDelta,
} from "../game/domain"
import type { LifeChangedEvent } from "../game/types"

export interface ConnectedStringStorage extends DurableStringStorage {}

export interface ConnectedPersistenceLimits extends DurableOutboxLimits {}

export type ConnectedOutbox = Outbox<PendingLifeAction, FailedLifeAction>

export const RESUME_INDEX_LIMIT = 30

const scoped = (ownerId: string, gameId: string) =>
  `${ownerId.length}:${ownerId}.${gameId.length}:${gameId}`
const ownerScoped = (ownerId: string) => `${ownerId.length}:${ownerId}`

export function connectedDeploymentScope(): string {
  const config = readPublicCloudConfig()
  if (!config.configured) return "unconfigured"
  try {
    return new URL(config.value.convexUrl).host
  } catch {
    return config.value.convexUrl
  }
}

export const CONNECTED_KEYS = {
  projection: (gameId: string, ownerId = "anonymous") =>
    `count.connected.projection.v1.${scoped(ownerId, gameId)}`,
  outboxIndex: (gameId: string, ownerId = "anonymous") =>
    `count.connected.outbox.index.v1.${scoped(ownerId, gameId)}`,
  outboxRecord: (gameId: string, operationId: string, ownerId = "anonymous") =>
    `count.connected.outbox.record.v1.${scoped(ownerId, gameId)}.${operationId}`,
  failedIndex: (gameId: string, ownerId = "anonymous") =>
    `count.connected.failed.index.v1.${scoped(ownerId, gameId)}`,
  failedRecord: (gameId: string, operationId: string, ownerId = "anonymous") =>
    `count.connected.failed.record.v1.${scoped(ownerId, gameId)}.${operationId}`,
  membershipMigration: (ownerId: string) =>
    `count.connected.membership-migration.v1.${ownerScoped(ownerId)}`,
  resumeIndex: (ownerId: string, deployment: string) =>
    `count.connected.resume.v1.${deployment}.${ownerScoped(ownerId)}`,
  legacyOutbox: (gameId: string) => `count.connected.outbox.v0.${gameId}`,
} as const

function parseJson(value: string | undefined): unknown {
  if (!value) return null
  try {
    return JSON.parse(value) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseLifeEvent(value: Record<string, unknown>): LifeChangedEvent | null {
  if (
    !isRecord(value) ||
    value.type !== "life.changed" ||
    typeof value.operationId !== "string" ||
    typeof value.gameId !== "string" ||
    typeof value.playerId !== "string" ||
    !isLifeDelta(value.delta) ||
    typeof value.actorId !== "string" ||
    typeof value.deviceId !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.operationId) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(value.deviceId) ||
    typeof value.clientCreatedAt !== "number" ||
    !Number.isSafeInteger(value.clientCreatedAt) ||
    value.clientCreatedAt < 0 ||
    (value.compensatesOperationId !== undefined &&
      (typeof value.compensatesOperationId !== "string" ||
        !/^[A-Za-z0-9_-]{16,128}$/.test(value.compensatesOperationId)))
  )
    return null
  return {
    type: "life.changed",
    operationId: asOperationId(value.operationId),
    gameId: asGameId(value.gameId),
    playerId: asPlayerId(value.playerId),
    delta: value.delta,
    actorId: asActorId(value.actorId),
    deviceId: asDeviceId(value.deviceId),
    clientCreatedAt: value.clientCreatedAt,
    ...(typeof value.compensatesOperationId === "string"
      ? { compensatesOperationId: asOperationId(value.compensatesOperationId) }
      : {}),
  }
}

function parseCommanderDamageEvent(
  value: Record<string, unknown>,
): CommanderDamageSubmittedEvent | null {
  if (
    value.type !== "commanderDamage.submitted" ||
    typeof value.operationId !== "string" ||
    typeof value.gameId !== "string" ||
    typeof value.fromPlayerId !== "string" ||
    typeof value.toPlayerId !== "string" ||
    value.fromPlayerId === value.toPlayerId ||
    !isCommanderSlot(value.commander) ||
    !isCommanderDamageDelta(value.delta) ||
    typeof value.actorId !== "string" ||
    typeof value.deviceId !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.operationId) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(value.deviceId) ||
    typeof value.clientCreatedAt !== "number" ||
    !Number.isSafeInteger(value.clientCreatedAt) ||
    value.clientCreatedAt < 0
  )
    return null
  return {
    type: "commanderDamage.submitted",
    operationId: asOperationId(value.operationId),
    gameId: asGameId(value.gameId),
    fromPlayerId: asPlayerId(value.fromPlayerId),
    toPlayerId: asPlayerId(value.toPlayerId),
    ...(value.commander ? { commander: value.commander } : {}),
    delta: value.delta,
    ...(typeof value.commanderLimit === "number" ? { commanderLimit: value.commanderLimit } : {}),
    ...(typeof value.undoOf === "string" ? { undoOf: asOperationId(value.undoOf) } : {}),
    actorId: asActorId(value.actorId),
    deviceId: asDeviceId(value.deviceId),
    clientCreatedAt: value.clientCreatedAt,
  }
}

function parseCommanderResolutionEvent(
  value: Record<string, unknown>,
): CommanderDamageResolvedEvent | null {
  if (
    value.type !== "commanderDamage.resolved" ||
    typeof value.operationId !== "string" ||
    typeof value.claimOperationId !== "string" ||
    typeof value.gameId !== "string" ||
    typeof value.toPlayerId !== "string" ||
    typeof value.accepted !== "boolean" ||
    typeof value.actorId !== "string" ||
    typeof value.deviceId !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.operationId) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.claimOperationId) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(value.deviceId) ||
    typeof value.clientCreatedAt !== "number" ||
    !Number.isSafeInteger(value.clientCreatedAt) ||
    value.clientCreatedAt < 0
  )
    return null
  return {
    type: "commanderDamage.resolved",
    operationId: asOperationId(value.operationId),
    claimOperationId: asOperationId(value.claimOperationId),
    gameId: asGameId(value.gameId),
    toPlayerId: asPlayerId(value.toPlayerId),
    accepted: value.accepted,
    actorId: asActorId(value.actorId),
    deviceId: asDeviceId(value.deviceId),
    clientCreatedAt: value.clientCreatedAt,
  }
}

function parseTableActionEvent(value: Record<string, unknown>): TableActionEvent | null {
  if (
    typeof value.operationId !== "string" ||
    typeof value.gameId !== "string" ||
    typeof value.actorId !== "string" ||
    typeof value.deviceId !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.operationId) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(value.deviceId) ||
    typeof value.clientCreatedAt !== "number" ||
    !Number.isSafeInteger(value.clientCreatedAt) ||
    value.clientCreatedAt < 0 ||
    !matchesValidator(tableActionValidator, value.action) ||
    (value.undoOf !== undefined &&
      (typeof value.undoOf !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(value.undoOf)))
  )
    return null
  return {
    type: "table.action",
    operationId: asOperationId(value.operationId),
    gameId: asGameId(value.gameId),
    action: value.action,
    ...(typeof value.undoOf === "string" ? { undoOf: asOperationId(value.undoOf) } : {}),
    actorId: asActorId(value.actorId),
    deviceId: asDeviceId(value.deviceId),
    clientCreatedAt: value.clientCreatedAt,
  }
}

function parseEvent(value: unknown): ConnectedActionEvent | null {
  if (!isRecord(value)) return null
  if (value.type === "life.changed") return parseLifeEvent(value)
  if (value.type === "table.action") return parseTableActionEvent(value)
  if (value.type === "commanderDamage.resolved") return parseCommanderResolutionEvent(value)
  return parseCommanderDamageEvent(value)
}

function parsePending(value: unknown): PendingLifeAction | null {
  if (!isRecord(value) || (value.schemaVersion !== undefined && value.schemaVersion !== 1))
    return null
  const event = parseEvent(value.event)
  if (!event || typeof value.queuedAt !== "number" || !Number.isFinite(value.queuedAt)) return null
  const attempts =
    typeof value.attempts === "number" && Number.isInteger(value.attempts) && value.attempts >= 0
      ? value.attempts
      : 0
  return {
    schemaVersion: 1,
    event,
    queuedAt: value.queuedAt,
    ...(typeof value.sequence === "number" && Number.isSafeInteger(value.sequence)
      ? { sequence: value.sequence }
      : {}),
    attempts,
    ...(typeof value.lastAttemptAt === "number" && Number.isFinite(value.lastAttemptAt)
      ? { lastAttemptAt: value.lastAttemptAt }
      : {}),
  }
}

function parseFailed(value: unknown): FailedLifeAction | null {
  if (!isRecord(value) || value.schemaVersion !== 1) return null
  const action = parsePending(value.action)
  if (
    !action ||
    typeof value.reason !== "string" ||
    typeof value.failedAt !== "number" ||
    !Number.isFinite(value.failedAt)
  )
    return null
  return { schemaVersion: 1, action, reason: value.reason, failedAt: value.failedAt }
}

function parseResumeEntry(value: unknown): ResumableGame | null {
  if (!isRecord(value) || typeof value.publicId !== "string" || !value.publicId) return null
  if (value.status !== "lobby" && value.status !== "active") return null
  if (typeof value.isHost !== "boolean") return null
  if (typeof value.playerCount !== "number" || !Number.isInteger(value.playerCount)) return null
  if (typeof value.ruleset !== "string" || typeof value.updatedAt !== "number") return null
  if (!Number.isSafeInteger(value.updatedAt) || value.updatedAt < 0) return null
  if (value.deckRequired !== undefined && typeof value.deckRequired !== "boolean") return null
  if (
    value.startingLife !== undefined &&
    (typeof value.startingLife !== "number" || !Number.isSafeInteger(value.startingLife))
  )
    return null
  return {
    publicId: value.publicId,
    status: value.status,
    isHost: value.isHost,
    playerCount: value.playerCount,
    ruleset: value.ruleset,
    updatedAt: value.updatedAt,
    ...(typeof value.system === "string" ? { system: value.system } : {}),
    ...(typeof value.format === "string" ? { format: value.format } : {}),
    ...(value.deckRequired === true ? { deckRequired: true } : {}),
    ...(value.startingLife !== undefined ? { startingLife: value.startingLife } : {}),
  }
}

const resumeOrder = (left: ResumableGame, right: ResumableGame) =>
  Number(right.isHost) - Number(left.isHost) || right.updatedAt - left.updatedAt

function filteredResumeBound(games: Array<ResumableGame | null>): ResumableGame[] {
  return games
    .filter((game): game is ResumableGame => game !== null)
    .sort(resumeOrder)
    .slice(0, RESUME_INDEX_LIMIT)
}

function parseResumeIndex(stored: unknown): ResumableGame[] {
  if (!isRecord(stored) || stored.schemaVersion !== 1 || !Array.isArray(stored.games)) return []
  return filteredResumeBound(stored.games.map(parseResumeEntry))
}

function resumeIndexKeys(storage: ConnectedStringStorage, deployment: string): string[] {
  const prefix = `count.connected.resume.v1.${deployment}.`
  return storage
    .getAllKeys()
    .filter((key) => key.startsWith(prefix) && /^\d+:/.test(key.slice(prefix.length)))
}

// why: every game a player joins without an account is stored under this one owner.
export const GUEST_OWNER_ID = "guest"

export function loadNewestResumeGame(
  ownerId: string,
  storage: ConnectedStringStorage = mmkvStorage,
  deployment = connectedDeploymentScope(),
): ResumableGame | null {
  const games = parseResumeIndex(
    parseJson(storage.getString(CONNECTED_KEYS.resumeIndex(ownerId, deployment))),
  )
  return games.reduce<ResumableGame | null>(
    (newest, game) => (newest && newest.updatedAt >= game.updatedAt ? newest : game),
    null,
  )
}

export function hasAnyResumeGame(
  storage: ConnectedStringStorage = mmkvStorage,
  deployment = connectedDeploymentScope(),
): boolean {
  return resumeIndexKeys(storage, deployment).some(
    (key) => parseResumeIndex(parseJson(storage.getString(key))).length > 0,
  )
}

export function removeResumeEntryEverywhere(
  publicId: string,
  storage: ConnectedStringStorage = mmkvStorage,
  deployment = connectedDeploymentScope(),
): void {
  for (const key of resumeIndexKeys(storage, deployment)) {
    const remaining = parseResumeIndex(parseJson(storage.getString(key))).filter(
      (game) => game.publicId !== publicId,
    )
    const serialized = JSON.stringify({ schemaVersion: 1, games: remaining } as const)
    if (storage.getString(key) === serialized) continue
    storage.set(key, serialized)
    notifyResumeIndexChanged()
  }
}

let resumeIndexRevision = 0
const resumeIndexListeners = new Set<() => void>()

export const getResumeIndexRevision = () => resumeIndexRevision

export function subscribeResumeIndex(listener: () => void): () => void {
  resumeIndexListeners.add(listener)
  return () => {
    resumeIndexListeners.delete(listener)
  }
}

function notifyResumeIndexChanged(): void {
  resumeIndexRevision += 1
  for (const listener of [...resumeIndexListeners]) listener()
}

function toResumableEntry(projection: ConnectedProjection): ResumableGame | null {
  if (projection.status === "finished" || projection.status === "abandoned") return null
  return {
    publicId: projection.publicId,
    status: projection.status,
    isHost: projection.isHost,
    playerCount: projection.playerCount,
    ruleset: projection.ruleset,
    updatedAt: projection.serverUpdatedAt,
    system: projection.system ?? NO_PLAY_SYSTEM,
    ...(projection.format ? { format: projection.format } : {}),
    ...(projection.deckRequired ? { deckRequired: true } : {}),
    ...(projection.startingLife ? { startingLife: projection.startingLife } : {}),
  }
}

function resumeEntrySignature(entry: ResumableGame): string {
  return [
    entry.status,
    entry.isHost,
    entry.playerCount,
    entry.ruleset,
    entry.system ?? "",
    entry.format ?? "",
    entry.deckRequired ? "deck" : "",
    entry.startingLife ?? "",
    entry.updatedAt,
  ].join("|")
}

const fieldNames: Record<FieldName<PendingLifeAction | ConnectedActionEvent>, true> = {
  schemaVersion: true,
  event: true,
  queuedAt: true,
  sequence: true,
  attempts: true,
  lastAttemptAt: true,
  type: true,
  operationId: true,
  gameId: true,
  playerId: true,
  delta: true,
  actorId: true,
  deviceId: true,
  clientCreatedAt: true,
  compensatesOperationId: true,
  fromPlayerId: true,
  toPlayerId: true,
  commander: true,
  commanderLimit: true,
  claimOperationId: true,
  accepted: true,
  action: true,
  undoOf: true,
}

const outboxCodec: DurableOutboxCodec<PendingLifeAction, FailedLifeAction> = {
  parsePending,
  parseFailed,
  createFailure: (action, reason, failedAt) => ({ schemaVersion: 1, action, reason, failedAt }),
  operationId: (action) => action.event.operationId,
  compare: compareQueued,
  // why: a build from before `sequence` queues without one; it was queued after whatever came before it in storage.
  inStoredOrder: (pending) => {
    let next = nextQueuedSequence(pending)
    return pending.map((action) =>
      action.sequence === undefined ? { ...action, sequence: next++ } : action,
    )
  },
  // why: two tabs of one game share this storage, so the next sequence comes from what it holds now.
  stamp: (action, stored) => ({ ...action, sequence: nextQueuedSequence(stored) }),
  operationTypes: [
    "life.changed",
    "table.action",
    "commanderDamage.submitted",
    "commanderDamage.resolved",
  ] satisfies ConnectedActionEvent["type"][],
  knownKeys: Object.keys(fieldNames),
}

export class ConnectedGameRepository {
  constructor(
    private readonly storage: ConnectedStringStorage = mmkvStorage,
    private readonly ownerId = "anonymous",
    private readonly limits: Partial<ConnectedPersistenceLimits> = {},
    private readonly deployment = connectedDeploymentScope(),
  ) {}

  outbox(gameId: string, sender?: OutboxSender<PendingLifeAction>): ConnectedOutbox {
    const outbox = createOutbox({
      storage: this.storage,
      keys: {
        pendingIndex: CONNECTED_KEYS.outboxIndex(gameId, this.ownerId),
        pendingRecordPrefix: CONNECTED_KEYS.outboxRecord(gameId, "", this.ownerId),
        failedIndex: CONNECTED_KEYS.failedIndex(gameId, this.ownerId),
        failedRecordPrefix: CONNECTED_KEYS.failedRecord(gameId, "", this.ownerId),
      },
      codec: outboxCodec,
      owns: (action) => action.event.gameId === gameId && this.ownsActor(action),
      limits: this.limits,
      sender,
    })
    this.migrateLegacyOutbox(gameId, outbox)
    return outbox
  }

  private ownsActor(action: PendingLifeAction): boolean {
    return this.ownerId === "anonymous" || action.event.actorId === this.ownerId
  }

  saveProjection(projection: ConnectedProjection): void {
    this.storage.set(
      CONNECTED_KEYS.projection(projection.publicId, this.ownerId),
      JSON.stringify({ ...projection, system: projection.system ?? NO_PLAY_SYSTEM }),
    )
  }

  loadProjection(gameId: string): ConnectedProjection | null {
    const key = CONNECTED_KEYS.projection(gameId, this.ownerId)
    const stored = parseJson(this.storage.getString(key))
    if (!isRecord(stored) || stored.schemaVersion !== 1) return null
    const projection = toConnectedProjection(stored)
    if (projection && projection.publicId !== gameId) {
      this.storage.remove(key)
      return null
    }
    return projection
  }

  createResumeObserver() {
    let lastSignature: string | undefined
    return (projection: ConnectedProjection) => {
      const entry = toResumableEntry(projection)
      if (!entry) {
        this.removeResumeEntry(projection.publicId)
        return
      }
      const signature = resumeEntrySignature(entry)
      if (lastSignature === signature) return
      this.syncResumeIndex([entry], false)
      lastSignature = signature
    }
  }

  syncResumeIndex(games: readonly ResumableGame[], exhaustedPageSet: boolean): void {
    if (this.ownerId === "anonymous") return
    if (exhaustedPageSet) {
      this.persistResumeIndex(filteredResumeBound(games.map(parseResumeEntry)))
      return
    }
    const current = this.loadResumeIndex()
    const byId = new Map(current.map((game) => [game.publicId, game]))
    for (const candidate of games) {
      const game = parseResumeEntry(candidate)
      if (game) byId.set(game.publicId, game)
    }
    this.persistResumeIndex([...byId.values()])
  }

  loadResumeIndex(): ResumableGame[] {
    if (this.ownerId === "anonymous") return []
    return parseResumeIndex(
      parseJson(this.storage.getString(CONNECTED_KEYS.resumeIndex(this.ownerId, this.deployment))),
    )
  }

  removeResumeEntry(gameId: string): void {
    if (this.ownerId === "anonymous") return
    const current = this.loadResumeIndex()
    const remaining = current.filter((game) => game.publicId !== gameId)
    if (remaining.length === current.length) return
    this.persistResumeIndex(remaining)
  }

  private persistResumeIndex(next: ResumableGame[]): void {
    const bounded =
      next.length > RESUME_INDEX_LIMIT
        ? [...next].sort(resumeOrder).slice(0, RESUME_INDEX_LIMIT)
        : next
    const key = CONNECTED_KEYS.resumeIndex(this.ownerId, this.deployment)
    const serialized = JSON.stringify({
      schemaVersion: 1,
      games: bounded,
    } as const)
    if (this.storage.getString(key) === serialized) return
    this.storage.set(key, serialized)
    notifyResumeIndexChanged()
  }

  isMembershipMigrationComplete(): boolean {
    const value = parseJson(
      this.storage.getString(CONNECTED_KEYS.membershipMigration(this.ownerId)),
    )
    return isRecord(value) && value.schemaVersion === 1 && value.complete === true
  }

  markMembershipMigrationComplete(): void {
    this.storage.set(
      CONNECTED_KEYS.membershipMigration(this.ownerId),
      JSON.stringify({ schemaVersion: 1, complete: true }),
    )
  }

  cleanupTerminalGame(projection: ConnectedProjection, outbox: ConnectedOutbox): boolean {
    const { pending, failures } = outbox.getState()
    if (
      (projection.status !== "finished" && projection.status !== "abandoned") ||
      pending.length > 0 ||
      failures.length > 0
    )
      return false
    outbox.clear()
    this.storage.remove(CONNECTED_KEYS.projection(projection.publicId, this.ownerId))
    return true
  }

  private migrateLegacyOutbox(gameId: string, outbox: ConnectedOutbox): void {
    const legacyKey = CONNECTED_KEYS.legacyOutbox(gameId)
    const legacy = parseJson(this.storage.getString(legacyKey))
    if (!Array.isArray(legacy)) return
    const remaining: unknown[] = []
    for (const candidate of legacy) {
      const action = parsePending(candidate)
      if (!action || action.event.gameId !== gameId) continue
      if (!this.ownsActor(action) || !outbox.enqueue(action)) remaining.push(candidate)
    }
    if (remaining.length) this.storage.set(legacyKey, JSON.stringify(remaining))
    else this.storage.remove(legacyKey)
  }
}
