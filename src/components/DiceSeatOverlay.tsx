import { type ReactNode, useCallback, useEffect, useState } from "react"
import type { LayoutChangeEvent, TextStyle, ViewStyle } from "react-native"
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  FadeOut,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated"

import {
  DIE_SIDES,
  rollLabel,
  rollValueLabel,
  toolLabel,
  type BagDie,
  type DiceSeatChip,
  type DiceSeatView,
  type DiceTool,
  type MulliganAction,
} from "@/features/game/dice"
import type { TxKeyPath } from "@/i18n"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { relativeLuminance } from "@/utils/colorContrast"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { DieFace, DieShell } from "./DiceGlyph"
import { overlayTint } from "./LifeControls"
import type { LifeCardContentRotation } from "./playerCardTypes"
import { MarkArt } from "./PlayerMark"
import { Text } from "./Text"
import { shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

export interface LifeCardDice {
  view?: DiceSeatView
  chips?: readonly DiceSeatChip[]
  onPress: () => void
  bag?: SeatDiceBag
  onChoose?: (order: "first" | "second") => void
  onPressChip?: (chip: DiceSeatChip) => void
  onClearRoll?: () => void
  onSkip?: () => void
  onMulligan?: (action: MulliganAction) => void
}

export interface SeatDiceBag {
  tools: readonly DiceTool[]
  rollFor: (tool: DiceTool, options?: { immediate?: boolean }) => void
  openPlane?: () => void
}

export function diceCoversSeat(dice: LifeCardDice | undefined): boolean {
  return dice?.view !== undefined
}

export interface DiceSeatOverlayProps {
  seatNumber: number
  playerName: string
  shape?: PlayerMarkShape
  color: string
  foreground: string
  contentRotation: LifeCardContentRotation
  compact?: boolean
  dice: LifeCardDice
}

const TURN_ORDERS = ["first", "second"] as const

const BLOOM_SPRING = { damping: 14, stiffness: 180, mass: 0.8 } as const
const WINNER_POP_SPRING = { damping: 11, stiffness: 220, mass: 0.65 } as const
const BLOOM_START_SCALE = 0.45
const BLOOM_START_TURN_DEG = -28
const BLOOM_EXIT_MS = 160
// why: Reanimated reads the system setting only at startup, so animations we already gate on the live preference must not consult it again.
const GATED_MOTION = ReduceMotion.Never
// why: the result flies into its chip, so the card only fades. On web the exit copy lands wrong on a turned seat, so web skips it.
const BLOOM_EXITING =
  Platform.OS === "web" ? undefined : FadeOut.duration(BLOOM_EXIT_MS).reduceMotion(GATED_MOTION)
const TUMBLE_TICKS = 9
const tumbleStepMs = (step: number) => 30 + step * step * 1.2
const COIN_FLIP_MS = 640
const COIN_HALF_TURNS = 6
const COIN_TOSS_LIFT = 22
const OFFER_FLOAT_MS = 1800
const BURST_MS = 540

export function DiceSeatOverlay(props: DiceSeatOverlayProps) {
  const { themed } = useAppTheme()
  const reducedMotion = useReducedMotion()
  const { view } = props.dice
  const covers = !!view && view.kind !== "waiting"
  const scrim = view?.kind === "waiting" || (view?.kind === "first" && view.status === "lost")
  const animate = reducedMotion === false && !!view && !scrim
  const [overlaySize, setOverlaySize] = useState<{ width: number; height: number }>()
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width)
    const height = Math.round(event.nativeEvent.layout.height)
    if (width <= 0 || height <= 0) return
    setOverlaySize((current) =>
      current && current.width === width && current.height === height ? current : { width, height },
    )
  }, [])
  return (
    <Animated.View
      testID={`dice-seat-overlay-${props.seatNumber}`}
      exiting={animate ? BLOOM_EXITING : undefined}
      onLayout={handleLayout}
      pointerEvents="box-none"
      style={[
        $layer,
        themed($overlayClip),
        props.compact && themed($compactOverlay),
        covers && !scrim && { backgroundColor: props.color },
      ]}
    >
      <Bloom key={viewKey(view)} {...props} overlaySize={overlaySize} />
    </Animated.View>
  )
}

interface OverlayBounds {
  availableWidth?: number
  availableHeight?: number
  textScale: number
  tight: boolean
  narrow: boolean
  compact: boolean
}

function overlayBoundsFor(
  size: { width: number; height: number } | undefined,
  contentRotation: LifeCardContentRotation,
  fontScale: number,
  compact?: boolean,
): OverlayBounds {
  const rotated = Math.abs(contentRotation) === 90
  const availableHeight = size ? (rotated ? size.width : size.height) : undefined
  const availableWidth = size ? (rotated ? size.height : size.width) : undefined
  const textScale = Math.min(1.2, Math.max(1, fontScale || 1))
  const tight = availableHeight !== undefined && availableHeight < 145 * textScale
  const narrow = availableWidth !== undefined && availableWidth < 210 * textScale
  return {
    availableWidth,
    availableHeight,
    textScale,
    tight,
    narrow,
    compact:
      Boolean(compact) ||
      tight ||
      narrow ||
      (availableHeight !== undefined && availableHeight < 180 * textScale),
  }
}

