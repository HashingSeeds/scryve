import { useCallback, useEffect, useRef, useState } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { router, useLocalSearchParams } from "expo-router"
import { useUser } from "@clerk/expo"
import { useConvexAuth, useMutation } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { ConnectedGate } from "@/features/connected/ConnectedGate"
import { ConnectedSummarySource } from "@/features/connected/ConnectedSummarySource"
import { loadGuestSession, removeGuestSession } from "@/features/connected/guestSession"
import { connectedProfileName } from "@/features/connected/useConnectedProfile"
import { isDeviceGameOwner } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"
import { namedDeck } from "@/features/stats/deckChoices"
import { translate } from "@/i18n/translate"
import { localChanges, localSummaryModel } from "@/screens/gameSummary"
import { GameSummaryScreen } from "@/screens/GameSummaryScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../../convex/_generated/api"

function GuestSummarySavePrompt({
  publicId,
  guestToken,
}: {
  publicId: string
  guestToken: string
}) {
  const { themed } = useAppTheme()
  const auth = useAuthAccess()
  const { isLoaded: isUserLoaded, user } = useUser()
  const { isAuthenticated } = useConvexAuth()
  const syncUser = useMutation(api.users.syncCurrent)
  const claimGuestSeat = useMutation(api.games.claimGuestSeat)
  const [status, setStatus] = useState<"prompt" | "saving" | "saved">("prompt")
  const [error, setError] = useState<string>()
  const attemptedRef = useRef(false)

  const claimNow = useCallback(() => {
    setStatus("saving")
    setError(undefined)
    void (async () => {
      await syncUser({
        displayName: connectedProfileName(user?.username),
        avatarUrl: user?.imageUrl,
        username: user?.username ?? "",
      })
      await claimGuestSeat({ publicId, guestToken })
      removeGuestSession(publicId)
      setStatus("saved")
    })().catch((cause) => {
      setStatus("prompt")
      setError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:join.failed"),
        ),
      )
    })
  }, [claimGuestSeat, guestToken, publicId, syncUser, user?.imageUrl, user?.username])

  useEffect(() => {
    if (!isAuthenticated || !isUserLoaded || attemptedRef.current) return
    attemptedRef.current = true
    claimNow()
  }, [claimNow, isAuthenticated, isUserLoaded])

  if (status === "saved") {
    return (
      <View testID="guest-summary-saved" style={themed($guestPrompt)}>
        <Text size="xs" weight="medium" tx="connected:guest.summarySaved" />
      </View>
    )
  }

  return (
    <View testID="guest-summary-prompt" style={themed($guestPrompt)}>
      <Text size="sm" weight="medium" tx="connected:guest.summaryTitle" />
      <Text size="xs" tone="dim" tx="connected:guest.summaryBody" />
      {error ? <AlertNote testID="guest-summary-error" text={error} /> : null}
      {!auth.isSignedIn ? (
        <Button
          testID="guest-summary-sign-in"
          tx="connected:guest.summarySignIn"
          preset="primary"
          disabled={status === "saving"}
          onPress={() => auth.openAuth()}
        />
      ) : error ? (
        <Button
          testID="guest-summary-retry"
          tx="common:tryAgain"
          preset="primary"
          disabled={status === "saving"}
          onPress={claimNow}
        />
      ) : null}
    </View>
  )
}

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

const $guestPrompt: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  gap: spacing.xs,
  padding: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
  marginBottom: spacing.sm,
})
