import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { useMutation } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { createLobbyIdentifiers } from "@/features/connected/identifiers"
import { buildLocalGameSnapshot } from "@/features/connected/localGameSnapshot"
import { useSeatCommanders } from "@/features/decks/seatCommander"
import { LocalGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, PlayerId } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import type { LocalConnectFeed } from "@/screens/NewGameScreen"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../../convex/_generated/api"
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
  const publishLocalGame = useMutation(api.games.publishLocalGame)
  const repository = useMemo(() => new LocalGameRepository(), [])
  const deviceId = useMemo(() => repository.getDeviceId(), [repository])
  const identifiers = useRef<Awaited<ReturnType<typeof createLobbyIdentifiers>>>(undefined)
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
        identifiers.current ??= await createLobbyIdentifiers()
        const published = await publishLocalGame(
          buildLocalGameSnapshot({
            game,
            hostPlayerId,
            operationId,
            deviceId,
            partnerPlayerIds,
            ...identifiers.current,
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
    [deviceId, game, onPublished, operationId, partnerPlayerIds, publishLocalGame],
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