function Bloom({
  seatNumber,
  playerName,
  shape,
  color,
  foreground,
  contentRotation,
  compact,
  dice,
  overlaySize,
}: DiceSeatOverlayProps & { overlaySize?: { width: number; height: number } }) {
  const { themed } = useAppTheme()
  const { fontScale } = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const { view } = dice
  const covers = !!view && view.kind !== "waiting"
  const scrim = view?.kind === "waiting" || (view?.kind === "first" && view.status === "lost")
  const dim = view?.kind === "rolloff" && (view.status === "lost" || view.status === "out")
  const isOffer = view?.kind === "rollOffer" || view?.kind === "pickOffer"
  const bounds = overlayBoundsFor(overlaySize, contentRotation, fontScale, compact)
  const rotationStyle: ViewStyle | undefined = contentRotation
    ? { transform: [{ rotate: `${contentRotation}deg` }] }
    : undefined
  const maxWidthStyle: ViewStyle | undefined =
    bounds.availableWidth !== undefined
      ? { maxWidth: Math.max(80, bounds.availableWidth - 16) }
      : undefined
  const animate = reducedMotion === false && !!view && !scrim
  const holdsControls = view?.kind === "choice" || view?.kind === "mulligan"
  const interactive = view?.kind !== "waiting" && !holdsControls
  const tumble = useTumble(animate ? view : undefined, seatNumber)
  const seatShape = shape ?? shapeForSeat(seatNumber)
  // why: tinting a dark seat toward black (or a light seat toward white) strictly raises contrast behind overlaid text on every seat color.
  const watermarkInk = relativeLuminance(foreground) >= 0.5 ? "#000000" : "#FFFFFF"

  const arrive = useSharedValue(animate ? 0 : 1)
  useEffect(() => {
    arrive.value = animate ? withSpring(1, BLOOM_SPRING) : 1
  }, [animate, arrive])
  const arriveStyle = useAnimatedStyle(() => ({
    opacity: arrive.value,
    transform: [
      { scale: BLOOM_START_SCALE + (1 - BLOOM_START_SCALE) * arrive.value },
      { rotate: `${BLOOM_START_TURN_DEG * (1 - arrive.value)}deg` },
    ],
  }))

  const overlayStyle = [
    themed($overlay),
    compact && themed($compactOverlay),
    scrim && themed($scrim),
  ]

  const watermark =
    view && covers && !scrim ? (
      <BackdropWatermark
        view={view}
        shape={seatShape}
        ink={watermarkInk}
        compact={bounds.compact}
        tight={bounds.tight}
        contentRotation={contentRotation}
      />
    ) : null

  if (isOffer && view) {
    return (
      <View accessible={false} style={overlayStyle}>
        {watermark}
        <BoardPressable
          testID={`dice-seat-backdrop-${seatNumber}`}
          accessible={false}
          aria-hidden={true}
          tabIndex={-1}
          focusable={false}
          importantForAccessibility="no"
          onPress={dice.onPress}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="box-none" style={rotationStyle}>
          <Animated.View
            pointerEvents="box-none"
            style={[
              themed(bounds.tight ? $tightOfferStack : $offerStack),
              maxWidthStyle,
              animate && arriveStyle,
            ]}
          >
            <BoardPressable
              testID={`dice-seat-${seatNumber}`}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel(playerName, view)}
              onPress={dice.onPress}
              style={({ pressed }) => [
                themed(bounds.tight ? $tightOfferAction : $offerAction),
                pressed && $offerPressed,
              ]}
            >
              <OfferContent
                view={view}
                playerName={playerName}
                shape={seatShape}
                foreground={foreground}
                bounds={bounds}
                animate={animate}
              />
            </BoardPressable>
            {dice.onSkip ? (
              <SkipLink
                seatNumber={seatNumber}
                foreground={foreground}
                compact={bounds.compact}
                onPress={dice.onSkip}
              />
            ) : null}
          </Animated.View>
        </View>
      </View>
    )
  }

  const content =
    view && covers && !scrim ? (
      <View style={rotationStyle}>
        <Animated.View
          style={[
            themed(bounds.tight || bounds.narrow ? $tightContent : $content),
            maxWidthStyle,
            animate && arriveStyle,
          ]}
        >
          <Result
            view={view}
            seatNumber={seatNumber}
            playerName={playerName}
            foreground={foreground}
            watermarkInk={watermarkInk}
            bounds={bounds}
            animate={animate}
            tumble={tumble}
            color={color}
            onChoose={dice.onChoose}
            onSkip={dice.onSkip}
            onMulligan={dice.onMulligan}
          />
        </Animated.View>
      </View>
    ) : null

  return holdsControls ? (
    <View testID={`dice-seat-${seatNumber}`} accessible={false} style={overlayStyle}>
      {watermark}
      {content}
    </View>
  ) : (
    <BoardPressable
      testID={`dice-seat-${seatNumber}`}
      accessibilityRole={interactive ? "button" : undefined}
      accessibilityLabel={accessibilityLabel(playerName, view)}
      accessibilityHint={interactive && view ? hint(view) : undefined}
      disabled={!interactive}
      onPress={dice.onPress}
      style={overlayStyle}
    >
      {watermark}
      {dim ? (
        <View pointerEvents="none" style={[$lostWash, { backgroundColor: watermarkInk }]} />
      ) : null}
      {content}
    </BoardPressable>
  )
}

function BackdropWatermark({
  view,
  shape,
  ink,
  compact,
  tight,
  contentRotation,
}: {
  view: DiceSeatView
  shape: PlayerMarkShape
  ink: string
  compact?: boolean
  tight?: boolean
  contentRotation: LifeCardContentRotation
}) {
  const size = tight ? 96 : compact ? 156 : 220
  const tilt = contentRotation - 12
  let art: ReactNode = null
  if (view.kind === "rollOffer") art = <DieFace tool={view.tool} size={size} color={ink} />
  else if (view.kind === "pickOffer" || (view.kind === "first" && view.status === "won"))
    art = <MarkArt shape={shape} color={ink} size={size} />
  else if (view.kind === "choice")
    art =
      view.reason === "flip" ? (
        <DieFace tool="coin" size={size} color={ink} />
      ) : (
        <MarkArt shape={shape} color={ink} size={size} />
      )
  if (!art) return null
  return (
    <View
      testID="dice-seat-watermark"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[$watermark, { transform: [{ rotate: `${tilt}deg` }] }]}
    >
      {art}
    </View>
  )
}

