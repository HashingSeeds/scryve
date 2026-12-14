import { useCallback, useRef } from "react"
import { router, useFocusEffect, useLocalSearchParams, type Href } from "expo-router"
import { useMutation } from "convex/react"

import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { invitePath } from "@/features/connected/inviteLinks"
import { JoinEventScreen } from "@/features/events/JoinEventScreen"

import { api } from "../../../convex/_generated/api"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/events"))

function JoinEvent({ access, code }: { access: CloudAccess; code?: string }) {
  const join = useMutation(api.events.join)
  const focused = useRef(false)
  const pendingJoin = useRef(0)
  const invalidate = useCallback(() => {
    focused.current = false
    pendingJoin.current += 1
  }, [])
  useFocusEffect(
    useCallback(() => {
      focused.current = true
      return invalidate
    }, [invalidate]),
  )
  return (
    <JoinEventScreen
      access={access}
      initialCode={code}
      onBack={() => {
        invalidate()
        leave()
      }}
      onOtherInvite={(invite) => {
        if (!focused.current) return
        invalidate()
        router.replace(invitePath(invite) as Href)
      }}
      onJoin={async (value) => {
        const id = ++pendingJoin.current
        const joined = await join({ code: value })
        if (!focused.current || pendingJoin.current !== id) return "joined"
        if (!joined) return "notFound"
        router.replace({ pathname: "/events/[eventId]", params: { eventId: joined.eventId } })
        return "joined"
      }}
    />
  )
}

export default function JoinEventRoute() {
  const { code } = useLocalSearchParams<{ code?: string }>()
  return (
    <CloudScreen multiplayer onBack={leave}>
      {(access) => <JoinEvent key={code ?? ""} access={access} code={code} />}
    </CloudScreen>
  )
}
