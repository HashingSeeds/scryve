import { useEffect } from "react"
import { useQuery } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"

import { useFeedbackKey } from "./feedbackKey"
import { api } from "../../../convex/_generated/api"

export interface FeedbackSummary {
  unread: number
  hasFeedback: boolean
}

export function useFeedbackSummary(): FeedbackSummary {
  // why: opening Support shouldn't make a feedback key for someone who never sent any.
  const key = useFeedbackKey({ create: false })
  const mine = useQuery(api.feedback.mine, key ? { key } : {})
  return {
    unread: mine?.filter((item) => item.unread).length ?? 0,
    hasFeedback: Boolean(mine?.length),
  }
}

/** why: a component, so the board search subscribes to feedback only while its Support tab is open. */
export function FeedbackSummarySource(props: { onChange: (summary: FeedbackSummary) => void }) {
  const { configured } = useAuthAccess()
  return configured ? <LiveFeedbackSummary {...props} /> : null
}

function LiveFeedbackSummary({ onChange }: { onChange: (summary: FeedbackSummary) => void }) {
  const { unread, hasFeedback } = useFeedbackSummary()
  useEffect(() => onChange({ unread, hasFeedback }), [hasFeedback, onChange, unread])
  return null
}