function OfferContent({
  view,
  playerName,
  shape,
  foreground,
  bounds,
  animate,
}: {
  view: Extract<DiceSeatView, { kind: "rollOffer" | "pickOffer" }>
  playerName: string
  shape: PlayerMarkShape
  foreground: string
  bounds: OverlayBounds
  animate: boolean
}) {
  const { themed } = useAppTheme()
  const { compact, tight, availableHeight } = bounds
  if (view.kind === "rollOffer") {
    const promptText = translate(
      view.tool === "coin" ? "board:firstPlayer.flipPrompt" : "board:firstPlayer.rollPrompt",
    )
    if (tight) {
      return (
        <View style={themed($tightOfferRow)}>
          <DieFace tool={view.tool} size={20} color={foreground} />
          <Text
            text={promptText}
            weight="bold"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={1.2}
            style={[themed($compactOfferTitle), $shrink, { color: foreground }]}
          />
        </View>
      )
    }
    const dieSize = availableHeight !== undefined && availableHeight < 170 ? 52 : compact ? 64 : 84
    return (
      <>
        <FloatingDie tool={view.tool} size={dieSize} foreground={foreground} animate={animate} />
        <Text
          text={promptText}
          weight="bold"
          numberOfLines={1}
          adjustsFontSizeToFit={bounds.narrow}
          minimumFontScale={0.75}
          maxFontSizeMultiplier={1.2}
          style={[themed(compact ? $compactOfferTitle : $offerTitle), { color: foreground }]}
        />
      </>
    )
  }
  const hasName = Boolean(playerName.trim())
  if (tight) {
    const showSecondLine = hasName && (availableHeight === undefined || availableHeight >= 90)
    return (
      <>
        <View style={themed($tightOfferRow)}>
          <MarkArt shape={shape} color={foreground} size={18} />
          <Text
            text={hasName ? playerName : translate("board:firstPlayer.pickPrompt")}
            weight="bold"
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={[themed($tightPickTitle), { color: foreground }]}
          />
        </View>
        {showSecondLine ? (
          <View style={[$pickPromptRow, { borderBottomColor: overlayTint(foreground, 0.55) }]}>
            <Text
              text={translate("board:firstPlayer.pickPrompt")}
              weight="semiBold"
              size="xxs"
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={{ color: foreground }}
            />
          </View>
        ) : null}
      </>
    )
  }
  return (
    <>
      <MarkArt shape={shape} color={foreground} size={compact ? 38 : 54} />
      {hasName ? (
        <Text
          text={playerName}
          weight="bold"
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
          style={[themed(compact ? $compactPickName : $pickName), { color: foreground }]}
        />
      ) : null}
      <View style={[$pickPromptRow, { borderBottomColor: overlayTint(foreground, 0.55) }]}>
        <Text
          text={translate("board:firstPlayer.pickPrompt")}
          weight="semiBold"
          size={compact ? "xs" : "sm"}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
          style={{ color: foreground }}
        />
      </View>
    </>
  )
}

function FloatingDie({
  tool,
  size,
  foreground,
  animate,
}: {
  tool: DiceTool
  size: number
  foreground: string
  animate: boolean
}) {
  const sway = useSharedValue(0)
  useEffect(() => {
    if (!animate) {
      sway.value = 0
      return
    }
    sway.value = withRepeat(
      withTiming(1, {
        duration: OFFER_FLOAT_MS,
        easing: Easing.inOut(Easing.sin),
        reduceMotion: GATED_MOTION,
      }),
      -1,
      true,
    )
    return () => cancelAnimation(sway)
  }, [animate, sway])
  const dieStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -3.5 * sway.value }, { rotate: `${-4 + 8 * sway.value}deg` }],
  }))
  const shadowStyle = useAnimatedStyle(() => ({
    opacity: 0.24 - 0.08 * sway.value,
    transform: [{ scaleX: 1 - 0.14 * sway.value }],
  }))
  return (
    <View testID="dice-offer-floating-die" style={$floatingHero}>
      <Animated.View style={animate && dieStyle}>
        <DieFace tool={tool} size={size} color={foreground} />
      </Animated.View>
      <Animated.View
        style={[
          $groundShadow,
          { width: size * 0.58, backgroundColor: overlayTint(foreground, 1) },
          animate && shadowStyle,
        ]}
      />
    </View>
  )
}

function SkipLink({
  seatNumber,
  foreground,
  compact,
  onPress,
}: {
  seatNumber: number
  foreground: string
  compact?: boolean
  onPress: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <BoardPressable
      testID={`first-player-skip-${seatNumber}`}
      accessibilityRole="button"
      accessibilityLabel={translate("board:firstPlayer.skipLabel")}
      hitSlop={12}
      onPress={onPress}
      style={({ pressed }) => [themed(compact ? $compactSkip : $skip), pressed && $pressed]}
    >
      <Text
        tx="board:firstPlayer.skip"
        weight="medium"
        size={compact ? "xxs" : "xs"}
        maxFontSizeMultiplier={1.2}
        style={[{ color: foreground }, $skipText]}
      />
    </BoardPressable>
  )
}

type Tumble = { face?: number; step: number; flipping: boolean; flip: SharedValue<number> }

