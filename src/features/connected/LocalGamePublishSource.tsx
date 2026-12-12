import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { useConvex, useMutation } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { createLobbyIdentifiers } from "@/features/connected/identifiers"
import {
  buildLocalGameSnapshot,
  type LocalGameSnapshot,
} from "@/features/connected/localGameSnapshot"
import { readCardDetail } from "@/features/decks/cardDetailsCache"
import { cardDetailsKey } from "@/features/decks/deckCards"
import { DeckVersionCacheRepository } from "@/features/decks/deckVersionsCache"
import { seatCommanders, useSeatCommanders } from "@/features/decks/seatCommander"
import { LocalGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, PlayerId } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import type { LocalConnectFeed } from "@/screens/NewGameScreen"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { commanderLethalDamage } from "../../../convex/lib/gameRules"
import { isTeamVariant } from "../../../convex/lib/teamVariants"

export interface PublishedGame {
  publicId: string
  manualCode: string
}

interface LocalGamePublishSourceProps {
  game: LocalGame
  onPublished: (published: PublishedGame) => void
  children: (feed: LocalConnectFeed) => ReactNode
}

export function LocalGamePublishSource(props: LocalGamePublishSourceProps) {
  return useAuthAccess().configured ? <ConfiguredPublishSource {...props} /> : null
}

function ConfiguredPublishSource({ game, onPublished, children }: LocalGamePublishSourceProps) {
  const convex = useConvex()
  const publishLocalGame = useMutation(api.games.publishLocalGame)
  const repository = useMemo(() => new LocalGameRepository(), [])
  const deviceId = useMemo(() => repository.getDeviceId(), [repository])
  const identifiers = useRef<Awaited<ReturnType<typeof createLobbyIdentifiers>>>(undefined)
  // why: a retry after a lost response must send the exact snapshot the first attempt committed, or the receipt rejects it as reused with different data.
  const pendingSnapshot = useRef<LocalGameSnapshot>(undefined)
  const inFlight = useRef(false)
  const operationId = `publish_${game.id}`
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const account = game.account
  const accountDeck = useMemo(() => {
    if (
      !account ||
      commanderLethalDamage(game.system, game.format) === undefined ||
      isTeamVariant(game.variant)
    )
      return undefined
    if (account.deckVersionId) return { ownerId: account.ownerId, versionId: account.deckVersionId }
    return account.deckKey && account.deckFingerprint
      ? { deckKey: account.deckKey, fingerprint: account.deckFingerprint }
      : undefined
  }, [account, game.format, game.system, game.variant])
  const accountDeckPartners = useSeatCommanders(accountDeck).length === 2
  const partnerPlayerIds = useMemo(
    () => (accountDeckPartners && account?.mePlayerId ? new Set([account.mePlayerId]) : undefined),
    [account?.mePlayerId, accountDeckPartners],
  )

  const publish = useCallback(
    async (hostPlayerId: PlayerId) => {
      if (inFlight.current) return
      try {
        inFlight.current = true
        setBusy(true)
        setError(undefined)
        let snapshot =
          pendingSnapshot.current?.operationId === operationId &&
          pendingSnapshot.current.hostLocalId === hostPlayerId
            ? pendingSnapshot.current
            : undefined
        if (!snapshot) {
          let resolvedPartnerIds = partnerPlayerIds
          if (
            !resolvedPartnerIds &&
            account?.mePlayerId &&
            accountDeck &&
            "versionId" in accountDeck &&
            accountDeck.ownerId &&
            accountDeck.versionId &&
            convex
          ) {
            const cached = new DeckVersionCacheRepository(
              accountDeck.ownerId,
              undefined,
              convex.url,
            ).loadCards(accountDeck.versionId)
            const cards =
              cached?.cards ??
              (
                await convex
                  .query(api.decks.versionCards, {
                    versionId: accountDeck.versionId as Id<"deckVersions">,
                  })
                  .catch(() => undefined)
              )?.cards
            if (
              cards &&
              seatCommanders(cards, (card) => readCardDetail(cardDetailsKey(card, "mtg")))
                .length === 2
            ) {
              resolvedPartnerIds = new Set([account.mePlayerId])
            }
          }
          identifiers.current ??= await createLobbyIdentifiers()
          snapshot = buildLocalGameSnapshot({
            game,
            hostPlayerId,
            operationId,
            deviceId,
            partnerPlayerIds: resolvedPartnerIds,
            ...identifiers.current,
          })
          pendingSnapshot.current = snapshot
        }
        const published = await publishLocalGame(snapshot)
        onPublished({ publicId: published.publicId, manualCode: published.manualCode })
      } catch (cause) {
        setError(
          convexErrorMessage(
            cause,
            cause instanceof Error ? cause.message : translate("connected:publish.failed"),
          ),
        )
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    },
    [
      account?.mePlayerId,
      accountDeck,
      convex,
      deviceId,
      game,
      onPublished,
      operationId,
      partnerPlayerIds,
      publishLocalGame,
    ],
  )

  const feed = useMemo<LocalConnectFeed>(
    () => ({
      busy,
      error,
      publish: (hostPlayerId) => void publish(hostPlayerId),
    }),
    [busy, error, publish],
  )

  return children(feed)
}
