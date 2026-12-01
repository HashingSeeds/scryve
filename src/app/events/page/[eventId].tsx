import { Redirect, router, useLocalSearchParams } from "expo-router"
import { useMutation, useQuery } from "convex/react"

import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { readPublicCloudConfig } from "@/features/auth/config"
import { pickCoverPhoto } from "@/features/events/page/coverPhoto"
import { EventPageScreen, eventPageUrl } from "@/features/events/page/EventPageScreen"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"

function EventPage({ access, eventId }: { access: CloudAccess; eventId: Id<"events"> }) {
  const board = useQuery(api.events.board, { eventId })
  const settings = useQuery(api.events.pageSettings, { eventId })
  const updatePage = useMutation(api.events.updatePage)
  const coverUploadUrl = useMutation(api.events.coverUploadUrl)
  const setCover = useMutation(api.events.setCover)
  const cloud = readPublicCloudConfig()
  return (
    <EventPageScreen
      access={access}
      name={board?.name}
      settings={settings ?? undefined}
      linkFor={(slug) => (cloud.configured ? eventPageUrl(cloud.value.inviteOrigin, slug) : null)}
      onBack={() => router.back()}
      onSave={async (details) => {
        await updatePage({
          eventId,
          ...details,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      }}
      onChooseCover={async () => {
        const photo = await pickCoverPhoto()
        if (!photo) return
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