function useTumble(view: DiceSeatView | undefined, seatNumber: number): Tumble {
  const rolling = view ? rollingTool(view) : undefined
  const [state, setState] = useState<{ face?: number; step: number; flipping: boolean }>(() =>
    rolling && rolling !== "coin"
      ? { face: passingFace(0, rolling, seatNumber), step: 0, flipping: false }
      : { step: 0, flipping: rolling === "coin" },
  )
  const flip = useSharedValue(0)
  useEffect(() => {
    if (!rolling) {
      flip.value = 1
      setState((current) =>
        current.face === undefined && !current.flipping ? current : { step: 0, flipping: false },
      )
      return
    }
    if (rolling === "coin") {
      flip.value = withTiming(1, { duration: COIN_FLIP_MS, reduceMotion: GATED_MOTION })
      const landing = setTimeout(() => setState({ step: 0, flipping: false }), COIN_FLIP_MS)
      return () => clearTimeout(landing)
    }
    const timers: ReturnType<typeof setTimeout>[] = []
    let delay = 0
    for (let step = 1; step < TUMBLE_TICKS; step += 1) {
      delay += tumbleStepMs(step)
      timers.push(
        setTimeout(
          () => setState({ face: passingFace(step, rolling, seatNumber), step, flipping: false }),
          delay,
        ),
      )
    }
    timers.push(
      setTimeout(
        () => setState({ step: TUMBLE_TICKS, flipping: false }),
        delay + tumbleStepMs(TUMBLE_TICKS),
      ),
    )
    return () => timers.forEach(clearTimeout)
  }, [flip, rolling, seatNumber])
  return { ...state, flip }
}

function passingFace(step: number, die: BagDie, seatNumber: number) {
  let seed = 7 + (seatNumber - 1) * 31
  for (let i = 0; i <= step; i += 1) seed = (seed * 1103515245 + 12345) % 2147483648
  return (seed % DIE_SIDES[die]) + 1
}

function rollingTool(view: DiceSeatView): DiceTool | undefined {
  if (view.kind === "roll") return view.roll.tool
  if (view.kind === "rolloff") return view.die
  if (view.kind === "flip") return "coin"
  return undefined
}

function viewKey(view: DiceSeatView | undefined) {
  if (!view) return "none"
  if (view.kind === "roll") return `roll:${view.roll.tool}:${view.attempt}`
  if (view.kind === "rolloff") return `rolloff:${view.attempt}`
  return view.kind
}

function Result({
  view,
  seatNumber,
  playerName,
  foreground,
  watermarkInk,
  bounds,
  animate,
  tumble,
  color,
  onChoose,
  onSkip,
  onMulligan,
}: {
  view: DiceSeatView
  seatNumber: number
  playerName: string
  foreground: string
  watermarkInk: string
  bounds: OverlayBounds
  animate: boolean
  tumble: Tumble
  color: string
  onChoose?: (order: "first" | "second") => void
  onSkip?: () => void
  onMulligan?: (action: MulliganAction) => void
}) {
  const { themed } = useAppTheme()
  const { compact, tight, narrow, availableHeight, textScale } = bounds
  const text = { color: foreground }
  const tumbling = tumble.face !== undefined
  const stackChoices = narrow && !tight
  const omitChoiceEyebrow =
    tight || (availableHeight !== undefined && availableHeight < 210 * textScale)
  const omitChoiceHeadline =
    availableHeight !== undefined &&
    ((stackChoices && availableHeight < 185 * textScale) ||
      (tight && (narrow || availableHeight < 95 * textScale)))
  const eyebrow = (value: string) => (
    <Text
      text={value}
      weight="bold"
      size="xs"
      maxFontSizeMultiplier={1.2}
      style={[text, $eyebrow]}
    />
  )
  const headline = (value: string) => (
    <Text
      text={value}
      weight="bold"
      numberOfLines={tight ? 1 : narrow ? 2 : undefined}
      adjustsFontSizeToFit={tight}
      minimumFontScale={0.75}
      maxFontSizeMultiplier={1.2}
      style={[
        themed(tight || narrow ? $tightHeadline : compact ? $compactHeadline : $headline),
        text,
        $centered,
      ]}
    />
  )
  if (view.kind === "choice")
    return (
      <>
        {omitChoiceEyebrow ? null : eyebrow(translate(`board:dice.choiceReason.${view.reason}`))}
        {omitChoiceHeadline ? null : headline(translate("board:dice.goesFirstQuestion"))}
        <View
          testID="dice-choice-options"
          style={themed(stackChoices ? $stackedOptions : tight ? $tightOptions : $options)}
        >
          {TURN_ORDERS.map((order) => {
            const primary = order === "first"
            return (
              <BoardPressable
                key={order}
                testID={`dice-go-${order}`}
                accessibilityRole="button"
                accessibilityLabel={translate(`board:dice.goesOrder.${order}`, {
                  name: playerName,
                })}
                onPress={() => onChoose?.(order)}
                style={({ pressed }) => [
                  themed(
                    tight
                      ? narrow
                        ? $narrowTightOption
                        : $tightOption
                      : stackChoices
                        ? $stackedOption
                        : compact
                          ? $compactOption
                          : $option,
                  ),
                  primary
                    ? { backgroundColor: foreground, borderColor: foreground }
                    : { backgroundColor: color, borderColor: foreground },
                  pressed && $pressed,
                ]}
              >
                <Text
                  tx={
                    tight && narrow
                      ? `board:dice.goOrderShort.${order}`
                      : `board:dice.goOrder.${order}`
                  }
                  weight="bold"
                  size={stackChoices || tight ? undefined : compact ? "xs" : "sm"}
                  maxFontSizeMultiplier={1.2}
                  style={[
                    $centered,
                    stackChoices || tight ? $stackedOptionText : undefined,
                    { color: primary ? color : foreground },
                  ]}
                />
              </BoardPressable>
            )
          })}
        </View>
        {onSkip ? (
          <View style={themed(tight || stackChoices ? $tightChoiceSkipRow : $choiceSkipRow)}>
            <SkipLink
              seatNumber={seatNumber}
              foreground={foreground}
              compact={compact}
              onPress={onSkip}
            />
          </View>
        ) : null}
      </>
    )
  if (view.kind === "first")
    return (
      <FirstWinnerBloom
        note={view.note}
        color={color}
        foreground={foreground}
        compact={compact}
        tight={tight}
        animate={animate}
      />
    )
  if (view.kind === "rolloff") {
    const won = !tumbling && (view.status === "won" || view.status === "chooses")
    const tied = !tumbling && view.status === "tied"
    return (
      <RolloffResult
        die={view.die}
        value={tumble.face ?? view.value}
        step={tumble.step}
        status={view.status}
        tumbling={tumbling}
        won={won}
        tied={tied}
        color={color}
        foreground={foreground}
        watermarkInk={watermarkInk}
        compact={compact}
        tight={tight}
        availableHeight={availableHeight}
        animate={animate}
      />
    )
  }
  if (view.kind === "mulligan")
    return (
      <Mulligan
        view={view}
        foreground={foreground}
        background={color}
        compact={compact}
        onAction={onMulligan}
      />
    )
  if (view.kind === "waiting" || view.kind === "rollOffer" || view.kind === "pickOffer") return null
  if (view.kind === "flip")
    return (
      <>
        {tight ? null : eyebrow(translate("board:dice.tool.coin"))}
        <FlippingCoin flip={tumble.flip} foreground={foreground} compact={compact} tight={tight} />
      </>
    )
  return (
    <>
      {tight ? null : eyebrow(toolLabel(view.roll.tool))}
      {tumble.flipping ? (
        <FlippingCoin flip={tumble.flip} foreground={foreground} compact={compact} tight={tight} />
      ) : (
        <Text
          text={tumble.face === undefined ? rollValueLabel(view.roll) : tumble.face}
          weight="bold"
          maxFontSizeMultiplier={1.2}
          style={[themed(compact ? $compactValue : $value), $digits, text]}
        />
      )}
    </>
  )
}

