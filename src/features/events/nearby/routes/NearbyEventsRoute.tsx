import { useCallback, useEffect, useRef, useState } from "react"
import { router, useFocusEffect, useLocalSearchParams } from "expo-router"

import { eventStatusText } from "@/features/events/eventLogic"
import { nearbyEventClient } from "@/features/events/nearby/nearbyEventClient"
import { useNearbyEventHost } from "@/features/events/nearby/nearbyEventHost"
import {
  nearbyEventCode,
  nearbyEventServiceName,
} from "@/features/events/nearby/nearbyEventProtocol"
import { NearbyEventsScreen } from "@/features/events/nearby/NearbyEventsScreen"
import { useNearbyEvents } from "@/features/events/nearby/useNearbyEvents"
import { useNearbyImport } from "@/features/events/nearby/useNearbyImport"
import { loadLanName, saveLanName } from "@/features/lan/lanAvailability"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

export default function NearbyEventsRoute() {
  const { code } = useLocalSearchParams<{ code?: string }>()
  const { event, importedFor } = useNearbyEventHost()
  useNearbyImport()
  const { events, denied } = useNearbyEvents(
    event ? nearbyEventServiceName(event.code, event.name) : null,
  )
  const [name, setName] = useState(loadLanName)
  const [focused, setFocused] = useState(false)
  const focusedRef = useRef(false)
  const pendingJoin = useRef<{ id: number; inviteCode: string | undefined } | null>(null)
  const nextJoinId = useRef(0)

  const cancelJoin = useCallback(() => {
    if (pendingJoin.current === null) return
    pendingJoin.current = null
    nearbyEventClient.leave()
  }, [])

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true
      setFocused(true)
      return () => {
        focusedRef.current = false
        setFocused(false)
        cancelJoin()
      }
    }, [cancelJoin]),
  )

  // why: child mount effects run before parent effects, so a new invite's auto-join may already be in flight and must not be cancelled.
  useEffect(() => {
    if (pendingJoin.current && pendingJoin.current.inviteCode !== code) cancelJoin()
  }, [code, cancelJoin])

  return (
    <NearbyEventsScreen
      key={code ?? ""}
      initialCode={code}
      focused={focused}
      savedName={loadLanName()}
      hosted={
        event
          ? {
              name: event.name,
              detail: eventStatusText(event),
              running: event.status !== "finished",
              unsaved: event.status === "finished" && importedFor === null,
            }
          : null
      }
      events={events}
      denied={denied}
      name={name}
      askName
      onNameChange={setName}
      onBack={() => {
        focusedRef.current = false
        cancelJoin()
        leave()
      }}
      onHost={() => {
        focusedRef.current = false
        cancelJoin()
        router.push("/events/nearby/new")
      }}
      onOpenHosted={() => {
        focusedRef.current = false
        cancelJoin()
        router.push("/events/nearby/host")
      }}
      onJoin={async (service) => {
        const playerName = name.trim()
        saveLanName(playerName)
        const serviceCode = nearbyEventCode(service.name)
        const id = ++nextJoinId.current
        pendingJoin.current = { id, inviteCode: code }
        try {
          const outcome = await nearbyEventClient.join(service, serviceCode, playerName)
          if (pendingJoin.current?.id !== id) return "joined"
          pendingJoin.current = null
          if (focusedRef.current && outcome === "joined")
            router.push({ pathname: "/events/nearby/[code]", params: { code: serviceCode } })
          return outcome
        } finally {
          if (pendingJoin.current?.id === id) pendingJoin.current = null
        }
      }}
    />
  )
}
