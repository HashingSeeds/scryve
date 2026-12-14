import { router, useLocalSearchParams } from "expo-router"

import { Button } from "@/components/Button"
import { Header } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { CloudScreen } from "@/features/auth/CloudScreen"
import { INVITE_CODE_LENGTH, isInviteToken } from "@/features/connected/inviteLinks"
import { lanPlayAvailable } from "@/features/lan/lanAvailability"
import { JoinConnectedScreen } from "@/screens/JoinConnectedScreen"

export default function InviteRoute() {
  const { token, seat } = useLocalSearchParams<{ token: string; seat?: string }>()
  if (!isInviteToken(token ?? "")) {
    return (
      <Screen preset="auto" safeAreaEdges={["top", "bottom"]}>
        <Header titleTx="connected:invalidInvite.header" onBack={() => router.dismissTo("/")} />
        <Text preset="heading" accessibilityRole="header" tx="connected:invalidInvite.title" />
        <Text
          accessibilityRole="alert"
          tx="connected:invalidInvite.message"
          txOptions={{ length: INVITE_CODE_LENGTH }}
        />
        <Button
          tx="connected:invalidInvite.enterCode"
          onPress={() => router.replace("/connected/join")}
        />
        <Button
          tx="connected:invalidInvite.openPlay"
          onPress={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        />
      </Screen>
    )
  }
  return (
    <CloudScreen multiplayer onBack={() => router.dismissTo("/")}>
      {(access) => (
        <JoinConnectedScreen
          access={
            access.signedIn ? access : { ...access, message: undefined, actionLabel: undefined }
          }
          key={`${token}:${seat}`}
          inviteToken={token}
          initialSeat={seat ? Number(seat) : undefined}
          onBack={() => router.dismissTo("/")}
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
