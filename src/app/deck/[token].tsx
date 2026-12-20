import { useRef } from "react"
import type { ViewStyle } from "react-native"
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
import { useAppTheme } from "@/theme/context"
import { goBack } from "@/utils/navigation"

import { api } from "../../../convex/_generated/api"

const leaveSharedDeck = () => goBack("/connected/decks")

const openDeck = (deckId: string) =>
  router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })

function SharedTokenLoading() {
  const { theme } = useAppTheme()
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
        state="loading"
        edge="bottom"
        accessibilityText={translate("decks:detail.loading")}
      />
    </Screen>
  )
}

function SharedTokenResolver({ token, access }: { token: string; access: CloudAccess }) {
  const pullList = useQuery(api.pullLists.byToken, { token })
  const sharedDeck = useQuery(api.decks.shared, { token })
  const wasPullList = useRef(false)

  if (pullList) {
    wasPullList.current = true
    return <PullListScreen token={token} onBack={leaveSharedDeck} />
  }
  if (sharedDeck) {
    return (
      <SharedDeckScreen
        token={token}
        access={access}
        onBack={leaveSharedDeck}
        onPlay={openSetupWithDeck}
        onSaved={openDeck}
        onOwned={openDeck}
      />
    )
  }
  if (pullList === undefined || sharedDeck === undefined) {
    return <SharedTokenLoading />
  }
  if (wasPullList.current) {
    return <PullListScreen token={token} onBack={leaveSharedDeck} />
  }
  return (
    <SharedDeckScreen
      token={token}
      access={access}
      onBack={leaveSharedDeck}
      onPlay={openSetupWithDeck}
      onSaved={openDeck}
      onOwned={openDeck}
    />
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
