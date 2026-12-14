import { useState } from "react"
import type { ViewStyle } from "react-native"
import { ScrollView } from "react-native"
import { router, useLocalSearchParams } from "expo-router"

import { Header } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { CloudScreen } from "@/features/auth/CloudScreen"
import { lanPlayAvailable } from "@/features/lan/lanAvailability"
import { NearbyGameList } from "@/features/lan/NearbyGameList"
import { JoinConnectedScreen } from "@/screens/JoinConnectedScreen"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { goBack } from "@/utils/navigation"

const openNearbyLobby = () => router.push("/lan")

export default function JoinRoute() {
  const { code, seat, nearby } = useLocalSearchParams<{
    code?: string
    seat?: string
    nearby?: string
  }>()
  // why: a warm invite link changes the code without remounting this route, and both code fields start from it.
  return (
    <Join
      key={`${code}:${seat}:${nearby}`}
      code={code}
      seat={seat ? Number(seat) : undefined}
      nearby={nearby === "1"}
    />
  )
}

function Join({ code, seat, nearby }: { code?: string; seat?: number; nearby: boolean }) {
  const { configured, isSignedIn, userId } = useAuthAccess()
  const [typed, setTyped] = useState(code)
  // why: a nearby QR's game is only on the host's Wi-Fi, so the guest skips the server lookup and its sign-in.
  if ((nearby || !configured) && lanPlayAvailable())
    return <NearbyOnlyJoin code={code} ownerId={isSignedIn ? userId : undefined} />
  return (
    <CloudScreen multiplayer onBack={() => router.dismissTo("/")}>
      {(access) => (
        <JoinConnectedScreen
          // why: nearby games need no account, so a signed-out guest sees Join, and sign-in waits until a code no nearby game matched is joined.
          access={
            access.signedIn ? access : { ...access, message: undefined, actionLabel: undefined }
          }
          initialCode={code}
          initialSeat={seat}
          onCodeChange={setTyped}
          nearby={<NearbyGameList code={typed} ownerId={access.ownerId} onJoin={openNearbyLobby} />}
          onBack={() => router.back()}
          onScan={() => router.push("/connected/scan")}
          onUseNearby={
            lanPlayAvailable() ? () => router.push("/connected/join?nearby=1") : undefined
          }
          onJoined={(id) =>
            router.replace({ pathname: "/connected/lobby/[gameId]", params: { gameId: id } })
          }
        />
      )}
    </CloudScreen>
  )
}

function NearbyOnlyJoin({ code, ownerId }: { code?: string; ownerId?: string }) {
  const { themed } = useAppTheme()
  return (
    <Screen preset="fixed" safeAreaEdges={["bottom"]} contentContainerStyle={$styles.flex1}>
      <Header onBack={() => goBack()} />
      <ScrollView style={$styles.flex1} contentContainerStyle={themed($content)}>
        <NearbyGameList code={code} findsCode ownerId={ownerId} onJoin={openNearbyLobby} />
      </ScrollView>
    </Screen>
  )
}

const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.lg,
  paddingHorizontal: spacing.md,
})
