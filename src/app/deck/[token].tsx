import type { ReactNode } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { Redirect, router, useLocalSearchParams } from "expo-router"
import { useQuery } from "convex/react"

import { Button } from "@/components/Button"
import { Header, HeaderBack } from "@/components/Header"
import { LoadingProgress } from "@/components/LoadingProgress"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { isShareToken } from "@/features/decks/shareLinks"
import { openSetupWithDeck } from "@/features/game/gameSetup"
import { translate } from "@/i18n/translate"
import { PullListScreen } from "@/screens/PullListScreen"
import { SharedDeckScreen } from "@/screens/SharedDeckScreen"
import { SharedTradeScreen } from "@/screens/SharedTradeScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { goBack } from "@/utils/navigation"

import { api } from "../../../convex/_generated/api"

const leaveSharedDeck = () => goBack("/connected/decks")

const openDeck = (deckId: string) =>
  router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })

function SharedLinkFrame({
  status,
  children,
}: {
  status: "loading" | "unavailable"
  children?: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        title=""
        backgroundColor={theme.colors.surface}
        LeftActionComponent={
          <HeaderBack fallback="connected/decks/index" onPress={leaveSharedDeck} />
        }
      />
      <LoadingProgress
        state={status}
        edge="bottom"
        accessibilityText={translate(
          status === "loading" ? "decks:detail.loading" : "decks:shared.linkUnavailable",
        )}
      />
      {children ? <View style={themed($message)}>{children}</View> : null}
    </Screen>
  )
}

function SharedTokenResolver({ token, access }: { token: string; access: CloudAccess }) {
  const resolved = useQuery(api.pullLists.resolveSharedLink, { token })

  if (resolved === undefined) {
    return <SharedLinkFrame status="loading" />
  }
  if (resolved.kind === "pullList") {
    return <PullListScreen pullList={resolved.pullList} onBack={leaveSharedDeck} />
  }
  if (resolved.kind === "deck") {
    return (
      <SharedDeckScreen
        token={token}
        shared={resolved.deck}
        access={access}
        onBack={leaveSharedDeck}
        onPlay={openSetupWithDeck}
        onSaved={openDeck}
        onOwned={openDeck}
      />
    )
  }
  if (resolved.kind === "trade") {
    return <SharedTradeScreen trade={resolved.trade} onBack={leaveSharedDeck} />
  }
  return (
    <SharedLinkFrame status="unavailable">
      <Text testID="shared-link-unavailable" tone="dim" tx="decks:shared.linkUnavailable" />
    </SharedLinkFrame>
  )
}

export default function SharedDeckRoute() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  if (!token || !isShareToken(token)) return <Redirect href="/" />
  return (
    <CloudScreen onBack={leaveSharedDeck}>
      {(access) => (
        <ConvexQueryBoundary
          resetKey={token}
          fallback={({ retry }) => (
            <Screen preset="fixed" safeAreaEdges={["bottom"]} contentContainerStyle={$fallback}>
              <Header
                title=""
                LeftActionComponent={
                  <HeaderBack fallback="connected/decks/index" onPress={leaveSharedDeck} />
                }
              />
              <Text tone="dim" tx="decks:detail.loadFailed" />
              <Button tx="common:retry" onPress={retry} />
            </Screen>
          )}
        >
          <SharedTokenResolver token={token} access={access} />
        </ConvexQueryBoundary>
      )}
    </CloudScreen>
  )
}

const $screen: ViewStyle = { flex: 1, width: "100%" }
const $fallback: ViewStyle = { flex: 1, padding: 16, gap: 12 }
const $message: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.sm,
  paddingHorizontal: spacing.lg,
})
