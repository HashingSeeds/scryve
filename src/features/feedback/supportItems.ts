import { Platform } from "react-native"

import { translate } from "@/i18n/translate"
import { openUrl } from "@/utils/openUrl"

const SUPPORT_EMAIL = "mailto:support@sowinghope.how?subject=Scryve%20Support"

const ALL_FIXES = ["restore", "manage", "deleteAccount", "signIn"] as const
export type SupportFix = (typeof ALL_FIXES)[number]
// why: a web purchase has no store receipt, so there is nothing to restore there.
export const SUPPORT_FIXES = ALL_FIXES.filter((fix) => fix !== "restore" || Platform.OS !== "web")

const WORD_BREAK = /[^\p{L}\p{M}\p{N}]+/u
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const MIN_PREFIX = 4

export type SupportTarget =
  | { to: "support"; message?: string }
  | { to: "fix"; fix: SupportFix }
  | { to: "thread"; id: string }

function namesAny(message: string, keywords: string) {
  const typed = message.toLocaleLowerCase()
  const words = typed.split(WORD_BREAK).filter(Boolean)
  const pairs = words.slice(1).map((word, index) => words[index] + word)
  const names = (keyword: string) =>
    UNSPACED.test(keyword)
      ? typed.includes(keyword)
      : pairs.includes(keyword) ||
        words.some(
          (word) => word === keyword || (word.length >= MIN_PREFIX && keyword.startsWith(word)),
        )
  return keywords.toLocaleLowerCase().split(" ").some(names)
}

const asksFor = (message: string) => (fix: SupportFix) =>
  namesAny(message, translate(`feedback:fixes.${fix}.words`))

export const matchingFixes = (message: string) => SUPPORT_FIXES.filter(asksFor(message))

export const isAboutAccount = (message: string) =>
  ALL_FIXES.some(asksFor(message)) || namesAny(message, translate("feedback:compose.accountWords"))

export function openSupport(target: SupportTarget) {
  const { router } = require("expo-router") as typeof import("expo-router")
  switch (target.to) {
    case "support":
      return router.push({
        pathname: "/support",
        params: target.message ? { message: target.message } : {},
      })
    case "thread":
      return router.push(`/feedback/${target.id}`)
    case "fix":
      switch (target.fix) {
        case "deleteAccount":
          return router.push("/delete-account")
        case "signIn":
          return void openUrl(SUPPORT_EMAIL)
        default:
          return router.push({ pathname: "/support", params: { fix: target.fix } })
      }
  }
}
