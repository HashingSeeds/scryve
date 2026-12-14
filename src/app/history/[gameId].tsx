import { useEffect, useState } from "react"
import { router, useLocalSearchParams } from "expo-router"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { ConnectedGate } from "@/features/connected/ConnectedGate"
import { ConnectedSummarySource } from "@/features/connected/ConnectedSummarySource"
import { loadGuestSession } from "@/features/connected/guestSession"
import { GuestSummarySavePrompt } from "@/features/connected/GuestSummarySavePrompt"
import { isDeviceGameOwner } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"
import { namedDeck } from "@/features/stats/deckChoices"
import { localChanges, localSummaryModel } from "@/screens/gameSummary"
import { GameSummaryScreen } from "@/screens/GameSummaryScreen"

export default function GameSummaryRoute() {
  const { gameId, source } = useLocalSearchParams<{ gameId?: string; source?: string }>()
  const auth = useAuthAccess()
  const onBack = () =>
    router.canGoBack()
      ? router.back()
      : router.replace({ pathname: "/", params: { destination: "play" } })

  const stored =
    source !== "connected" && typeof gameId === "string"
      ? localGameRepository.loadHistoryDetail(gameId)
      : null
  // why: same rule as the list, so a deep link cannot open another account's game on a shared device.
  const detail =
    stored &&
    (stored.game.account === undefined ||
      isDeviceGameOwner(stored.game.account.ownerId) ||
      (auth.isSignedIn && stored.game.account.ownerId === auth.userId))
      ? stored
      : null
  const connectedId =
    typeof gameId === "string" && (source === "connected" || (!detail && auth.isSignedIn))
      ? gameId
      : undefined
  const routeGameId = typeof gameId === "string" ? gameId : undefined
  const [guestPromptToken, setGuestPromptToken] = useState<string | undefined>(() =>
    routeGameId ? loadGuestSession(routeGameId)?.guestToken : undefined,
  )
  useEffect(() => {
    setGuestPromptToken(routeGameId ? loadGuestSession(routeGameId)?.guestToken : undefined)
  }, [routeGameId])
  const liveGuestToken = routeGameId ? loadGuestSession(routeGameId)?.guestToken : undefined
  const guestToken = liveGuestToken ?? guestPromptToken

  if (connectedId) {
    return (
      <ConnectedGate guestGameId={connectedId} onBack={onBack}>
        <ConvexQueryBoundary
          resetKey={connectedId}
          fallback={({ retry }) => (
            <GameSummaryScreen
              summary={{ status: "unavailable", retry }}
              timeline={{ status: "unavailable" }}
              onBack={onBack}
              gameId={connectedId}
              onOpenSupport={() =>
                router.push({ pathname: "/feedback/new", params: { kind: "bug" } })
              }
            />
          )}
        >
          <ConnectedSummarySource publicId={connectedId} guestToken={guestToken}>
            {({ summary, timeline, viewerPlayerIds }) => (
              <GameSummaryScreen
                summary={summary}
                timeline={timeline}
                onBack={onBack}
                gameId={connectedId}
                onOpenSupport={() =>
                  router.push({ pathname: "/feedback/new", params: { kind: "bug" } })
                }
                onFeedback={() => router.push("/support")}
                moderation={
                  auth.isSignedIn ? { publicId: connectedId, viewerPlayerIds } : undefined
                }
                headerNotice={
                  guestToken ? (
                    <GuestSummarySavePrompt publicId={connectedId} guestToken={guestToken} />
                  ) : undefined
                }
              />
            )}
          </ConnectedSummarySource>
        </ConvexQueryBoundary>
      </ConnectedGate>
    )
  }

  return (
    <GameSummaryScreen
      summary={{
        status: "ready",
        value: detail ? localSummaryModel(detail.game, detail.recap) : null,
      }}
      timeline={
        detail
          ? {
              status: "ready",
              items: localChanges(detail.game),
              nextPage: { status: "exhausted" },
              olderEventsDropped: detail.eventsTruncated,
            }
          : { status: "unavailable" }
      }
      onBack={onBack}
      onDeckDetails={
        detail && namedDeck(detail.game.account)
          ? () =>
              router.push({ pathname: "/connected/decks/add", params: { gameId: detail.game.id } })
          : undefined
      }
      gameId={routeGameId}
      headerNotice={
        auth.configured && routeGameId && guestToken ? (
          <GuestSummarySavePrompt publicId={routeGameId} guestToken={guestToken} />
        ) : undefined
      }
      onOpenSupport={() => router.push({ pathname: "/feedback/new", params: { kind: "bug" } })}
      onFeedback={() => router.push("/support")}
    />
  )
}
