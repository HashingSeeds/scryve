import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useLastingOffline } from "@/features/connected/useLastingOffline"
import { feedbackErrorMessage } from "@/features/feedback/errors"
import { useFeedbackKey } from "@/features/feedback/feedbackKey"
import { leaveFeedback } from "@/features/feedback/navigation"
import { useAppUpdate } from "@/features/updates/appUpdate"
import { updateFromStore, useStoreUpdate } from "@/features/updates/storeUpdate"
import { translate } from "@/i18n/translate"
import { FeedbackConversationScreen } from "@/screens/FeedbackConversationScreen"

import { api } from "../../../convex/_generated/api"

export function FeedbackConversation({ requestId }: { requestId: string }) {
  const auth = useAuthAccess()
  const key = useFeedbackKey()
  const online = useConvexOnline()
  const showOffline = useLastingOffline(online)
  const thread = useQuery(api.feedback.thread, key ? { key, requestId } : "skip")
  const reply = useMutation(api.feedback.reply)
  const markRead = useMutation(api.feedback.markRead)
  const setAccount = useMutation(api.feedback.setAccount)
  const [draft, setDraft] = useState("")
  const [outgoing, setOutgoing] = useState<string>()
  const [error, setError] = useState<string>()
  // why: if the player left while a send was out, its result has no screen to land on.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const request = thread?.request
  const unread = request?.unread === true
  useEffect(() => {
    if (key && request && unread)
      void markRead({ key, requestId: request._id }).catch(() => undefined)
  }, [key, request, unread, markRead])

  async function send() {
    const body = draft.trim()
    if (!body || !key || !online || !request || outgoing !== undefined) return
    setError(undefined)
    setOutgoing(body)
    setDraft("")
    try {
      await reply({ key, requestId: request._id, body })
    } catch (cause) {
      if (!mounted.current) return
      setError(feedbackErrorMessage(cause, translate("feedback:thread.sendFailed")))
      setDraft((typed) => (typed.trim() ? `${body}\n\n${typed}` : body))
    } finally {
      if (mounted.current) setOutgoing(undefined)
    }
  }

  return (
    <FeedbackConversationScreen
      thread={thread}
      draft={draft}
      outgoing={outgoing}
      online={online}
      showOffline={showOffline}
      error={error}
      update={useUpdateAction()}
      onDraft={setDraft}
      onSend={() => void send()}
      onLinkAccount={() => {
        if (key && request)
          void setAccount({ key, requestId: request._id, included: true }).catch(() => undefined)
      }}
      onSignIn={auth.openAuth}
      onBack={leaveFeedback}
    />
  )
}

function useUpdateAction() {
  const update = useAppUpdate()
  const storeUpdate = useStoreUpdate()
  if (update.status === "ready")
    return { label: translate("account:updates.restart"), onPress: update.restart }
  return storeUpdate
    ? { label: translate("common:appMenu.updateApp"), onPress: () => void updateFromStore() }
    : undefined
}
