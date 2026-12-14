import { Platform } from "react-native"
import type { Href } from "expo-router"

import { translate } from "@/i18n/translate"

import {
  addQuickActionListener,
  consumeInitialQuickAction,
  quickActionsAvailable,
  setQuickActions,
  type QuickActionItem,
} from "../../../modules/quick-actions"

export type QuickActionId = "new-game" | "host-game" | "scan-to-join" | "search-cards"

interface QuickActionSpec {
  readonly id: QuickActionId
  readonly titleKey:
    | "common:quickActions.newGame"
    | "common:quickActions.hostGame"
    | "common:quickActions.scanToJoin"
    | "common:quickActions.searchCards"
  readonly iosIcon: string
  readonly androidIcon: string
}

const QUICK_ACTION_SPECS: readonly QuickActionSpec[] = [
  {
    id: "new-game",
    titleKey: "common:quickActions.newGame",
    iosIcon: "plus.circle",
    androidIcon: "ic_quick_action_new_game",
  },
  {
    id: "host-game",
    titleKey: "common:quickActions.hostGame",
    iosIcon: "person.2",
    androidIcon: "ic_quick_action_host_game",
  },
  {
    id: "scan-to-join",
    titleKey: "common:quickActions.scanToJoin",
    iosIcon: "qrcode.viewfinder",
    androidIcon: "ic_quick_action_scan",
  },
  {
    id: "search-cards",
    titleKey: "common:quickActions.searchCards",
    iosIcon: "magnifyingglass",
    androidIcon: "ic_quick_action_search_cards",
  },
]

let cardsFocusSeq = 0

export const quickActionsSupported = quickActionsAvailable

export function buildQuickActions(): QuickActionItem[] {
  return QUICK_ACTION_SPECS.map((spec) => ({
    id: spec.id,
    title: translate(spec.titleKey),
    icon: Platform.OS === "ios" ? spec.iosIcon : spec.androidIcon,
  }))
}

export function quickActionHref(id: string | null | undefined): Href | null {
  switch (id) {
    case "new-game":
      return "/game/new?mode=local"
    case "host-game":
      return "/game/new?mode=connected"
    case "scan-to-join":
      return "/connected/scan"
    case "search-cards":
      return { pathname: "/cards", params: { focus: String(++cardsFocusSeq) } }
    default:
      return null
  }
}

export async function registerQuickActions(): Promise<void> {
  try {
    await setQuickActions(buildQuickActions())
  } catch {
    // why: Android shortcut registration can fail if the OS rejects updates while no activity is foregrounded.
  }
}

export function onQuickActionOpened(open: (href: Href) => void): () => void {
  const handle = (id: string | null | undefined) => {
    const href = quickActionHref(id)
    if (href) open(href)
  }
  const unsubscribe = addQuickActionListener(handle)
  const initial = consumeInitialQuickAction()
  if (initial) handle(initial)
  return unsubscribe
}
