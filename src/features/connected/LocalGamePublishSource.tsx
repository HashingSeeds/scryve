import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { useConvex, useMutation, type ConvexReactClient } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { createLobbyIdentifiers } from "@/features/connected/identifiers"
import { buildLocalGameSnapshot } from "@/features/connected/localGameSnapshot"
import { readCardDetail, saveCardDetails } from "@/features/decks/cardDetailsCache"
import { isBackground } from "@/features/decks/commanderSelection"
import { cardDetailsKey, cardSection, type DeckCard } from "@/features/decks/deckCards"
import { DeckVersionCacheRepository } from "@/features/decks/deckVersionsCache"
import { LocalGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, PlayerId } from "@/features/game/types"
import { pinnedListCards } from "@/features/stats/listSnapshots"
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

async function accountDeckHasPartners(
  game: LocalGame,
  deviceId: string,
  convex: ConvexReactClient | undefined,
): Promise<boolean> {
  const account = game.account
  if (
    !account ||
    commanderLethalDamage(game.system, game.format) === undefined ||
    isTeamVariant(game.variant)
  )
    return false
  let cards: readonly DeckCard[] | undefined
  if (account.deckVersionId) {
    cards = convex
      ? new DeckVersionCacheRepository(account.ownerId, undefined, convex.url).loadCards(
          account.deckVersionId,
        )?.cards
      : undefined
    if (!cards && convex) {
      cards = (
        await convex
          .query(api.decks.versionCards, {
            versionId: account.deckVersionId as Id<"deckVersions">,
          })
          .catch(() => undefined)
      )?.cards
    }
  } else if (account.deckKey && account.deckFingerprint) {
    cards = pinnedListCards(account.deckKey, account.deckFingerprint)
  }
  const commanders = (cards ?? []).filter((card) => cardSection(card) === "commander")
  if (commanders.length !== 2) return false
  const resolved = await Promise.all(
    commanders.map(async (card) => {
      const cached = readCardDetail(cardDetailsKey(card, "mtg"))
      if (cached?.typeLine) return cached.typeLine
      if (!card.scryfallId || !convex) return undefined
      const fetched = await convex
        .action(api.cards.byId, { scryfallId: card.scryfallId, deviceId })
        .catch(() => undefined)
      if (fetched) saveCardDetails({ [card.scryfallId]: { ...cached, ...fetched } })
      return fetched?.typeLine
    }),
  )
  return resolved.every((typeLine) => Boolean(typeLine) && !isBackground({ typeLine }))
}

export function LocalGamePublishSource(props: LocalGamePublishSourceProps) {
  return useAuthAccess().configured ? <ConfiguredPublishSource {...props} /> : null
}

function ConfiguredPublishSource({ game, onPublished, children }: LocalGamePublishSourceProps) {
  const convex = useConvex()
  const publishLocalGame = useMutation(api.games.publishLocalGame)
  const repository = useMemo(() => new LocalGameRepository(), [])
  const deviceId = useMemo(() => repository.getDeviceId(), [repository])
  const identifiers = useRef<{
    operationId: string
    value: Awaited<ReturnType<typeof createLobbyIdentifiers>>
  }>(undefined)
  const inFlight = useRef(false)
  const operationId = `publish_${game.id}`
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const publish = useCallback(
    async (hostPlayerId: PlayerId) => {
      if (inFlight.current) return
      try {
        inFlight.current = true
        setBusy(true)
        setError(undefined)
        const hasPartners = await accountDeckHasPartners(game, deviceId, convex)
        const partnerPlayerIds =
          hasPartners && game.account?.mePlayerId ? new Set([game.account.mePlayerId]) : undefined
        if (identifiers.current?.operationId !== operationId) {
          identifiers.current = { operationId, value: await createLobbyIdentifiers() }
        }
        const published = await publishLocalGame(
          buildLocalGameSnapshot({
            game,
            hostPlayerId,
            operationId,
            deviceId,
            partnerPlayerIds,
            ...identifiers.current.value,
          }),
        )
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
    [convex, deviceId, game, onPublished, operationId, publishLocalGame],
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
