import type { ComponentProps } from "react"
import { Pressable } from "react-native-gesture-handler"

const NO_GESTURES: never[] = []

/** why: players share one screen, so a press target here runs on its own native recognizer instead of React Native's single JS responder, and two seats can tap at the same moment. */
export function BoardPressable(
  props: ComponentProps<typeof Pressable> & {
    /** why: only the web board reads it (see BoardPressable.web.tsx); typed here so shared seats can pass it. */
    "onKeyDown"?: (event: { key: string; repeat?: boolean }) => void
    "tabIndex"?: 0 | -1
    "aria-hidden"?: boolean
  },
) {
  return (
    <Pressable
      {...props}
      // why: React Native's Pressable writes `disabled` over accessibilityState and RNGH's doesn't, so screen readers would announce a dead button as live.
      accessibilityState={
        props.disabled != null
          ? { ...props.accessibilityState, disabled: props.disabled }
          : props.accessibilityState
      }
      // why: RNGH's native button ignores aria-hidden, so TalkBack would still stop on a hidden one.
      importantForAccessibility={
        props["aria-hidden"] ? "no-hide-descendants" : props.importantForAccessibility
      }
      // why: any relation prop moves RNGH onto its gesture-composed engine. The default engine's iOS button resets recognizers on every touch in the event when one goes down, cancelling the other player's press.
      simultaneousWith={NO_GESTURES}
      // @ts-expect-error why: RNGH's Pressable types omit `exclusive`, but it forwards it to the native button, which otherwise holds every other button off while one is pressed.
      exclusive={false}
    />
  )
}
