import type { ReactNode } from "react"
import type { StyleProp, ViewStyle } from "react-native"

import { isRTL } from "@/i18n"
import { startFromLeft } from "@/theme/direction"

import type { DeckAction } from "./DeckActionsSheet"

export type ActionMenuAlign = "start" | "center" | "end"

export interface ActionMenuProps {
  actions: readonly DeckAction[]
  header?: string
  headerTestID?: string
  children: ReactNode
  accessibilityLabel: string
  accessibilityHint?: string
  disabled?: boolean
  testID?: string
  menuTestID?: string
  align?: ActionMenuAlign
  style?: StyleProp<ViewStyle>
}

export interface ActionSection {
  title?: string
  actions: readonly DeckAction[]
}

export function groupMenuActions(actions: readonly DeckAction[]): readonly ActionSection[] {
  const sections: { title?: string; actions: DeckAction[] }[] = []
  for (const action of actions) {
    const previous = sections[sections.length - 1]
    if (previous && previous.title === action.section) {
      previous.actions.push(action)
    } else {
      sections.push({ title: action.section, actions: [action] })
    }
  }
  return sections
}

export type MenuAnchor = { x: number; y: number; width: number; height: number }

const SCREEN_MARGIN = 12
const TRIGGER_GAP = 6
const MIN_MENU_WIDTH = 220
const MAX_MENU_WIDTH = 300
const MIN_MENU_HEIGHT = 180
const MAX_MENU_HEIGHT = 380

export function anchoredMenuPlacement(
  anchor: MenuAnchor,
  window: { width: number; height: number },
  align: ActionMenuAlign = "end",
  rtl = isRTL,
): { dropsDown: boolean; style: ViewStyle } {
  const availableWidth = Math.max(0, window.width - 2 * SCREEN_MARGIN)
  const width = Math.min(Math.max(anchor.width, MIN_MENU_WIDTH), MAX_MENU_WIDTH, availableWidth)
  let idealLeft: number
  if (align === "center") {
    idealLeft = anchor.x + (anchor.width - width) / 2
  } else if (align === "start") {
    idealLeft = rtl ? anchor.x + anchor.width - width : anchor.x
  } else {
    idealLeft = rtl ? anchor.x : anchor.x + anchor.width - width
  }
  const maxLeft = Math.max(SCREEN_MARGIN, window.width - width - SCREEN_MARGIN)
  const left = Math.min(Math.max(SCREEN_MARGIN, idealLeft), maxLeft)

  const spaceBelow = window.height - (anchor.y + anchor.height + TRIGGER_GAP) - SCREEN_MARGIN
  const spaceAbove = anchor.y - TRIGGER_GAP - SCREEN_MARGIN
  const dropsDown = spaceBelow >= MIN_MENU_HEIGHT || spaceBelow >= spaceAbove
  const start =
    rtl === isRTL ? startFromLeft(left, width, window.width) : window.width - left - width
  return {
    dropsDown,
    style: {
      position: "absolute",
      start,
      width,
      maxHeight: Math.min(MAX_MENU_HEIGHT, Math.max(0, dropsDown ? spaceBelow : spaceAbove)),
      ...(dropsDown
        ? { top: anchor.y + anchor.height + TRIGGER_GAP }
        : { bottom: window.height - anchor.y + TRIGGER_GAP }),
    },
  }
}
