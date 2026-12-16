import { useEffect } from "react"
import { Redirect, router, useLocalSearchParams } from "expo-router"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { CloudScreen } from "@/features/auth/CloudScreen"
import type { DeckMode } from "@/features/decks/DeckView"
import { guestDeckLocalId, guestDeckRouteId } from "@/features/decks/guestDeck"
import { recordRecentDeck } from "@/features/decks/recentDecks"
import { DeckDetailScreen, type DeckDetailSummary } from "@/screens/DeckDetailScreen"
import { GuestDeckDetailScreen } from "@/screens/GuestDeckDetailScreen"
import { goBack } from "@/utils/navigation"

const leaveDeck = () => goBack("/connected/decks")

export default function DeckDetailRoute() {
  const { deckId, deckName, deckGame, deckFormat, deckCardQuantity, reviewChanges, mode } =
    useLocalSearchParams<{
      reviewChanges?: string
      mode?: string
      deckId?: string
      deckName?: string
      deckGame?: string
      deckFormat?: string
      deckCardQuantity?: string
    }>()
  const initialMode: DeckMode | undefined = mode === "build" ? "build" : undefined
  const legacyGuestRoute = deckId === "guest"
  useEffect(() => {
    if (deckId && !legacyGuestRoute) recordRecentDeck(deckId)
  }, [deckId, legacyGuestRoute])
  if (!deckId || legacyGuestRoute) return <Redirect href="/connected/decks" />
  const guestLocalId = guestDeckLocalId(deckId)
  if (guestLocalId) return <LocalDeckDetailRoute localId={guestLocalId} initialMode={initialMode} />
  const cardQuantity = deckCardQuantity === undefined ? undefined : Number(deckCardQuantity)
  const summary: DeckDetailSummary | undefined =
    deckName && deckGame && deckFormat
      ? {
          name: deckName,
          game: deckGame,
          format: deckFormat,
          ...(Number.isFinite(cardQuantity) ? { cardQuantity } : {}),
        }
      : undefined
  return (
    <CloudScreen onBack={leaveDeck}>
      {(access) => (
        <DeckDetailScreen
          access={access}
          deckId={deckId}
          summary={summary}
          initialMode={initialMode}
          reviewChanges={reviewChanges === "true"}
          onBack={leaveDeck}
          onMovedToDevice={(localId) =>
            router.replace({
              pathname: "/connected/decks/[deckId]",
              params: { deckId: guestDeckRouteId(localId) },
            })
          }
          onAddMatch={(versionId, name) =>
            router.push({
              pathname: "/connected/decks/match",
              params: { deckId, versionId, deckName: name },
            })
          }
          onOpenSuggestions={() =>
            router.push({ pathname: "/connected/decks/suggestions", params: { deckId } })
          }
        />
      )}
    </CloudScreen>
  )
}

// why: CloudScreen blocks builds without sign-in, and a local deck must stay usable there.
function LocalDeckDetailRoute({
  localId,
  initialMode,
}: {
  localId: string
  initialMode?: DeckMode
}) {
  const auth = useAuthAccess()
  if (!auth.configured)
    return <GuestDeckDetailScreen localId={localId} initialMode={initialMode} onBack={leaveDeck} />
  return (
    <CloudScreen onBack={leaveDeck}>
      {(access) => (
        <GuestDeckDetailScreen
          localId={localId}
          access={access}
          initialMode={initialMode}
          onBack={leaveDeck}
          onSynced={(deckId) =>
            router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })
          }
          onAddMatch={(deckName) =>
            router.push({
              pathname: "/connected/decks/match",
              params: { deckId: guestDeckRouteId(localId), localId, deckName },
            })
          }
        />
      )}
    </CloudScreen>
  )
}
