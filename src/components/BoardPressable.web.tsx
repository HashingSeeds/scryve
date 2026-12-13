import type { ComponentProps } from "react"
import { Pressable } from "react-native"

/** why: RNGH's web button has no keyboard press, so the web board keeps React Native Web's Pressable and its Enter/Space handling. */
export function BoardPressable(
  props: ComponentProps<typeof Pressable> & {
    /** why: React Native's types omit it, but React Native Web forwards it; without it keyboard players can't reach long-press actions. */
    "onKeyDown"?: (event: { key: string; repeat?: boolean }) => void
    "tabIndex"?: 0 | -1
    "aria-hidden"?: boolean
  },
) {
  return <Pressable {...props} />
}
