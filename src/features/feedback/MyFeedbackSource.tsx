import { useEffect } from "react"
import { useQuery } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"

import { useFeedbackKey } from "./feedbackKey"
import type { FeedbackOwnItem } from "./status"
import { api } from "../../../convex/_generated/api"

export function useMyFeedback() {
  // why: opening Support shouldn't make a feedback key for someone who never sent any.
  const key = useFeedbackKey({ create: false })
  return useQuery(api.feedback.mine, key ? { key } : {})
}

export function MyFeedbackSource(props: { onChange: (items: FeedbackOwnItem[]) => void }) {
  const { configured } = useAuthAccess()
  return configured ? <LiveMyFeedback {...props} /> : null
}

function LiveMyFeedback({ onChange }: { onChange: (items: FeedbackOwnItem[]) => void }) {
  const items = useMyFeedback()
  useEffect(() => {
    if (items) onChange(items)
  }, [items, onChange])
  return null
}
