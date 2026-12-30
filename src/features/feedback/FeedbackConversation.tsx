import { useEffect, useRef, useState } from "react"
import { Platform } from "react-native"
import { router } from "expo-router"
import * as Updates from "expo-updates"
import { useMutation, useQuery } from "convex/react"

import { buildRuntimeIdentity } from "@/devtools/runtimeIdentity"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useLastingOffline } from "@/features/connected/useLastingOffline"
import {
  appVersion,
  captureBugReport,
  MAX_SCREENSHOTS,
  pickScreenshots,
  type BugScreenshot,
} from "@/features/feedback/bugReport"
import { feedbackErrorMessage } from "@/features/feedback/errors"
import { useFeedbackKey } from "@/features/feedback/feedbackKey"
import { leaveFeedback } from "@/features/feedback/navigation"
import { offerFeedbackReplies } from "@/features/notifications/prefs"
import { translate } from "@/i18n/translate"
import { FeedbackConversationScreen, type SuggestKind } from "@/screens/FeedbackConversationScreen"

import { api } from "../../../convex/_generated/api"

export function FeedbackConversation({
  requestId: openedId,
  initialKind = "feature",
  initialMessage = "",
}: {
  requestId?: string
  initialKind?: SuggestKind
  initialMessage?: string
}) {
  const auth = useAuthAccess()
  const key = useFeedbackKey()
  const online = useConvexOnline()
  const showOffline = useLastingOffline(online)
  const [requestId, setRequestId] = useState(openedId)
  const thread = useQuery(api.feedback.thread, key && requestId ? { key, requestId } : "skip")
  const submit = useMutation(api.feedback.submit)
  const reply = useMutation(api.feedback.reply)
  const markRead = useMutation(api.feedback.markRead)
  const setAccount = useMutation(api.feedback.setAccount)
  const [kind, setKind] = useState(initialKind)
  const [draft, setDraft] = useState(initialMessage)
  const [includeAccount, setIncludeAccount] = useState(false)
  const [screenshots, setScreenshots] = useState<BugScreenshot[]>([])
  const [sentScreenshotUris, setSentScreenshotUris] = useState<string[]>([])
  // why: the picker reads image bytes after it closes, and a send in that gap would leave them out.
  const [picking, setPicking] = useState(false)
  const [outgoing, setOutgoing] = useState<string>()
  const [sending, setSending] = useState(false)
  const [sentry, setSentry] = useState<{ draft: string; eventId?: string }>()
  const [error, setError] = useState<string>()
  // why: if the player left while a send was out, its result has no screen to land on.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // why: a new thread's query loads only after submit resolves, so the sent message stays until it does.
  if (outgoing !== undefined && !sending && thread !== undefined) setOutgoing(undefined)

  const request = thread?.request
  const unread = request?.unread === true
  useEffect(() => {
    if (key && request && unread)
      void markRead({ key, requestId: request._id }).catch(() => undefined)
  }, [key, request, unread, markRead])

  async function startThread(body: string, attached: BugScreenshot[]) {
    if (!key) return
    const sentryDraft = [body, ...attached.map((shot) => shot.uri)].join("\n")
    let sentryEventId = sentry?.draft === sentryDraft ? sentry.eventId : undefined
    if ((kind === "bug" || attached.length > 0) && sentry?.draft !== sentryDraft) {
      sentryEventId = captureBugReport({ kind, body, screenshots: attached })
      setSentry({ draft: sentryDraft, eventId: sentryEventId })
    }
    const { updateId, gitSha } = buildRuntimeIdentity()
    const created = await submit({
      key,
      kind,
      body,
      includeAccount: auth.isSignedIn && includeAccount,
      appVersion: appVersion(),
      platform: Platform.OS,
      ...(Updates.runtimeVersion ? { runtimeVersion: Updates.runtimeVersion } : {}),
      ...(updateId ? { updateId } : {}),
      ...(gitSha ? { commit: gitSha } : {}),
      ...(sentryEventId ? { sentryEventId } : {}),
    })
    if (!mounted.current) return
    setRequestId(created)
    offerFeedbackReplies()
  }

  async function send() {
    const body = draft.trim()
    if (!body || !key || !online || sending || picking || (requestId !== undefined && !request))
      return
    const attached = screenshots
    setError(undefined)
    setSending(true)
    setOutgoing(body)
    setDraft("")
    if (!request) {
      setScreenshots([])
      setSentScreenshotUris(attached.map((shot) => shot.uri))
    }
    try {
      if (request) await reply({ key, requestId: request._id, body })
      else await startThread(body, attached)
    } catch (cause) {
      if (!mounted.current) return
      setError(
        feedbackErrorMessage(
          cause,
          translate(request ? "feedback:thread.sendFailed" : "feedback:suggest.sendFailed"),
        ),
      )
      setOutgoing(undefined)
      setDraft((typed) => (typed.trim() ? `${body}\n\n${typed}` : body))
      if (!request) {
        setScreenshots(attached)
        setSentScreenshotUris([])
      }
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  return (
    <FeedbackConversationScreen
      started={requestId !== undefined}
      thread={requestId === undefined ? undefined : thread}
      kind={kind}
      draft={draft}
      outgoing={outgoing}
      screenshotUris={screenshots.map((shot) => shot.uri)}
      canAttach={screenshots.length < MAX_SCREENSHOTS}
      picking={picking}
      sentScreenshotUris={sentScreenshotUris}
      signedIn={auth.isSignedIn}
      includeAccount={includeAccount}
      online={online}
      showOffline={showOffline}
      error={error}
      onKind={setKind}
      onDraft={setDraft}
      onSend={() => void send()}
      onPickScreenshot={() => {
        setPicking(true)
        void pickScreenshots(screenshots)
          .then(setScreenshots, () => setError(translate("feedback:suggest.screenshotFailed")))
          .finally(() => setPicking(false))
      }}
      onRemoveScreenshot={(index) =>
        setScreenshots((shots) => shots.filter((_, at) => at !== index))
      }
      onIncludeAccount={setIncludeAccount}
      onLinkAccount={() => {
        if (key && request)
          void setAccount({ key, requestId: request._id, included: true }).catch(() => undefined)
      }}
      onSignIn={auth.openAuth}
      onOpenPrivacy={() => router.push("/privacy")}
      onBack={leaveFeedback}
    />
  )
}
