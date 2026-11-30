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

const openNearbyLobby = () => router.push("/lan")

export default function JoinRoute() {
  const { code, seat } = useLocalSearchParams<{ code?: string; seat?: string }>()
  // why: a warm invite link changes the code without remounting this route, and both code fields start from it.
  return <Join key={`${code}:${seat}`} code={code} seat={seat ? Number(seat) : undefined} />
}

function Join({ code, seat }: { code?: string; seat?: number }) {
  const { configured } = useAuthAccess()
  const [typed, setTyped] = useState(code)
  if (!configured && lanPlayAvailable()) return <NearbyOnlyJoin code={code} />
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
          onJoined={(id) =>
            router.replace({ pathname: "/connected/lobby/[gameId]", params: { gameId: id } })
          }
        />
      )}
    </CloudScreen>
  )
}

function NearbyOnlyJoin({ code }: { code?: string }) {
  const { themed } = useAppTheme()
  return (
    <Screen preset="fixed" safeAreaEdges={["bottom"]} contentContainerStyle={$styles.flex1}>
      <Header onBack={() => router.back()} />
      <ScrollView style={$styles.flex1} contentContainerStyle={themed($content)}>
        <NearbyGameList code={code} onJoin={openNearbyLobby} />
      </ScrollView>
    </Screen>
  )
}

const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.lg,
  paddingHorizontal: spacing.md,
})
