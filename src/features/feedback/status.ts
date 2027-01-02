import type { FunctionReturnType } from "convex/server"

import { translate } from "@/i18n/translate"

import type { api } from "../../../convex/_generated/api"

export type FeedbackOwnItem = FunctionReturnType<typeof api.feedback.mine>[number]
export type FeedbackThread = NonNullable<FunctionReturnType<typeof api.feedback.thread>>

export function feedbackStatusLabel({ kind, status }: Pick<FeedbackOwnItem, "kind" | "status">) {
  return translate(
    status === "fixed" && kind !== "bug" ? "feedback:status.done" : `feedback:status.${status}`,
  )
}
