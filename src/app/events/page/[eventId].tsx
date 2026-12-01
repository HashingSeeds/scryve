import { Redirect, router, useLocalSearchParams } from "expo-router"
import { useConvexAuth, useMutation, useQuery } from "convex/react"

import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { readPublicCloudConfig } from "@/features/auth/config"
import { pickCoverPhoto } from "@/features/events/page/coverPhoto"
import { EventPageScreen, eventPageUrl } from "@/features/events/page/EventPageScreen"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import { eventError } from "../../../../convex/lib/events/commands"
import { isCoverPhoto } from "../../../../convex/lib/policy"

function EventPage({ access, eventId }: { access: CloudAccess; eventId: Id<"events"> }) {
  // why: pageSettings is null for anyone but the organizer, so it waits for sign-in; null after that means the event is gone.
  const { isAuthenticated } = useConvexAuth()
  const settings = useQuery(api.events.pageSettings, isAuthenticated ? { eventId } : "skip")
  const updatePage = useMutation(api.events.updatePage)
  const coverUploadUrl = useMutation(api.events.coverUploadUrl)
  const setCover = useMutation(api.events.setCover)
  const cloud = readPublicCloudConfig()
  return (
    <EventPageScreen
      access={access}
      settings={settings}
      linkFor={(slug) => (cloud.configured ? eventPageUrl(cloud.value.inviteOrigin, slug) : null)}
      onBack={() => router.back()}
      onSave={async (details) => {
        await updatePage({ eventId, ...details })
      }}
      onChooseCover={async () => {
        const photo = await pickCoverPhoto()
        if (!photo) return
        if (!isCoverPhoto({ type: photo.type, size: photo.body.size }))
          throw eventError("cover_rejected", "Cover rejected before upload")
        const uploaded = await fetch(await coverUploadUrl({ eventId }), {
          method: "POST",
          headers: { "Content-Type": photo.type },
          body: photo.body,
        })
        if (!uploaded.ok) throw new Error("Cover upload failed")
        const { storageId } = (await uploaded.json()) as { storageId: Id<"_storage"> }
        await setCover({ eventId, coverId: storageId })
      }}
      onRemoveCover={async () => {
        await setCover({ eventId, coverId: null })
      }}
    />
  )
}

export default function EventPageRoute() {
  const { eventId } = useLocalSearchParams<{ eventId?: string }>()
  if (typeof eventId !== "string") return <Redirect href="/events" />
  return (
    <CloudScreen multiplayer onBack={() => router.back()}>
      {(access) => <EventPage access={access} eventId={eventId as Id<"events">} />}
    </CloudScreen>
  )
}
