import { router } from "expo-router"

import { InviteScannerScreen } from "@/screens/InviteScannerScreen"

export default function ScanInviteRoute() {
  return (
    <InviteScannerScreen
      onCancel={() => router.back()}
      onInvite={(invite) => {
        const seat = invite.seat === undefined ? {} : { seat: String(invite.seat) }
        if (invite.kind === "token") {
          router.replace({ pathname: "/join/[token]", params: { token: invite.token, ...seat } })
        } else {
          const nearby = invite.nearby ? { nearby: "1" } : {}
          router.replace({
            pathname: "/connected/join",
            params: { code: invite.code, ...seat, ...nearby },
          })
        }
      }}
    />
  )
}
