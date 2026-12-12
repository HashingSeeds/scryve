import { translate } from "@/i18n/translate"

import { FREE_DECK_VERSIONS, MAX_DECK_VERSIONS } from "../../../convex/lib/policy"

export type DeviceDeckSyncBlockReason =
  "syncing" | "auth" | "offline" | "dirty" | "accountFull" | "versionLimit"

export type DeviceDeckSyncBlock = {
  reason: DeviceDeckSyncBlockReason
  message: string
}

export type DeviceDeckVersionLimit = {
  versions: number
  limit: number
  premium: boolean
}

export type DeviceDeckSyncReadinessInput = {
  syncing?: boolean
  offline?: boolean
  access?: { ready: boolean; message?: string }
  dirty?: boolean
  capacity?: { canCreate: boolean }
  versions?: { count: number; premium: boolean }
}

export function versionLimitSyncMessage({ versions, limit, premium }: DeviceDeckVersionLimit) {
  return premium
    ? translate("decks:localSync.version_limit")
    : translate("decks:localSync.versionLimit", { versions, limit, remove: versions - limit })
}

function block(reason: DeviceDeckSyncBlockReason, message: string): DeviceDeckSyncBlock {
  return { reason, message }
}

export function deviceDeckSyncReadiness(
  input: DeviceDeckSyncReadinessInput,
): DeviceDeckSyncBlock | undefined {
  if (input.syncing) return block("syncing", translate("decks:localSync.syncing"))
  if (input.access && !input.access.ready)
    return block("auth", input.access.message || translate("account:cloud.reconnect"))
  if (input.offline) return block("offline", translate("account:cloud.reconnect"))
  if (input.dirty) return block("dirty", translate("decks:actions.saveFirst"))
  if (input.capacity?.canCreate === false)
    return block("accountFull", translate("connected:seats.accountFull"))
  if (input.versions) {
    const limit = input.versions.premium ? MAX_DECK_VERSIONS : FREE_DECK_VERSIONS
    if (input.versions.count > limit)
      return block(
        "versionLimit",
        versionLimitSyncMessage({
          versions: input.versions.count,
          limit,
          premium: input.versions.premium,
        }),
      )
  }
  return undefined
}