function FirstWinnerBloom({
  note,
  color,
  foreground,
  compact,
  tight,
  animate,
}: {
  note?: string
  color: string
  foreground: string
  compact?: boolean
  tight?: boolean
  animate: boolean
}) {
  const { themed } = useAppTheme()
  const burst = useSharedValue(0)
  useEffect(() => {
    if (!animate) return
    burst.value = 0
    burst.value = withTiming(1, {
      duration: BURST_MS,
      easing: Easing.out(Easing.cubic),
      reduceMotion: GATED_MOTION,
    })
  }, [animate, burst])
  const burstStyle = useAnimatedStyle(() => ({
    opacity: 0.65 * (1 - burst.value),
    transform: [{ scale: 1 + 0.55 * burst.value }],
  }))
  return (
    <>
      {note && !tight ? (
        <Text
          text={note}
          weight="bold"
          size="xs"
          maxFontSizeMultiplier={1.2}
          style={[{ color: foreground }, $eyebrow]}
        />
      ) : null}
      <View style={$burstHost}>
        {animate ? (
          <Animated.View
            pointerEvents="none"
            style={[
              themed(tight ? $tightFirstBurst : compact ? $compactFirstBurst : $firstBurst),
              { borderColor: foreground },
              burstStyle,
            ]}
          />
        ) : null}
        <View
          style={[
            themed(tight ? $tightFirstTile : compact ? $compactFirstTile : $firstTile),
            { backgroundColor: foreground },
          ]}
        >
          <Text
            tx="board:dice.firstShort"
            weight="bold"
            maxFontSizeMultiplier={1.2}
            style={[
              themed(
                tight ? $tightFirstTileText : compact ? $compactFirstTileText : $firstTileText,
              ),
              { color },
            ]}
          />
        </View>
      </View>
      <Text
        text={translate("board:dice.goesFirstHeadline")}
        weight="bold"
        numberOfLines={tight ? 1 : undefined}
        maxFontSizeMultiplier={1.2}
        style={[
          themed(tight ? $tightHeadline : compact ? $compactHeadline : $headline),
          { color: foreground },
          $centered,
        ]}
      />
    </>
  )
}

