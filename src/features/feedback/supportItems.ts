import { translate } from "@/i18n/translate"
import type { SuggestKind } from "@/screens/FeedbackConversationScreen"
import { openUrl } from "@/utils/openUrl"

const SUPPORT_EMAIL = "mailto:support@sowinghope.how?subject=Scryve%20Support"
const FAQS = ["restorePro", "manageSubscription", "gameTrouble", "accountPrivacy"] as const

const WORD_BREAK = /[^\p{L}\p{M}\p{N}]+/u
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

export type SupportTarget =
  { to: "suggest"; kind: SuggestKind; message?: string } | { to: "yourFeedback" } | { to: "email" }

export function matchesWords(text: string, search: string) {
  const lower = text.toLocaleLowerCase()
  const words = lower.split(WORD_BREAK)
  return search
    .toLocaleLowerCase()
    .split(WORD_BREAK)
    .filter(Boolean)
    .every((part) =>
      UNSPACED.test(part) ? lower.includes(part) : words.some((word) => word.startsWith(part)),
    )
}

export const supportFaqs = (query: string) =>
  FAQS.map((id) => ({
    id,
    question: translate(`account:support.faq.${id}.question`),
    answer: translate(`account:support.faq.${id}.answer`),
  })).filter(({ question, answer }) => matchesWords(`${question} ${answer}`, query))

/** why: a static expo-router import here would break every Jest suite that renders the board menu, as with openCards. */
export function openSupport(target: SupportTarget) {
  const { router } = require("expo-router") as typeof import("expo-router")
  switch (target.to) {
    case "email":
      return void openUrl(SUPPORT_EMAIL)
    case "yourFeedback":
      return router.push("/feedback/mine")
    case "suggest": {
      const { kind, message } = target
      return router.push({
        pathname: "/feedback/new",
        params: { kind, ...(message ? { message } : {}) },
      })
    }
  }
}
