import { useEffect, useMemo } from "react"
import { useQuery } from "convex/react"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { isDeckSyncEnabled, useDeckSync, type DeckShelfItem } from "@/features/decks/decksSync"
import { useDeckMetadataWrites } from "@/features/decks/decksSyncWrites"
import { useLocalDeckLeftovers } from "@/features/decks/localDeckSync"

import { api } from "../../../convex/_generated/api"

export type AccountDeckSnapshot = {
  ownerId: string
  decks: readonly DeckShelfItem[]
  hiddenLocalIds: ReadonlySet<string>
}

function useMergedAccountDecks(
  ownerId: string,
  ready: boolean,
  onlineMine?: Parameters<typeof useDeckSync>[3],
) {
  const syncEnabled = useMemo(() => isDeckSyncEnabled(), [])
  const scopedOnline = onlineMine && onlineMine.ownerId === ownerId ? onlineMine : undefined
  const synced = useDeckSync(syncEnabled, ownerId, ready, scopedOnline)
  const leftovers = useLocalDeckLeftovers(synced, ownerId, ready)
  const writes = useDeckMetadataWrites(syncEnabled, ownerId, ready)

  const decks = useMemo<readonly DeckShelfItem[]>(() => {
    if (!syncEnabled) return scopedOnline?.decks ?? []
    const syncedMeta = new Map(synced.metadata.map((deck) => [String(deck.deckId), deck]))
    const pendingMeta = new Map(writes.metadata.map((deck) => [String(deck.deckId), deck]))
    return synced.decks
      .filter((deck) => !pendingMeta.get(String(deck._id))?.deleted)
      .map((deck) => {
        const id = String(deck._id)
        const pending = pendingMeta.get(id)
        const syncedRow = syncedMeta.get(id)
        return {
          ...deck,
          deckKey: deck.deckKey ?? syncedRow?.deckKey,
          name: pending?.name ?? deck.name,
          format: pending?.format ?? deck.format,
          updatedAt: pending?.updatedAt ?? deck.updatedAt ?? syncedRow?.updatedAt,
        }
      })
  }, [scopedOnline, syncEnabled, synced.decks, synced.metadata, writes.metadata])

  const hiddenKey = [...leftovers.localIds].sort().join("\0")
  const hiddenLocalIds = useMemo<ReadonlySet<string>>(
    () => new Set(hiddenKey ? hiddenKey.split("\0") : []),
    [hiddenKey],
  )

  return { decks, hiddenLocalIds }
}

function AccountDecksQuery({
  ownerId,
  onChange,
}: {
  ownerId: string
  onChange: (snapshot: AccountDeckSnapshot) => void
}) {
  const profile = useConnectedProfile()
  const ready = profile.status === "ready"
  const onlineMine = useQuery(api.decks.listMine, ready ? { compact: true } : "skip")
  const { decks, hiddenLocalIds } = useMergedAccountDecks(ownerId, ready, onlineMine)
  useEffect(() => {
    onChange({ ownerId, decks, hiddenLocalIds })
  }, [decks, hiddenLocalIds, onChange, ownerId])
  return null
}

function AccountDecksCached({
  ownerId,
  onChange,
}: {
  ownerId: string
  onChange: (snapshot: AccountDeckSnapshot) => void
}) {
  const { decks, hiddenLocalIds } = useMergedAccountDecks(ownerId, false)
  useEffect(() => {
    onChange({ ownerId, decks, hiddenLocalIds })
  }, [decks, hiddenLocalIds, onChange, ownerId])
  return null
}

export function MyDecksAccountSource({
  ownerId,
  onChange,
}: {
  ownerId: string
  onChange: (snapshot: AccountDeckSnapshot) => void
}) {
  return (
    <ConvexQueryBoundary
      resetKey={ownerId}
      fallback={() => <AccountDecksCached ownerId={ownerId} onChange={onChange} />}
    >
      <ConnectedProfileProvider key={ownerId}>
        <AccountDecksQuery ownerId={ownerId} onChange={onChange} />
      </ConnectedProfileProvider>
    </ConvexQueryBoundary>
  )
}