function RolloffResult({
  die,
  value,
  step,
  status,
  tumbling,
  won,
  tied,
  color,
  foreground,
  watermarkInk,
  compact,
  tight,
  availableHeight,
  animate,
}: {
  die: BagDie
  value: number
  step: number
  status: Extract<DiceSeatView, { kind: "rolloff" }>["status"]
  tumbling: boolean
  won: boolean
  tied: boolean
  color: string
  foreground: string
  watermarkInk: string
  compact?: boolean
  tight?: boolean
  availableHeight?: number
  animate: boolean
}) {
  const { themed } = useAppTheme()
  const rattle = useSharedValue(0)
  const pop = useSharedValue(1)
  const burst = useSharedValue(0)

  useEffect(() => {
    if (!animate || !tumbling) {
      rattle.value = withTiming(0, { duration: 120, reduceMotion: GATED_MOTION })
      return
    }
    const tilt = step % 2 === 0 ? 9 : -9
    rattle.value = withSequence(
      withTiming(tilt, { duration: 50, reduceMotion: GATED_MOTION }),
      withTiming(0, { duration: 90, reduceMotion: GATED_MOTION }),
    )
  }, [animate, rattle, step, tumbling])

  useEffect(() => {
    if (!animate || !won) {
      pop.value = 1
      burst.value = 0
      return
    }
    pop.value = 0.82
    pop.value = withSpring(1.06, WINNER_POP_SPRING)
    burst.value = 0
    burst.value = withTiming(1, {
      duration: BURST_MS,
      easing: Easing.out(Easing.cubic),
      reduceMotion: GATED_MOTION,
    })
  }, [animate, burst, pop, won])

  const dieMotionStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pop.value }, { rotate: `${rattle.value}deg` }],
  }))
  const burstStyle = useAnimatedStyle(() => ({
    opacity: 0.7 * (1 - burst.value),
    transform: [{ scale: 1 + 0.55 * burst.value }],
  }))
  const dieSize = tight
    ? Math.max(48, Math.min(72, (availableHeight ?? 92) - 36))
    : compact
      ? 92
      : 122

  return (
    <>
      {tight ? null : (
        <Text
          text={toolLabel(die)}
          weight="bold"
          size="xs"
          maxFontSizeMultiplier={1.2}
          style={[{ color: foreground }, $eyebrow]}
        />
      )}
      <View style={$burstHost}>
        {animate && won ? (
          <Animated.View pointerEvents="none" style={[$burstLayer, burstStyle]}>
            <DieShell die={die} size={dieSize} stroke={foreground} strokeWidth={1.6} />
          </Animated.View>
        ) : null}
        <Animated.View style={[$dieStage, animate && dieMotionStyle]}>
          <DieShell
            die={die}
            size={dieSize}
            fill={won ? foreground : status === "lost" || status === "out" ? "none" : color}
            stroke={
              won
                ? foreground
                : tied
                  ? foreground
                  : overlayTint(foreground, status === "lost" || status === "out" ? 0.45 : 0.72)
            }
            strokeWidth={won || tied ? 1.8 : 1.4}
            facetColor={won ? overlayTint(color, 0.16) : overlayTint(watermarkInk, 0.16)}
          />
          <View pointerEvents="none" style={$dieNumberLayer}>
            <Text
              text={value}
              weight="bold"
              maxFontSizeMultiplier={1.2}
              style={[
                themed(tight ? $tightRolloffValue : compact ? $compactRolloffValue : $rolloffValue),
                $digits,
                { color: won ? color : foreground },
              ]}
            />
          </View>
        </Animated.View>
      </View>
      {tumbling ? null : won ? (
        <Text
          text={translate(
            status === "won" ? "board:dice.goesFirstHeadline" : "board:dice.choiceReason.roll",
          )}
          weight="bold"
          maxFontSizeMultiplier={1.2}
          style={[themed(compact ? $compactWinnerLabel : $winnerLabel), { color: foreground }]}
        />
      ) : tied ? (
        <Text
          text={translate("board:dice.tie")}
          weight="bold"
          maxFontSizeMultiplier={1.2}
          style={[themed(compact ? $compactWinnerLabel : $winnerLabel), { color: foreground }]}
        />
      ) : status === "out" ? (
        <Text
          text={translate("board:dice.out")}
          weight="bold"
          size="xs"
          maxFontSizeMultiplier={1.2}
          style={[{ color: foreground }, $eyebrow]}
        />
      ) : null}
    </>
  )
}

function Mulligan({
  view,
  foreground,
  background,
  compact,
  onAction,
}: {
  view: Extract<DiceSeatView, { kind: "mulligan" }>
  foreground: string
  background: string
  compact?: boolean
  onAction?: (action: MulliganAction) => void
}) {
  const { themed } = useAppTheme()
  const text = { color: foreground }
  const button = (action: MulliganAction, tx: TxKeyPath, filled?: boolean) => (
    <BoardPressable
      key={action}
      testID={`mulligan-${action}`}
      accessibilityRole="button"
      accessibilityLabel={translate(tx)}
      onPress={() => onAction?.(action)}
      style={({ pressed }) => [
        themed(compact ? $compactOption : $option),
        filled
          ? { backgroundColor: foreground, borderColor: foreground }
          : {
              backgroundColor: overlayTint(foreground, 0.1),
              borderColor: overlayTint(foreground, 0.55),
            },
        pressed && $pressed,
      ]}
    >
      <Text
        tx={tx}
        weight="bold"
        size={compact ? "xxs" : "xs"}
        maxFontSizeMultiplier={1.2}
        style={{ color: filled ? background : foreground }}
      />
    </BoardPressable>
  )
  const link = (action: MulliganAction, label: string, a11y?: string) => (
    <BoardPressable
      key={action}
      testID={`mulligan-${action}`}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      hitSlop={8}
      onPress={() => onAction?.(action)}
      style={({ pressed }) => [themed($link), pressed && $pressed]}
    >
      <Text text={label} size="xs" maxFontSizeMultiplier={1.2} style={[text, $faint]} />
    </BoardPressable>
  )
  const small = (value: string) => (
    <Text text={value} size="xs" maxFontSizeMultiplier={1.2} style={[text, $centered]} />
  )
  if (view.help)
    return (
      <>
        {small(translate("board:mulligan.steps", { hand: view.handSize, bottom: 1 }))}
        <Text
          text={translate(`board:mulligan.rule.${view.free}`)}
          weight="bold"
          size="xs"
          maxFontSizeMultiplier={1.2}
          style={text}
        />
        <View style={themed($options)}>
          {link(RULE_LINK.action, translate(RULE_LINK.tx))}
          {button(DONE_BUTTON.action, DONE_BUTTON.tx)}
        </View>
      </>
    )
  return (
    <>
      <Text
        text={translate("board:mulligan.keepQuestion", { count: view.keeps })}
        weight="bold"
        maxFontSizeMultiplier={1.2}
        style={[themed($compactHeadline), text]}
      />
      {view.last
        ? small(
            view.last.free
              ? translate("board:mulligan.freeLine", { hand: view.handSize })
              : translate("board:mulligan.bottomLine", {
                  hand: view.handSize,
                  count: view.last.bottom,
                }),
          )
        : null}
      <View style={themed($options)}>
        {MULLIGAN_BUTTONS.map(({ action, tx, filled }) => button(action, tx, filled))}
      </View>
      <View style={themed($options)}>
        {link(SKIP_LINK.action, translate(SKIP_LINK.tx))}
        {link(HELP_LINK.action, HELP_LINK.glyph, translate(HELP_LINK.tx))}
      </View>
    </>
  )
}

