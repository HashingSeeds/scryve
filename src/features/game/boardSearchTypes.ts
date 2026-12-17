import type { IconTypes } from "@/components/Icon"
import type { ExcerptSegment } from "@/features/rules/comprehensiveRules"
import type { SettingsItemId } from "@/features/settings/settingsItems"

import type { LocalCard } from "../../../convex/lib/localCards"

export type BoardSearchTab = "all" | "cards" | "rules" | "settings"
export type BoardScreen =
  "history" | "account" | "settings" | "events" | "support" | "decks" | "join" | "host"

export type BoardSearchTarget =
  | { kind: "card"; card: LocalCard }
  | { kind: "ruling"; card: LocalCard; rulingKey: string }
  | { kind: "rule"; ruleId?: string }
  | { kind: "deck" }
  | { kind: "screen"; screen: BoardScreen }
  | { kind: "setting"; item: SettingsItemId }
  | { kind: "scan" }
  | { kind: "collection" }

export type BoardSearchTag = "card" | "rule" | "ruling" | "deck" | "setting" | "goTo"

export interface BoardSearchRow {
  key: string
  title: string
  /** why: a typed result names its kind; a shortcut shows an icon instead. */
  tag?: BoardSearchTag
  icon?: IconTypes
  detailLines?: number
  detail?: string
  detailSegments?: readonly ExcerptSegment[]
  /** why: a setting's current value or a rule's number, shown trailing and muted. */
  value?: string
  /** why: a "nothing found" row only explains, so it can have nowhere to go. */
  target?: BoardSearchTarget
}

export type BoardSearchHit = Omit<BoardSearchRow, "tag"> & {
  tag?: "rule" | "ruling"
  exact?: boolean
}
