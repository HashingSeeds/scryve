import type { ReactElement } from "react"
import { router } from "expo-router"
import { useQuery } from "convex/react"

import { Button } from "@/components/Button"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { EventFrame } from "@/features/events/EventFrame"
import { EventListScreen } from "@/features/events/EventListScreen"
import type { BackAction } from "@/features/game/useBackToBoard"
import { nearbyBetaAvailable } from "@/features/lan/lanAvailability"
import { useNearbyOnly } from "@/features/lan/nearbyOnly"
import { translate } from "@/i18n/translate"

import { api } from "../../../convex/_generated/api"

function EventList({
  access,
  back,
  headerRight,
  inTabBar,
}: {
  access: CloudAccess
  back: BackAction
  headerRight?: ReactElement
  inTabBar?: boolean
}) {
  const events = useQuery(api.events.mine, access.ready ? {} : "skip")
  return (
    <EventListScreen
      access={access}
      events={events}
      onBack={back.onPress}
      back={back}
      headerRight={headerRight}
      inTabBar={inTabBar}
      onNew={() => router.push("/events/new")}
      onJoin={() => router.push("/events/join")}
      onOpen={(eventId) => router.push({ pathname: "/events/[eventId]", params: { eventId } })}
      onNearby={nearbyBetaAvailable() ? () => router.push("/events/nearby") : undefined}
    />
  )
}

export function EventsTab({
  back,
  headerRight,
  inTabBar = false,
}: {
  back: BackAction
  headerRight?: ReactElement
  inTabBar?: boolean
}) {
  const nearbyOnly = useNearbyOnly()
  if (nearbyOnly) {
    return (
      <EventFrame
        title={translate("events:title")}
        onBack={back.onPress}
        back={back}
        headerAction={headerRight}
        inTabBar={inTabBar}
      >
        <Button
          testID="nearby-events-button"
          tx="events:nearby.title"
          onPress={() => router.push("/events/nearby")}
        />
      </EventFrame>
    )
  }
  return (
    <CloudScreen multiplayer onBack={back.onPress}>
      {(access) => (
        <ConvexQueryBoundary
          fallback={({ retry }) => (
            <EventListScreen
              access={{ ...access, ready: false, request: retry }}
              events={[]}
              onBack={back.onPress}
              back={back}
              headerRight={headerRight}
              inTabBar={inTabBar}
              onNew={() => router.push("/events/new")}
              onJoin={() => router.push("/events/join")}
              onOpen={(eventId) =>
                router.push({ pathname: "/events/[eventId]", params: { eventId } })
              }
              onNearby={nearbyBetaAvailable() ? () => router.push("/events/nearby") : undefined}
            />
          )}
        >
          <EventList access={access} back={back} headerRight={headerRight} inTabBar={inTabBar} />
        </ConvexQueryBoundary>
      )}
    </CloudScreen>
  )
}
