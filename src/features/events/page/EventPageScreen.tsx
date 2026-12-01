import { useState } from "react"
import type { ImageStyle } from "react-native"
import { Platform, Share, View } from "react-native"
import * as Clipboard from "expo-clipboard"
import { Image } from "expo-image"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { EmptyState } from "@/components/EmptyState"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"

import { nextHour } from "./startsAt"
import { StartsAtField } from "./StartsAtField"
import { MAX_EVENT_ABOUT_LENGTH, MAX_VENUE_LENGTH } from "../../../../convex/lib/policy"
import { $action, $actions, $section, EventFrame } from "../EventFrame"
import { eventErrorText } from "../eventLogic"

export const eventPageUrl = (origin: string, slug: string) => `${origin}/events/${slug}`

export interface EventPageSettings {
  readonly name: string
  readonly slug: string | null
  readonly startsAt: number | null
  readonly venue: string
  readonly about: string
  readonly coverUrl: string | null
}

export interface EventPageDetails {
  startsAt: number
  // why: sent only with a new start time, so editing the venue from another zone doesn't move the event.
  timeZone?: string
  venue: string
  about: string
}

export function EventPageScreen({
  access,
  settings,
  linkFor,
  onBack,
  onSave,
  onChooseCover,
  onRemoveCover,
}: {
  access: CloudAccess
  settings: EventPageSettings | null | undefined
  linkFor: (slug: string) => string | null
  onBack: () => void
  onSave: (details: EventPageDetails) => Promise<void>
  onChooseCover: () => Promise<void>
  onRemoveCover: () => Promise<void>
}) {
  const { themed } = useAppTheme()
  const [startsAt, setStartsAt] = useState<number>()
  const [suggestedStart] = useState(() => nextHour().getTime())
  const [venue, setVenue] = useState<string>()
  const [about, setAbout] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState(false)
  const details = settings && {
    startsAt: startsAt ?? settings.startsAt ?? suggestedStart,
    ...(startsAt !== undefined || settings.startsAt === null
      ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
      : {}),
    venue: venue ?? settings.venue,
    about: about ?? settings.about,
  }
  const link = settings?.slug ? linkFor(settings.slug) : null

  async function run(command: () => Promise<void>) {
    setBusy(true)
    setError(undefined)
    try {
      await command()
    } catch (cause) {
      setError(eventErrorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function share(url: string) {
    setCopied(false)
    // why: browsers without a share sheet (desktop Firefox) reject Share.share, so the link is copied instead.
    if (Platform.OS === "web" && typeof navigator.share !== "function") {
      setCopied(await Clipboard.setStringAsync(url))
      return
    }
    try {
      await Share.share({
        message: translate("events:page.shareMessage", { name: settings?.name, url }),
      })
    } catch (cause) {
      // why: closing the browser's share sheet rejects with AbortError, which is not a failure.
      if (!(cause instanceof Error && cause.name === "AbortError"))
        setError(translate("events:failed"))
    }
  }

  if (settings === null)
    return (
      <EventFrame title={translate("events:page.title")} access={access} onBack={onBack}>
        <EmptyState
          imageSource={null}
          heading={translate("events:notFound")}
          buttonTx="common:back"
          buttonOnPress={onBack}
        />
      </EventFrame>
    )

  return (
    <EventFrame
      title={translate("events:page.title")}
      access={access}
      loading={settings === undefined}
      onBack={onBack}
      footer={
        details ? (
          <>
            {error ? <AlertNote testID="event-page-error" text={error} /> : null}
            <Button
              testID="save-event-page-button"
              preset="primary"
              disabled={busy}
              tx={link ? "events:page.save" : "events:page.create"}
              onPress={() => void run(() => onSave(details))}
            />
          </>
        ) : undefined
      }
    >
      {settings && details ? (
        <>
          {link ? (
            <View style={themed($section)}>
              <Text preset="formLabel" size="xs" tx="events:page.link" />
              <Text testID="event-page-link" selectable text={link} />
              <View style={themed($actions)}>
                <Button
                  testID="share-event-page-button"
                  style={$action}
                  tx={copied ? "events:page.copied" : "events:page.share"}
                  onPress={() => void share(link)}
                />
              </View>
            </View>
          ) : (
            <Text size="xs" tone="dim" tx="events:page.intro" />
          )}
          <View style={themed($section)}>
            <Text preset="formLabel" size="xs" tx="events:page.cover" />
            {settings.coverUrl ? (
              <Image source={settings.coverUrl} style={$cover} contentFit="cover" />
            ) : null}
            <View style={themed($actions)}>
              <Button
                testID="choose-cover-button"
                style={$action}
                disabled={busy}
                tx="events:page.chooseCover"
                onPress={() => void run(onChooseCover)}
              />
              {settings.coverUrl ? (
                <Button
                  testID="remove-cover-button"
                  style={$action}
                  disabled={busy}
                  tx="events:page.removeCover"
                  onPress={() => void run(onRemoveCover)}
                />
              ) : null}
            </View>
          </View>
          <StartsAtField
            label={translate("events:page.startsAt")}
            value={new Date(details.startsAt)}
            onChange={(date) =>
              setStartsAt(date.getTime() === settings.startsAt ? undefined : date.getTime())
            }
          />
          <TextField
            testID="event-venue-input"
            labelTx="events:page.venue"
            placeholder={translate("events:page.venuePlaceholder")}
            value={details.venue}
            maxLength={MAX_VENUE_LENGTH}
            onChangeText={setVenue}
          />
          <TextField
            testID="event-about-input"
            labelTx="events:page.about"
            placeholder={translate("events:page.aboutPlaceholder")}
            value={details.about}
            maxLength={MAX_EVENT_ABOUT_LENGTH}
            multiline
            onChangeText={setAbout}
          />
        </>
      ) : null}
    </EventFrame>
  )
}

const $cover: ImageStyle = { width: "100%", aspectRatio: 40 / 21, borderRadius: 12 }
