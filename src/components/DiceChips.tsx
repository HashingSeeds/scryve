import { type ReactNode, useEffect, useState } from "react"
import type { LayoutChangeEvent, LayoutRectangle, TextStyle, ViewStyle } from "react-native"
import { View } from "react-native"
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  ZoomIn,
} from "react-native-reanimated"

import { rollLabel, rollValueLabel, type DiceSeatChip } from "@/features/game/dice"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { DieFace } from "./DiceGlyph"
import { overlayTint } from "./LifeControls"
import { seatIdentityMetrics } from "./SeatIdentity"
import { Text } from "./Text"

// why: the outline matches the seat mark's ink, so slop carries the tap target out to the platform minimum.
const CHIP_TARGET = 44
const CHIP_POP_MS = 260
const FLIGHT_SPRING = { damping: 20, stiffness: 110, mass: 1 } as const
// why: the chip starts about as large as the result it replaces, so it reads as that result shrinking into place.
const FLIGHT_START_SCALE = 2.6

type Point = { x: number; y: number }

export interface DiceChipsProps {
  seatNumber: number
  playerName: string
  foreground: string
  compact?: boolean
  chips: readonly DiceSeatChip[]
  onPress: (chip: DiceSeatChip) => void
  bloomCenterInRow?: Point
  onWidthChange?: (width: number) => void
}

export function hasVisibleDiceChips(chips?: readonly DiceSeatChip[]) {
  return !!chips?.some(({ kind }) => kind !== "turn" && kind !== "undoPass" && kind !== "priority")
}

export function DiceChips({
  seatNumber,
  playerName,
  foreground,
  compact,
  chips,
  onPress,
  bloomCenterInRow,
  onWidthChange,
}: DiceChipsProps) {
  const { themed } = useAppTheme()
  const reducedMotion = useReducedMotion()
  const [rowOffset, setRowOffset] = useState<Point>()
  const { icon } = seatIdentityMetrics(compact)
  const slop = (CHIP_TARGET - icon) / 2
  if (!hasVisibleDiceChips(chips)) return null
  const flight =
    reducedMotion === false && bloomCenterInRow && rowOffset
      ? { x: bloomCenterInRow.x - rowOffset.x, y: bloomCenterInRow.y - rowOffset.y }
      : undefined
  // why: Reanimated reads the system setting only at startup, so an animation already gated on the live preference must not consult it again.
  const entering =
    reducedMotion === false && !bloomCenterInRow
      ? ZoomIn.duration(CHIP_POP_MS).reduceMotion(ReduceMotion.Never)
      : undefined
  return (
    <View
      testID={`dice-chips-seat-${seatNumber}`}
      pointerEvents="box-none"
      onLayout={({ nativeEvent: { layout } }) => {
        setRowOffset((current) =>
          current?.x === layout.x && current.y === layout.y
            ? current
            : { x: layout.x, y: layout.y },
        )
        onWidthChange?.(layout.width)
      }}
      style={themed($row)}
    >
      {chips.map((chip) => {
        if (chip.kind === "turn" || chip.kind === "undoPass" || chip.kind === "priority")
          return null
        const key = chipKey(chip)
        const claim = chip.kind === "claim"
        const label =
          chip.kind === "claim"
            ? translate("board:firstPlayer.claim", { name: playerName })
            : chip.kind === "first"
              ? translate("board:dice.goesFirst", { name: playerName })
              : rollLabel(playerName, chip.roll)
        return (
          // why: a claim and the 1st it becomes share a slot, so tapping fills the chip in place instead of flying a new one in from the seat's center.
          <ChipFlight
            key={chip.kind === "roll" ? key : "first"}
            entering={entering}
            from={claim ? undefined : flight}
            awaiting={!claim && !!bloomCenterInRow && reducedMotion === false}
          >
            <BoardPressable
              testID={`dice-chip-${seatNumber}-${key}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={claim ? undefined : translate("board:dice.clearsResult")}
              hitSlop={{ top: slop, bottom: slop }}
              onPress={() => onPress(chip)}
              style={({ pressed }) => [
                themed(compact ? $compactChip : $chip),
                { height: icon, minWidth: icon, borderColor: foreground },
                claim && {
                  borderStyle: "dashed",
                  borderColor: overlayTint(foreground, CLAIM_BORDER),
                },
                pressed && $pressed,
              ]}
            >
              {chip.kind !== "roll" ? (
                <Text
                  tx="board:dice.firstShort"
                  weight="bold"
                  maxFontSizeMultiplier={1.2}
                  style={[themed(compact ? $compactValue : $value), { color: foreground }]}
                />
              ) : (
                <>
                  <DieFace tool={chip.roll.tool} size={compact ? 15 : 18} color={foreground} />
                  <Text
                    text={rollValueLabel(chip.roll)}
                    weight="bold"
                    maxFontSizeMultiplier={1.2}
                    style={[themed(compact ? $compactValue : $value), { color: foreground }]}
                  />
                </>
              )}
            </BoardPressable>
          </ChipFlight>
        )
      })}
    </View>
  )
}

// why: the chip lands where it lives; it waits unseen for its first layout so it never flashes at rest before flying.
function ChipFlight({
  from,
  awaiting,
  entering,
  children,
}: {
  from?: Point
  awaiting: boolean
  entering?: ReturnType<typeof ZoomIn.duration>
  children: ReactNode
}) {
  const [layout, setLayout] = useState<LayoutRectangle>()
  const progress = useSharedValue(awaiting ? 0 : 1)
  const start = useSharedValue<Point>({ x: 0, y: 0 })
  const [flown, setFlown] = useState(!awaiting)

  useEffect(() => {
    if (flown || !layout || (awaiting && !from)) return
    if (from) {
      start.value = {
        x: from.x - (layout.x + layout.width / 2),
        y: from.y - (layout.y + layout.height / 2),
      }
      progress.value = withSpring(1, FLIGHT_SPRING)
    } else progress.value = 1
    setFlown(true)
  }, [awaiting, from, flown, layout, progress, start])

  const style = useAnimatedStyle(() => {
    const rest = 1 - progress.value
    return {
      opacity: progress.value > 0 ? 1 : 0,
      transform: [
        { translateX: start.value.x * rest },
        { translateY: start.value.y * rest },
        { scale: 1 + (FLIGHT_START_SCALE - 1) * rest },
      ],
    }
  })

  return (
    <Animated.View
      entering={entering}
      onLayout={(event: LayoutChangeEvent) => setLayout(event.nativeEvent.layout)}
      style={style}
    >
      {children}
    </Animated.View>
  )
}

function chipKey(chip: Exclude<DiceSeatChip, { kind: "turn" | "undoPass" }>) {
  return chip.kind === "roll"
    ? `${chip.seatId ? `${chip.seatId}-` : ""}${chip.roll.tool}`
    : chip.kind
}

const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  flexShrink: 0,
  gap: spacing.xxxs,
})
const $chip: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xxs,
  paddingHorizontal: spacing.xs,
  borderRadius: radius.md,
  borderWidth: 1.5,
})
const $compactChip: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xxxs,
  paddingHorizontal: spacing.xxs,
  borderRadius: radius.md,
  borderWidth: 1.5,
})
const $value: ThemedStyle<TextStyle> = () => ({ fontSize: 15, lineHeight: 18 })
const $compactValue: ThemedStyle<TextStyle> = () => ({ fontSize: 13, lineHeight: 16 })
// why: an empty, dashed 1st reads as the slot the badge lands in, so tapping it fills it; only the dashes dim so the label stays readable.
const CLAIM_BORDER = 0.6
const $pressed: ViewStyle = { opacity: 0.72 }