const MULLIGAN_BUTTONS = [
  { action: "mulligan", tx: "board:mulligan.mulligan", filled: false },
  { action: "keep", tx: "board:mulligan.keep", filled: true },
] as const
const DONE_BUTTON = { action: "close", tx: "board:mulligan.done" } as const
const RULE_LINK = { action: "rule", tx: "board:mulligan.fullRule" } as const
const SKIP_LINK = { action: "skip", tx: "board:mulligan.skip" } as const
const HELP_LINK = { action: "help", tx: "board:mulligan.help", glyph: "?" } as const

function FlippingCoin({
  flip,
  foreground,
  compact,
  tight,
}: {
  flip: SharedValue<number>
  foreground: string
  compact?: boolean
  tight?: boolean
}) {
  const size = tight ? 44 : compact ? 68 : 88
  const spin = useAnimatedStyle(() => ({
    transform: [
      { translateY: -Math.sin(flip.value * Math.PI) * COIN_TOSS_LIFT },
      { scaleX: Math.max(0.08, Math.abs(Math.cos(flip.value * Math.PI * COIN_HALF_TURNS))) },
    ],
  }))
  const shadow = useAnimatedStyle(() => {
    const height = Math.sin(flip.value * Math.PI)
    return {
      opacity: 0.28 - 0.16 * height,
      transform: [{ scaleX: 1 - 0.4 * height }],
    }
  })
  return (
    <View style={$floatingHero}>
      <Animated.View testID="dice-coin-flipping" style={spin}>
        <DieFace tool="coin" size={size} color={foreground} />
      </Animated.View>
      <Animated.View
        style={[
          $groundShadow,
          { width: size * 0.56, backgroundColor: overlayTint(foreground, 1) },
          shadow,
        ]}
      />
    </View>
  )
}

function accessibilityLabel(playerName: string, view?: DiceSeatView) {
  if (view?.kind === "roll") return rollLabel(playerName, view.roll)
  if (view?.kind === "rolloff")
    return translate(`board:dice.rolloffLabel.${view.status}`, {
      name: playerName,
      value: view.value,
    })
  if (view?.kind === "choice")
    return translate(`board:dice.choiceLabel.${view.reason}`, { name: playerName })
  if (view?.kind === "waiting") return translate("board:dice.waitingForChoice")
  if (view?.kind === "flip") return translate("board:dice.flippingForFirst")
  if (view?.kind === "first")
    return translate(`board:dice.firstLabel.${view.status}`, { name: playerName })
  if (view?.kind === "rollOffer")
    return translate(view.tool === "coin" ? "board:firstPlayer.flip" : "board:firstPlayer.roll")
  if (view?.kind === "pickOffer") return translate("board:firstPlayer.claim", { name: playerName })
  return undefined
}

function hint(view: DiceSeatView) {
  if (view.kind === "rollOffer" || view.kind === "pickOffer") return undefined
  return view.kind === "first" ||
    (view.kind === "rolloff" && (view.status === "won" || view.status === "lost"))
    ? translate("board:menu.closeDice")
    : translate("board:dice.settlesResult")
}

