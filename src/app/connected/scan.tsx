import { useCallback, useRef } from "react"
import { router, useFocusEffect, type Href } from "expo-router"

import { invitePath } from "@/features/connected/inviteLinks"
import { InviteScannerScreen } from "@/screens/InviteScannerScreen"

export default function ScanInviteRoute() {
  const focused = useRef(false)
  useFocusEffect(
    useCallback(() => {
      focused.current = true
      return () => {
        focused.current = false
      }
    }, []),
  )
  return (
    <InviteScannerScreen
      onCancel={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      onInvite={(invite) => {
        if (!focused.current) return
        router.replace(invitePath(invite) as Href)
      }}
    />
  )
}
