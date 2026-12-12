import { useEffect, useRef, useState, type ReactNode } from "react"
import { useUser } from "@clerk/expo"
import { useConvex, useQuery } from "convex/react"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { LobbyDeviceDecks } from "@/features/connected/LobbySeatList"
import { deviceDeckSyncReadiness } from "@/features/decks/deviceDeckSyncReadiness"
import { useGuestDecks, type GuestDeck } from "@/features/decks/guestDeck"
import { LocalDeckAccountDialog } from "@/features/decks/LocalDeckAccountDialog"
import {
  localDeckSyncErrorMessage,
  useLocalDeckSync,
  type LocalDeckSyncResult,
} from "@/features/decks/localDeckSync"
import { translate } from "@/i18n/translate"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"

type OtherAccount = {
  seat: number
  result: Extract<LocalDeckSyncResult, { status: "other_account" }>
}

export function LobbyDeviceDeckSource({
  online,
  capacity,
  onUse,
  children,
}: {
  online: boolean
  capacity?: { canCreate: boolean }
  onUse: (seat: number, deckVersionId: string) => Promise<void>
  children: (device: LobbyDeviceDecks) => ReactNode
}) {
  const convex = useConvex()
  const { user } = useUser()
  const locals = useGuestDecks()
  const { sync } = useLocalDeckSync(user?.id)
  const checkVersionEntitlement =
    online && Boolean(user?.id) && locals.some((deck) => Boolean(deck.versions?.length))
  const [versionPremium, setVersionPremium] = useState<boolean>()
  useEffect(() => {
    if (!checkVersionEntitlement) setVersionPremium(undefined)
  }, [checkVersionEntitlement])
  const [syncingLocalId, setSyncingLocalId] = useState<string>()
  const syncingRef = useRef<string>(undefined)
  const [failure, setFailure] = useState<{ localId: string; error: string }>()
  const [otherAccount, setOtherAccount] = useState<OtherAccount>()

  function setSyncing(localId: string | undefined) {
    syncingRef.current = localId
    setSyncingLocalId(localId)
  }

  async function pickSynced(seat: number, deckId: Id<"decks">) {
    const { version } = await convex.query(api.decks.detail, { deckId })
    if (version) await onUse(seat, version._id)
  }

  function blockFor(local: GuestDeck) {
    return deviceDeckSyncReadiness({
      offline: !online,
      capacity,
      versions:
        versionPremium !== undefined && local.versions
          ? { count: local.versions.length, premium: versionPremium }
          : undefined,
    })
  }

  async function syncAndUse(seat: number, localId: string) {
    const local = locals.find((deck) => deck.localId === localId)
    if (syncingRef.current || (local && blockFor(local))) return
    setSyncing(localId)
    setFailure(undefined)
    try {
      const result = await sync(localId)
      // why: once synced, the deck is listed under Account, so a failed pick there is a tap away.
      if (result.status === "synced") await pickSynced(seat, result.deckId).catch(() => undefined)
      else if (result.status === "other_account") setOtherAccount({ seat, result })
      else
        setFailure({
          localId,
          error:
            result.status === "limit_reached"
              ? (deviceDeckSyncReadiness({ capacity: { canCreate: false } })?.message ??
                localDeckSyncErrorMessage(result))
              : localDeckSyncErrorMessage(result),
        })
    } catch (cause) {
      setFailure({
        localId,
        error: convexErrorMessage(cause, translate("decks:localSync.failed")),
      })
    } finally {
      setSyncing(undefined)
    }
  }

  return (
    <>
      {checkVersionEntitlement ? (
        // why: if the Convex user profile is still being provisioned, Nearby play must still work and the server's version_limit response covers the check.
        <ConvexQueryBoundary fallback={() => null}>
          <VersionEntitlementQuery onChange={setVersionPremium} />
        </ConvexQueryBoundary>
      ) : null}
      {children({
        decks: locals.map((local) => ({
          localId: local.localId,
          deckKey: local.deckKey ?? local.localId,
          game: local.deck.game,
          format: local.deck.format,
          name: local.deck.name,
          cardQuantity: local.deck.cards.reduce((total, card) => total + card.quantity, 0),
          syncBlocked: blockFor(local),
          error: failure?.localId === local.localId ? failure.error : undefined,
        })),
        syncingLocalId,
        onSyncAndUse: (seat, localId) => void syncAndUse(seat, localId),
      })}
      {otherAccount ? (
        <LocalDeckAccountDialog
          result={otherAccount.result}
          onClose={() => setOtherAccount(undefined)}
          onSynced={(deckId) => {
            const { seat } = otherAccount
            setOtherAccount(undefined)
            void pickSynced(seat, deckId).catch(() => undefined)
          }}
        />
      ) : null}
    </>
  )
}

function VersionEntitlementQuery({
  onChange,
}: {
  onChange: (versionPremium: boolean | undefined) => void
}) {
  const entitlements = useQuery(api.entitlements.current)
  const premium = entitlements === undefined ? undefined : entitlements.deckVersions === true
  useEffect(() => onChange(premium), [premium, onChange])
  return null
}