// why: a seat with dice on it is the dice's; the layer sits above counter chips (10) and the Pokémon bar (15) so no control underneath takes the tap. The z-index lives on the animated wrapper because its entering transform opens a stacking context of its own.
const $layer: ViewStyle = { ...StyleSheet.absoluteFill, zIndex: 16 }
const $overlayClip: ThemedStyle<ViewStyle> = ({ radius }) => ({
  overflow: "hidden",
  borderRadius: radius.xxxl,
})
const $overlay: ThemedStyle<ViewStyle> = ({ radius }) => ({
  ...StyleSheet.absoluteFill,
  overflow: "hidden",
  borderRadius: radius.xxxl,
  alignItems: "center",
  justifyContent: "center",
})
const $compactOverlay: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.xxl,
})
const $scrim: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.board.background,
  opacity: 0.6,
})
const $lostWash: ViewStyle = {
  ...StyleSheet.absoluteFill,
  opacity: 0.24,
}
const $watermark: ViewStyle = {
  position: "absolute",
  opacity: 0.1,
}
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.xxs,
  paddingHorizontal: spacing.sm,
})
const $tightContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: 2,
  paddingHorizontal: spacing.xs,
})
const $offerStack: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
})
const $tightOfferStack: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.xxxs,
  paddingHorizontal: spacing.xs,
})
const $offerAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.xxs,
})
const $tightOfferAction: ThemedStyle<ViewStyle> = () => ({
  alignItems: "center",
  gap: 2,
})
const $tightOfferRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $offerPressed: ViewStyle = { opacity: 0.78, transform: [{ scale: 0.95 }] }
const $floatingHero: ViewStyle = {
  alignItems: "center",
  gap: 8,
}
const $groundShadow: ViewStyle = {
  height: 5,
  borderRadius: 999,
}
const $offerTitle: ThemedStyle<TextStyle> = () => ({
  fontSize: 19,
  lineHeight: 24,
  letterSpacing: -0.2,
})
const $compactOfferTitle: ThemedStyle<TextStyle> = () => ({
  fontSize: 15,
  lineHeight: 20,
  letterSpacing: -0.2,
})
const $tightPickTitle: ThemedStyle<TextStyle> = () => ({
  fontSize: 15,
  lineHeight: 20,
  flexShrink: 1,
})
const $shrink: TextStyle = { flexShrink: 1 }
const $pickName: ThemedStyle<TextStyle> = () => ({
  fontSize: 26,
  lineHeight: 30,
  maxWidth: 220,
})
const $compactPickName: ThemedStyle<TextStyle> = () => ({
  fontSize: 20,
  lineHeight: 24,
  maxWidth: 180,
})
const $pickPromptRow: ViewStyle = {
  borderBottomWidth: 1.5,
  paddingBottom: 2,
}
const $eyebrow: TextStyle = { letterSpacing: 0.3 }
const $burstHost: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
}
const $burstLayer: ViewStyle = {
  position: "absolute",
}
const $dieStage: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
}
const $dieNumberLayer: ViewStyle = {
  ...StyleSheet.absoluteFill,
  alignItems: "center",
  justifyContent: "center",
}
const $firstTile: ThemedStyle<ViewStyle> = ({ radius }) => ({
  minWidth: 78,
  height: 78,
  paddingHorizontal: 14,
  borderRadius: radius.xl,
  alignItems: "center",
  justifyContent: "center",
})
const $compactFirstTile: ThemedStyle<ViewStyle> = ({ radius }) => ({
  minWidth: 58,
  height: 58,
  paddingHorizontal: 10,
  borderRadius: radius.lg,
  alignItems: "center",
  justifyContent: "center",
})
const $tightFirstTile: ThemedStyle<ViewStyle> = ({ radius }) => ({
  minWidth: 40,
  height: 40,
  paddingHorizontal: 8,
  borderRadius: radius.md,
  alignItems: "center",
  justifyContent: "center",
})
const $firstBurst: ThemedStyle<ViewStyle> = ({ radius }) => ({
  position: "absolute",
  width: 78,
  height: 78,
  borderRadius: radius.xl,
  borderWidth: 2,
})
const $compactFirstBurst: ThemedStyle<ViewStyle> = ({ radius }) => ({
  position: "absolute",
  width: 58,
  height: 58,
  borderRadius: radius.lg,
  borderWidth: 2,
})
const $tightFirstBurst: ThemedStyle<ViewStyle> = ({ radius }) => ({
  position: "absolute",
  width: 40,
  height: 40,
  borderRadius: radius.md,
  borderWidth: 2,
})
const $firstTileText: ThemedStyle<TextStyle> = () => ({ fontSize: 30, lineHeight: 34 })
const $compactFirstTileText: ThemedStyle<TextStyle> = () => ({ fontSize: 22, lineHeight: 26 })
const $tightFirstTileText: ThemedStyle<TextStyle> = () => ({ fontSize: 16, lineHeight: 20 })
const $winnerLabel: ThemedStyle<TextStyle> = () => ({ fontSize: 18, lineHeight: 22 })
const $compactWinnerLabel: ThemedStyle<TextStyle> = () => ({ fontSize: 15, lineHeight: 19 })
const $skip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 32,
  paddingHorizontal: spacing.sm,
  justifyContent: "center",
  alignItems: "center",
})
const $compactSkip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 28,
  paddingHorizontal: spacing.xs,
  justifyContent: "center",
  alignItems: "center",
})
const $skipText: TextStyle = { textDecorationLine: "underline" }
const $choiceSkipRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  marginTop: spacing.xxxs,
})
const $tightChoiceSkipRow: ThemedStyle<ViewStyle> = () => ({
  alignItems: "center",
})
const $digits: TextStyle = { fontVariant: ["tabular-nums"] }
const $value: ThemedStyle<TextStyle> = () => ({ fontSize: 64, lineHeight: 70 })
const $compactValue: ThemedStyle<TextStyle> = () => ({ fontSize: 40, lineHeight: 46 })
const $rolloffValue: ThemedStyle<TextStyle> = () => ({ fontSize: 38, lineHeight: 44 })
const $compactRolloffValue: ThemedStyle<TextStyle> = () => ({ fontSize: 28, lineHeight: 34 })
const $tightRolloffValue: ThemedStyle<TextStyle> = () => ({ fontSize: 20, lineHeight: 24 })
const $headline: ThemedStyle<TextStyle> = () => ({ fontSize: 30, lineHeight: 36 })
const $compactHeadline: ThemedStyle<TextStyle> = () => ({ fontSize: 22, lineHeight: 26 })
const $tightHeadline: ThemedStyle<TextStyle> = () => ({ fontSize: 14, lineHeight: 17 })
const $stackedOptionText: TextStyle = { fontSize: 12, lineHeight: 15 }
const $options: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: spacing.xs,
  marginTop: spacing.xs,
})
const $tightOptions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: spacing.xxs,
  marginTop: 2,
})
const $stackedOptions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "column",
  alignItems: "stretch",
  alignSelf: "stretch",
  gap: spacing.xxs,
  marginTop: spacing.xxs,
})
const $option: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 46,
  maxWidth: "100%",
  paddingVertical: 4,
  paddingHorizontal: spacing.md,
  borderRadius: radius.lg,
  borderWidth: 1.5,
  justifyContent: "center",
  alignItems: "center",
})
const $compactOption: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 38,
  maxWidth: "100%",
  paddingVertical: 4,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1.5,
  justifyContent: "center",
  alignItems: "center",
})
const $stackedOption: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 30,
  maxWidth: "100%",
  paddingVertical: 3,
  paddingHorizontal: spacing.xs,
  borderRadius: radius.md,
  borderWidth: 1.5,
  justifyContent: "center",
  alignItems: "center",
})
const $tightOption: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 30,
  paddingHorizontal: spacing.xs,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  justifyContent: "center",
  alignItems: "center",
})
const $narrowTightOption: ThemedStyle<ViewStyle> = ({ radius }) => ({
  minHeight: 30,
  flexShrink: 1,
  paddingHorizontal: 6,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  justifyContent: "center",
  alignItems: "center",
})
const $pressed: ViewStyle = { opacity: 0.72, transform: [{ scale: 0.96 }] }
const $link: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 32,
  paddingHorizontal: spacing.xs,
  justifyContent: "center",
})
const $faint: TextStyle = { opacity: 0.8 }
const $centered: TextStyle = { textAlign: "center" }
