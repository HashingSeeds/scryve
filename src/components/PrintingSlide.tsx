import { type ReactNode, useMemo, useState } from "react"
import type { ImageStyle, StyleProp, ViewStyle } from "react-native"
import { View } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import Animated, {
  runOnJS,
  runOnUI,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { useAppTheme } from "@/theme/context"
import { towardEnd } from "@/theme/direction"

const SLIDE_DURATION_MS = 220
const FLICK_VELOCITY = 400
const TURN_FRACTION = 0.25
const LONE_CARD_RESISTANCE = 0.2
const FADE_SWIPE_DISTANCE = 24

function land(target: SharedValue<number>, offset: SharedValue<number>, step: number) {
  "worklet"
  const page = target.get() + step
  target.set(page)
  // why: only the cards one page either side are drawn, so fast steps skip ahead instead of sliding over a gap.
  offset.set(Math.min(page + 1, Math.max(page - 1, offset.get())))
  offset.set(withTiming(page, { duration: SLIDE_DURATION_MS }))
}

/**
 * why: pages count up and down without ever wrapping or resetting, so a card keeps its page while
 * it slides to the middle, and there is no jump back to hide once it lands.
 */
export function usePrintingSlide(
  slides: boolean,
  hasOthers: boolean,
  onStep: (step: number, slides: boolean) => void,
) {
  const target = useSharedValue(0)
  const offset = useSharedValue(0)
  const grabbedAt = useSharedValue(0)
  const pageWidth = useSharedValue(0)

  const pan = useMemo(() => {
    const pagesDragged = (translationX: number) => {
      "worklet"
      return pageWidth.get() ? (-towardEnd * translationX) / pageWidth.get() : 0
    }
    return Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-20, 20])
      .withTestId("card-focus-printing-pan")
      .onStart(() => {
        grabbedAt.set(offset.get() - target.get())
      })
      .onUpdate((event) => {
        if (!slides) return
        // why: a lone card gives a little and springs back, so a swipe reads as "no other printings" instead of ignored.
        const follow = hasOthers ? 1 : LONE_CARD_RESISTANCE
        const dragged = grabbedAt.get() + pagesDragged(event.translationX) * follow
        offset.set(target.get() + Math.min(1, Math.max(-1, dragged)))
      })
      .onEnd((event, success) => {
        if (!success) return
        const swiped = -towardEnd * Math.sign(event.translationX)
        if (!slides) {
          if (hasOthers && Math.abs(event.translationX) > FADE_SWIPE_DISTANCE)
            runOnJS(onStep)(swiped, false)
          return
        }
        const velocity = -towardEnd * event.velocityX
        const turns =
          hasOthers &&
          (Math.abs(velocity) > FLICK_VELOCITY
            ? Math.sign(velocity) === swiped
            : Math.abs(pagesDragged(event.translationX)) > TURN_FRACTION)
        land(target, offset, turns ? swiped : 0)
        if (turns) runOnJS(onStep)(swiped, true)
      })
      .onFinalize((_, success) => {
        if (!success && slides) land(target, offset, 0)
      })
  }, [slides, hasOthers, onStep, target, offset, grabbedAt, pageWidth])

  const slideBy = (step: number) => {
    onStep(step, slides)
    if (slides) runOnUI(land)(target, offset, step)
  }

  return { slides, hasOthers, pan, offset, pageWidth, slideBy }
}

type Props = {
  slide: ReturnType<typeof usePrintingSlide>
  page: number
  artStyle: StyleProp<ImageStyle>
  renderCardAtStep: (step: -1 | 0 | 1) => ReactNode
}

export function PrintingSlide({ slide, page, artStyle, renderCardAtStep }: Props) {
  const { theme } = useAppTheme()
  const { slides, hasOthers, pan, offset, pageWidth } = slide
  const [measured, setMeasured] = useState(false)
  const gap = theme.spacing.md
  const $slide = useAnimatedStyle(() => ({
    transform: [{ translateX: -towardEnd * offset.get() * pageWidth.get() }],
  }))
  const steps = slides && hasOthers && measured ? ([-1, 0, 1] as const) : ([0] as const)

  return (
    <GestureDetector gesture={pan} touchAction="pan-y">
      <View collapsable={false} style={$window}>
        <View style={artStyle} />
        <Animated.View
          testID="card-focus-printing-strip"
          style={[$strip, { end: -gap }, $slide]}
          onLayout={(event) => {
            pageWidth.set(event.nativeEvent.layout.width)
            setMeasured(true)
          }}
        >
          {steps.map((step) => (
            <View
              key={page + step}
              aria-hidden={step !== 0}
              accessibilityElementsHidden={step !== 0}
              importantForAccessibility={step === 0 ? "auto" : "no-hide-descendants"}
              style={[$page, { start: `${(page + step) * 100}%`, paddingEnd: gap }]}
            >
              {renderCardAtStep(step)}
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}

const $window: ViewStyle = { overflow: "hidden" }
const $strip: ViewStyle = { position: "absolute", top: 0, bottom: 0, start: 0 }
const $page: ViewStyle = { position: "absolute", top: 0, width: "100%" }
