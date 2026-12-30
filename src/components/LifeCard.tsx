import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import type {
  LayoutChangeEvent,
  LayoutRectangle,
  StyleProp,
  TextStyle,
  ViewStyle,
} from "react-native"
import {
  AccessibilityInfo,
  PixelRatio,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native"
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from "react-native-reanimated"

import { useSeatAnchorTracker } from "@/devtools/perfMetrics"
import { useSeatCommanders } from "@/features/decks/seatCommander"
import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import type { DiceSeatChip } from "@/features/game/dice"
import { counterValueLabel, playSystemRules, type PlaySystemId } from "@/features/game/playSystems"
import type { CommanderBoardPlayer, LifeDelta, PlayerId } from "@/features/game/types"
import type { PhoneHint } from "@/features/game/usePhoneHint"
import { formatNumber } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { structurallyEqual } from "@/utils/structurallyEqual"
import { startTapTiming } from "@/utils/tapTiming"
import { motionDuration, useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import {
  boxForReader,
  lifeInk,
  OUT_CAUSE,
  OUT_CAUSE_GAP,
  OUT_CAUSE_GLYPH,
  OUT_LABEL,
  outInk,
  startPastGrid,
  type CommanderBoardSeat,
  type ReadoutInk,
} from "./commanderDamageLayout"
import { flingKey, useFlingAnchors, useHoldingDelta, useStrike } from "./CommanderFling"
import { CommanderMarks, wakeRingOverhang, type LifeCardWho } from "./CommanderMarks"
import { CommanderStrip } from "./CommanderStrip"
import {
  CounterChips,
  DICE_ONLY_SEAT,
  seatBagSize,
  TAPPABLE_CHIP_LENGTH,
  TableGlyph,
  type SeatRoll,
  type SeatTable,
} from "./CounterChips"
import { DiceChips, hasVisibleDiceChips } from "./DiceChips"
import { diceCoversSeat, DiceSeatOverlay, type LifeCardDice } from "./DiceSeatOverlay"
import { CalculatorGlyph, LifeCalculator } from "./LifeCalculator"
import { LifeControls, useRecentDelta, type PlantedCommanderAttack } from "./LifeControls"
import { LifeEditor } from "./LifeEditor"
import { menuCornerStep, MenuPentagonContext, pentagonReach } from "./menuPentagon"
import {
  seatCardRadius,
  COMPACT_LIFE_FONT_SIZE,
  COMPACT_LIFE_TARGET_SIZE,
  getLifeFontSizeThatFits,
  getLifeLineHeight,
  getLifeTargetTextSpace,
  LIFE_FONT_MIN,
  LIFE_FONT_SIZE,
  LIFE_MAX_FONT_SCALE,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_TARGET_SIZE,
  clearOfCutout,
  cornerOffset,
  cornerStep,
  useCornerSlide,
  CORNER_LAYER_IN,
  CUTOUT_ENDS_INSIDE_INSET,
  HANDOFF_MS,
  NAME_OUT_MS,
  SCREEN_CORNER_CLEARANCE,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
  type LifeCardScreenEdges,
  type LifeCardMenuCorner,
  type LifeCardMenuEdge,
  type SeatNameSpot,
} from "./playerCardTypes"
import { CONTENT_EDGES } from "./playerGridLayout"
import { MarkArt, PlayerMark } from "./PlayerMark"
import { menuClearance } from "./pokemon/pokemonCardLayout"
import {
  SeatIdentity,
  seatIdentityBottomGap,
  seatIdentityLabel,
  seatIdentityMetrics,
  seatMarkArt,
  useSeatIdentityRowHeight,
} from "./SeatIdentity"
import { TeamCorners, type TeamHead, type TeamSheetOwner } from "./TeamZone"
import { Text } from "./Text"
import {
  FadeOutSlot,
  PriorityChip,
  TEAM_CHIP_MAX_HEIGHT,
  TurnChip,
  UndoPassChip,
  type TurnChipSize,
} from "./TurnChip"
import { useSeatFill } from "./TurnSpotlight"
import { isProMarkShape, shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

export type { LifeCardContentRotation } from "./playerCardTypes"

export type LifeCardCommanderDamage = {
  players?: readonly CommanderBoardPlayer[]
  ownerPlayerId: PlayerId
  seats: readonly CommanderBoardSeat[]
  incoming: Record<PlayerId, number>
  split?: Record<PlayerId, readonly number[]>
  lethal: number
  /** why: set while another seat's − waits to be told whose commander dealt it. */
  who?: LifeCardWho
  /** why: this seat's own − is the one waiting. */
  asking?: boolean
  /** why: set while an armed attacker can hit this seat's −; its seat ink outlines the −. */
  armedInk?: string
  /** why: planted sword attack targeting this defender's − zone. */
  plantedAttack?: PlantedCommanderAttack
  /** why: names a seat's partners from its deck when this device can read it. */
  deck?: SeatDeck
  /** why: the seat sheet turned partners on, for a deck this device can't read. */
  partners?: boolean
  /** why: tapping the seat's grid opens its commander damage table, which the board draws over the seat with Close on the grid. */
  onOpenTable?: (grid: { x: number; y: number }) => void
}

export type LifeCardOut = { reason: string } & (
  | { cause: "life" }
  | {
      cause: "commanderDamage"
      amount: number
      attacker?: { shape?: PlayerMarkShape; seatNumber: number }
    }
  | { cause: "counter"; amount: number; counterId: string }
)

export interface LifeCardProps {
  playerId?: string
  playerName: string
  seatNumber: number
  shape?: PlayerMarkShape
  foil?: boolean
  life: number
  color: string
  compact?: boolean
  boardRotation?: number
  contentRotation?: LifeCardContentRotation
  contentInsets?: LifeCardContentInsets
  screenEdges?: LifeCardScreenEdges
  menuCorner?: LifeCardMenuCorner
  menuEdgeCenter?: LifeCardMenuEdge
  lifeFontSizeFor?: (digits: number) => number | undefined
  system?: PlaySystemId
  disabled?: boolean
  ownership?: "owned" | "unowned" | "disabled"
  staleSince?: number
  commanderDamage?: LifeCardCommanderDamage
  out?: LifeCardOut
  seatTable?: SeatTable
  dice?: LifeCardDice
  team?: { heads: readonly [TeamHead, TeamHead]; shared: readonly string[] }
  onPressName?: (at: SeatNameSpot) => void
  pressNameNow?: boolean
  phoneHint?: Exclude<PhoneHint, "gone">
  onPhone?: boolean
  onPlayStart?: () => void
  onChange: (delta: LifeDelta) => void
  style?: StyleProp<ViewStyle>
}

/** why: the board re-renders on every sync step and server update; a seat only needs to when its own props change. PlayerGrid rebuilds plain props (insets, styles, commander data) each render, so they compare by content, and it keeps every callback's identity stable. */

export const LifeCard = memo(function LifeCard({
  playerId,
  playerName,
  seatNumber,
  shape,
  foil,
  life,
  color,
  compact,
  boardRotation = 0,
  contentRotation = 0,
  contentInsets,
  screenEdges,
  menuCorner,
  menuEdgeCenter,
  lifeFontSizeFor,
  system,
  disabled,
  ownership,
  staleSince,
  commanderDamage,
  dice,
  out,
  seatTable,
  team,
  onPressName,
  pressNameNow,
  phoneHint,
  onPhone,
  onPlayStart,
  onChange,
  style,
}: LifeCardProps) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const pentagon = useContext(MenuPentagonContext)
  const fillStyle = useSeatFill(color, playerId)
  const strike = useStrike(commanderDamage?.ownerPlayerId)
  const anchors = useFlingAnchors()
  const commanderSeat = !!commanderDamage
  const diceCovers = diceCoversSeat(dice)
  const diceChips = dice?.chips
  const turnChip = diceChips?.flatMap((chip) => (chip.kind === "turn" ? [chip.state] : []))[0]
  const priorityChip = diceChips?.flatMap((chip) =>
    chip.kind === "priority" ? [chip.state] : [],
  )[0]
  const undoPass = diceChips?.flatMap((chip) => (chip.kind === "undoPass" ? [chip.onUndo] : []))[0]
  const foreground = accessibleForeground(color)
  const reducedMotion = useReducedMotion()
  const cornerSlide = useCornerSlide()
  const lifeFadeDuration = motionDuration(reducedMotion, CONTROLS_FADE_MS)
  // why: a seat whose labeled hit is still waiting keeps + and −, so a hit that reached lethal can still be corrected.
  const locked =
    !!out && out.cause !== "life" && !(out.cause === "commanderDamage" && commanderDamage?.asking)
  const frozen = disabled || locked
  const contentRotationStyle: TextStyle | undefined = contentRotation
    ? { transform: [{ rotate: `${contentRotation}deg` }] }
    : undefined
  const displayName = playerName.trim() || translate("board:seat.unnamedPlayer")
  const identity = seatIdentityLabel(seatNumber, playerName)
  const lifeTargetSize = compact ? COMPACT_LIFE_TARGET_SIZE : LIFE_TARGET_SIZE
  const [preview, setPreview] = useState(0)
  const stopTapTiming = useRef<() => void>(undefined)
  const showPreview = useCallback((delta: number) => {
    stopTapTiming.current = delta === 0 ? undefined : startTapTiming()
    setPreview(delta)
  }, [])
  useLayoutEffect(() => {
    stopTapTiming.current?.()
    stopTapTiming.current = undefined
  }, [preview])
  const causeGlyphShown =
    out?.cause === "counter" || !!(out?.cause === "commanderDamage" && out.attacker)
  const shownLife = life + preview
  const shownDigits = formatNumber(shownLife).length
  const fontSizeFor = (digits: number) =>
    lifeFontSizeFor?.(digits) ??
    Math.min(
      compact ? COMPACT_LIFE_FONT_SIZE : LIFE_FONT_SIZE,
      getLifeFontSizeThatFits({
        availableWidth: getLifeTargetTextSpace(lifeTargetSize),
        availableHeight: getLifeTargetTextSpace(lifeTargetSize),
        digits,
        fontScale: 1,
      }),
    )
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 })
  const sidewaysContent = Math.abs(contentRotation) === 90
  // why: a sideways corner layer is sized from the card, so laid out before the card measures, the row's corner slide carries the name across the seat into place.
  const cornerMeasured = !sidewaysContent || cardSize.width > 0
  const [identityRowAt, setIdentityRowAt] = useState<{ x: number; y: number; width: number }>()
  // why: a centered name row is wider than its name, so counter chips fit against what the row holds; computing from child widths instead of cached x stays accurate on web when a rename shifts sibling chips without resizing them.
  const [nameWidth, setNameWidth] = useState<number>()
  const [firstChipWidth, setFirstChipWidth] = useState(0)
  const [turnChipWidth, setTurnChipWidth] = useState<number>()
  // why: a measurement belongs to the size it was laid out at, so a step down never judges the smaller chip by the larger one's width.
  const [shownChip, setShownChip] = useState<{ width: number; size: TurnChipSize }>({
    width: 0,
    size: "full",
  })
  const shownChipWidth = shownChip.width
  const [chipSize, setChipSize] = useState<TurnChipSize>("full")
  const chipSlot = useRef<View>(null)
  // why: a priority chip draws the same at "number" and "pass", so onLayout may never fire for that step; reading the width on each step tags it with the size shown. offsetWidth ignores a sideways seat's rotation, which measure() would fold in.
  useLayoutEffect(() => {
    const width = chipSlot.current?.offsetWidth ?? 0
    if (width > 0) setShownChip({ width, size: chipSize })
  }, [chipSize])
  const [stripBounds, setStripBounds] = useState<LayoutRectangle | null>(null)
  const identityMetrics = seatIdentityMetrics(compact)
  const markArt = seatMarkArt(shape ?? shapeForSeat(seatNumber), compact)
  // why: a commander seat stacks its sword mark above its life and its grid below, centered, so the corners by − and + stay clear. A team zone keeps its heads' marks in its corners.
  const headMark = commanderSeat && !team
  const ringOverhang = headMark ? wakeRingOverhang(markArt).y : 0
  const headEdges = CONTENT_EDGES[contentRotation]
  const headTop = cornerOffset(
    Math.max(identityMetrics.edge, ringOverhang),
    headEdges.top,
    headEdges.right,
    contentInsets,
    screenEdges,
  )
  // why: the head mark sits on the head edge, below a pentagon centered there, with room for its grown ring on both sides.
  const headMarkTop =
    menuEdgeCenter === headEdges.top
      ? Math.max(
          headTop,
          menuClearance(contentRotation, menuCorner, menuEdgeCenter, pentagon).top +
            Math.max(identityMetrics.gap, ringOverhang),
        )
      : headTop
  const contentHigh = sidewaysContent ? cardSize.width : cardSize.height
  const identityRowHeight = useSeatIdentityRowHeight(compact)
  const trailingButtonSize = seatBagSize(compact)
  const stackGap = identityMetrics.gap + 2
  const markGap = headMark ? Math.max(stackGap, ringOverhang + RING_LIFE_GAP) : stackGap
  const bottomInset = contentInsets?.[CONTENT_BOTTOM_EDGE[contentRotation]] ?? 0
  // why: CommanderStrip sits at `footMin - pad` (spacing.xxs below its cells), so flooring at `bottomInset + pad` clears the home bar without doubling the default edge gap.
  const footMin = Math.max(identityMetrics.edge, bottomInset > 0 ? bottomInset + spacing.xxs : 0)
  // why: a commander seat's foot is one row sharing a bottom, the grid in the corner by −, the name centered, the bag by +, as deep as the deepest of them.
  const gridDepth = stripBounds ? (sidewaysContent ? stripBounds.width : stripBounds.height) : 0
  const footRow = Math.max(gridDepth, identityRowHeight, trailingButtonSize)
  const identityCorner = seatIdentityPlacement({
    rotation: contentRotation,
    cardSize,
    gap: identityMetrics.edge,
    insets: contentInsets,
    screenEdges,
    markHeight: markArt.height,
    buttonSize: trailingButtonSize,
  })
  const zoneRun = sidewaysContent ? cardSize.height : cardSize.width
  const gridAlong = stripBounds ? (sidewaysContent ? stripBounds.height : stripBounds.width) : 0
  // why: the total sits over the name, between the grid in one corner and the bag in the other, so it clears only the name unless it is wide enough to reach over the grid, as on a compact seat.
  const cornerReach = Math.max(
    Number(identityCorner.position.left ?? 0) + gridAlong,
    identityCorner.trailing.right + trailingButtonSize + identityMetrics.gap,
  )
  const textScale = Math.min(useWindowDimensions().fontScale, LIFE_MAX_FONT_SCALE)
  // why: the readout's ink at a font size, as drawn at `scale`: the total and OUT grow with the system text size up to LIFE_MAX_FONT_SCALE, while a lethal amount and its mark keep their size.
  const inkAt = (fontSize: number, scale = textScale): ReadoutInk =>
    !out
      ? lifeInk(fontSize * scale, shownDigits)
      : out.cause === "life"
        ? outInk({
            fontSize: fontSize * scale,
            digits: shownDigits,
            below: {
              fontSize: OUT_LABEL.fontSize * scale,
              lineHeight: OUT_LABEL.lineHeight * scale,
              marginTop: OUT_LABEL.marginTop * scale,
              chars: translate("board:lifeCard.outLabel").length,
            },
          })
        : outInk({
            fontSize: fontSize * scale,
            digits: shownDigits,
            below: {
              ...OUT_CAUSE,
              chars: formatNumber(out.amount).length,
              lead: causeGlyphShown ? OUT_CAUSE_GLYPH + OUT_CAUSE_GAP : 0,
            },
          })
  const uncappedLife = fontSizeFor(shownDigits)
  const teamGrid = !!team && gridDepth > 0
  const stacked = (headMark || teamGrid) && cardSize.width > 0
  const stackMark = headMark ? { height: markArt.height, gap: markGap } : { height: 0, gap: 0 }
  // why: the drawn ink grows linearly with the font, plus a fixed line under an out seat's total, so the largest font that fits solves that line.
  const inkPerPoint = (inkAt(200).height - inkAt(100).height) / 100
  const inkFixed = inkAt(100).height - 100 * inkPerPoint
  // why: the total gets whatever the mark, the gaps and what sits under it leave.
  const lifeOver = (underLife: number) => {
    const pairBottom = contentHigh - footMin - underLife - stackGap
    const lifeRoom = pairBottom - headMarkTop - stackMark.height - stackMark.gap
    // why: a seat reused by a smaller board first draws at its old card size, which can leave no room, and Android throws on a font of 0.
    const fits = stacked
      ? Math.max((lifeRoom - inkFixed) / inkPerPoint, LIFE_FONT_MIN)
      : Number.POSITIVE_INFINITY
    return { pairBottom, fontSize: Math.min(uncappedLife, fits) }
  }
  const overName = lifeOver((identityRowHeight + markArt.height) / 2)
  // why: measured at the size the total draws over the name, since a short seat's height cap can already keep it clear of the corners.
  const overGrid = inkAt(overName.fontSize).width / 2 + stackGap > zoneRun / 2 - cornerReach
  // why: a team zone centers its grid under the total, so the total always clears it. The strip starts its padding below `footMin`.
  const { pairBottom, fontSize: resolvedLifeFontSize } = teamGrid
    ? lifeOver(gridDepth - spacing.xxs)
    : overGrid
      ? lifeOver(footRow)
      : overName

  const [editorOpen, setEditorOpen] = useState(false)
  const calculator = !!playSystemRules(system).counter.calculator
  // why: while a counter sheet covers the card, the card's own controls leave touch, keyboard focus, and the accessibility tree; accessibilityViewIsModal only isolates on iOS.
  const [tableSheetOpen, setTableSheetOpen] = useState(false)
  const [sheetOwner, setSheetOwner] = useState<TeamSheetOwner>()
  const sheetFor = useCallback((owner: TeamSheetOwner, open: boolean) => {
    setTableSheetOpen(open)
    setSheetOwner(open ? owner : undefined)
  }, [])
  const zoneSheet = useCallback((open: boolean) => sheetFor("zone", open), [sheetFor])
  const [seatedPlayerId, setSeatedPlayerId] = useState(playerId)
  if (seatedPlayerId !== playerId) {
    setSeatedPlayerId(playerId)
    setPreview(0)
    setEditorOpen(false)
    setTableSheetOpen(false)
    setSheetOwner(undefined)
  }
  useEffect(() => {
    if (tableSheetOpen || editorOpen) onPlayStart?.()
  }, [editorOpen, onPlayStart, tableSheetOpen])
  const holdingDelta = useHoldingDelta(commanderDamage?.ownerPlayerId)
  const recentDelta = useRecentDelta(life, playerId, holdingDelta, 0)
  const announced = useRef({ life, playerId })
  useEffect(() => {
    const before = announced.current
    announced.current = { life, playerId }
    if (before.life === life || before.playerId !== playerId) return
    if (Platform.OS === "ios") {
      AccessibilityInfo.announceForAccessibility(
        translate("board:lifeCard.now", { identity, value: counterValueLabel(system, life) }),
      )
    }
  }, [identity, life, playerId, system])

  const ownershipLabel = ownership ? translate(`board:seat.ownership.${ownership}`) : undefined
  // why: LifeControls scales the total's target by the text size itself, so it takes the unscaled ink.
  const readoutInk = inkAt(resolvedLifeFontSize, 1)
  const drawnInk = inkAt(resolvedLifeFontSize)
  const stackedPlacement = stacked
    ? stackedReadoutPlacement({
        contentHigh,
        headMarkTop,
        markHeight: stackMark.height,
        markGap: stackMark.gap,
        pairBottom,
        inkHeight: drawnInk.height,
        inkY: drawnInk.y,
      })
    : undefined
  const markTop = stackedPlacement ? stackedPlacement.markTop : headMarkTop
  // why: a team total only moves up off its grid; one that already clears it stays put.
  const lifeShift = !stackedPlacement
    ? 0
    : team
      ? Math.min(stackedPlacement.lifeShift, 0)
      : stackedPlacement.lifeShift
  const lifeTop = contentHigh / 2 + lifeShift + drawnInk.y - drawnInk.height / 2
  // why: the name row is taller than its text, centered on a mark-high box, so that box is what rests on the shared bottom.
  const nameBottom = footMin - (identityRowHeight - markArt.height) / 2
  const trailingBottom = headMark ? footMin : identityCorner.trailing.bottom
  const turnChipShown = !dice?.view && !editorOpen && !tableSheetOpen && !diceCovers
  const lifeControlsShown = !tableSheetOpen && !diceCovers && ownership !== "unowned"
  const plantedOnly =
    !tableSheetOpen && !diceCovers && ownership === "unowned" && !!commanderDamage?.plantedAttack
  const calculatorButtonShown = calculator && lifeControlsShown && !editorOpen && !frozen
  // why: a commander seat shows its grid from the first turn.
  const commanderStripShown = commanderSeat && !tableSheetOpen && !diceCovers
  // why: read before the mark wakes, so a partner deck's marks don't change shape mid-tap.
  const deckCommanders = useSeatCommanders(commanderDamage?.deck)
  // why: a seat someone else holds keeps its own bag on its own device.
  const seatBag = ownership === "unowned" || frozen ? undefined : dice?.bag
  const rollChip = !team
    ? diceChips?.find(
        (chip): chip is Extract<DiceSeatChip, { kind: "roll" }> => chip.kind === "roll",
      )
    : undefined
  const onPressRollFallback = useCallback(() => {
    if (rollChip) dice?.onPressChip?.(rollChip)
  }, [dice, rollChip])
  const seatRoll: SeatRoll | undefined = rollChip
    ? {
        roll: rollChip.roll,
        history: rollChip.history?.length ? rollChip.history : [rollChip.roll],
        editable: ownership !== "unowned" && !frozen && (!!dice?.bag || !!dice?.onPressChip),
        onReroll: dice?.bag ? dice.bag.rollFor : onPressRollFallback,
        onClear: dice?.onClearRoll ?? onPressRollFallback,
      }
    : undefined
  const trailingReach =
    identityCorner.trailing.right +
    (seatBag ? trailingButtonSize + identityMetrics.gap : 0) +
    (calculatorButtonShown ? trailingButtonSize + identityMetrics.gap : 0)
  // why: the name centers under the total, clear of the grid in one foot corner and the bag and calculator in the other.
  const nameRun = Math.max(
    zoneRun -
      2 *
        (Math.max(Number(identityCorner.position.left ?? 0) + gridAlong, trailingReach) +
          identityMetrics.gap),
    0,
  )
  const rowCap = team
    ? undefined
    : headMark
      ? nameRun
      : calculatorButtonShown && typeof identityCorner.rowMaxWidth === "number"
        ? Math.max(identityCorner.rowMaxWidth - trailingButtonSize - identityMetrics.gap, 0)
        : identityCorner.rowMaxWidth
  const [sharedRowWidth, setSharedRowWidth] = useState(0)
  const teamRowBottom =
    bottomInset > 0
      ? footMin
      : seatIdentityBottomGap(identityMetrics.edge, bottomInset) + bottomInset
  const teamBagBottom = Math.max(
    bottomInset,
    teamRowBottom + (markArt.height - trailingButtonSize) / 2,
  )
  const chipTurn = !!turnChip && turnChipShown
  const chipUndo = !!undoPass && turnChipShown
  const chipPriority = !!priorityChip && turnChipShown && !chipTurn && !chipUndo
  const chipShown = chipTurn || chipUndo || chipPriority
  // why: with the pentagon centered on the card's top edge the seam carries a mode's control instead (seamPlan's chipCrowdedBySeam), so it never shows twice or not at all.
  const modeBeside =
    menuEdgeCenter === CONTENT_EDGES[contentRotation].top ? undefined : turnChip?.beside
  const headRight = Math.max(
    cornerOffset(identityMetrics.edge, headEdges.right, headEdges.top, contentInsets, screenEdges),
    menuCornerStep(pentagon, menuCorner, headEdges.top, headEdges.right, headTop),
  )
  const headLeftTop = cornerOffset(
    identityMetrics.edge,
    headEdges.top,
    headEdges.left,
    contentInsets,
    screenEdges,
  )
  const headLeft = Math.max(
    cornerOffset(identityMetrics.edge, headEdges.left, headEdges.top, contentInsets, screenEdges),
    menuCornerStep(pentagon, menuCorner, headEdges.top, headEdges.left, headLeftTop),
  )
  const headFirstLeft = stripBounds
    ? startPastGrid(
        {
          left: headLeft,
          top: headLeftTop,
          width: firstChipWidth,
          height: identityMetrics.icon,
        },
        boxForReader(stripBounds, cardSize, contentRotation),
      )
    : headLeft
  const teamFirstTop =
    menuEdgeCenter === headEdges.top
      ? Math.max(
          headTop,
          menuClearance(contentRotation, menuCorner, menuEdgeCenter, pentagon).top +
            identityMetrics.gap,
        )
      : headTop
  // why: a total that reaches this chip's spot sends the chip beside it, level with the − and +.
  const teamFirstAt =
    lifeTop < teamFirstTop + identityMetrics.icon + identityMetrics.gap
      ? { top: (contentHigh - identityMetrics.icon) / 2, right: zoneRun / 2 }
      : { top: teamFirstTop, right: 0 }
  const headRoom =
    cardSize.width > 0
      ? zoneRun -
        headRight -
        identityMetrics.gap -
        Math.max(
          identityMetrics.edge,
          menuCornerStep(pentagon, menuCorner, headEdges.top, headEdges.left, headTop),
          headMark ? zoneRun / 2 + markArt.width / 2 : 0,
          menuEdgeCenter === headEdges.top
            ? zoneRun / 2 +
                pentagonReach(pentagon, headEdges.right, { edge: headEdges.top, depth: headTop })
            : 0,
        )
      : Number.POSITIVE_INFINITY
  // why: a seat's turn chips take the head corner past its commander mark, stepping past a pentagon there. A team zone's heads hold both head corners, so there, or when even the smallest chip overflows it, the chips ride the identity row.
  const headOverflows = shownChip.size === "pass" && shownChipWidth > headRoom
  const headChip = chipShown && !team && headRoom >= HEAD_CHIP_MIN && !headOverflows
  const rowTurnChipShown = cornerMeasured && chipShown && !headChip
  const firstChipShown =
    cornerMeasured &&
    !tableSheetOpen &&
    hasVisibleDiceChips(diceChips) &&
    !!dice?.onPressChip &&
    !dice.view &&
    !editorOpen
  if (!rowTurnChipShown && turnChipWidth !== undefined) setTurnChipWidth(undefined)
  const teamRow = team
    ? centeredRow(zoneRun, identityMetrics.gap, [
        rowTurnChipShown ? (identityRowAt?.width ?? 0) : 0,
        commanderStripShown && stripBounds
          ? sidewaysContent
            ? stripBounds.height
            : stripBounds.width
          : 0,
        sharedRowWidth,
      ])
    : undefined
  const bagReserve = seatBag ? trailingButtonSize + identityMetrics.gap : 0
  // why: the row centers the chip with the grid and the shared counters between the heads' corner bags. The chip's own width stays out of this, so its size can't feed back into its room.
  const teamBagInset = Math.max(
    ...([headEdges.left, headEdges.right] as const).map((edge) =>
      cornerOffset(identityMetrics.gap, edge, headEdges.bottom, contentInsets, screenEdges),
    ),
  )
  const teamOpenRun =
    cardSize.width > 0
      ? [gridAlong, sharedRowWidth].reduce(
          (room, width) => (width > 0 ? room - width - identityMetrics.gap : room),
          zoneRun - 2 * (teamBagInset + trailingButtonSize),
        )
      : Number.POSITIVE_INFINITY
  // why: a teammate's own counters sit beside their bag, so the chip drops words to leave each corner one chip, unless the zone can't hold both.
  const cornersHold = !!team?.heads.some(
    ({ seat, roll }) =>
      !!roll ||
      !!seat?.held.length ||
      !!seat?.rules.counters.some(
        ({ id }) => (seat.counters[id] ?? 0) > 0 && !team.shared.includes(id),
      ),
  )
  const runBesideCounters = teamOpenRun - 2 * (TAPPABLE_CHIP_LENGTH + identityMetrics.gap)
  const teamChipRoom =
    cornersHold && runBesideCounters >= TEAM_CHIP_MIN ? runBesideCounters : teamOpenRun
  const chipRoom = headChip
    ? headRoom
    : team
      ? teamChipRoom
      : typeof rowCap === "number"
        ? headMark
          ? rowCap - identityMetrics.gap
          : rowCap - bagReserve - markArt.width - identityMetrics.gap * 2
        : Number.POSITIVE_INFINITY
  const chipMaxHeight = team && TEAM_CHIP_MAX_HEIGHT
  // why: on short seats the chip steps down (TurnChipSize) instead of running into the commander grid, the pentagon, or the bag.
  useEffect(() => {
    if (!chipShown) {
      setShownChip({ width: 0, size: "full" })
      setChipSize("full")
      return
    }
    if (shownChip.size === chipSize && shownChipWidth > chipRoom)
      setChipSize(chipSize === "full" ? "number" : "pass")
  }, [chipShown, shownChip.size, shownChipWidth, chipSize, chipRoom])
  const seatRun = Math.abs(contentRotation) === 90 ? cardSize.height : cardSize.width
  // why: a name cut to a few letters reads worse than none, so a commander seat whose grid and bag leave it too little room shows no name.
  const markOnly = headMark && seatRun > 0 && nameRun < MIN_NAME_ROOM
  const contentHeight = sidewaysContent ? cardSize.width : cardSize.height
  // why: Close takes the name's start, past any mark, or a centered name's middle, so the tap that opened the panel closes it.
  const pressName =
    onPressName && !team
      ? () =>
          onPressName(
            headMark
              ? { x: zoneRun / 2, y: contentHeight - nameBottom - identityRowHeight / 2 }
              : {
                  x:
                    Number(identityCorner.position.left ?? 0) + markArt.width + identityMetrics.gap,
                  y:
                    contentHeight -
                    Number(identityCorner.position.bottom ?? 0) -
                    markArt.height / 2,
                },
          )
      : undefined
  // why: the panel's Close lands on the name, which sits wrong until the card has measured.
  useEffect(() => {
    if (pressNameNow && contentHeight > 0) pressName?.()
  })
  const markFoil = foil && !!shape && isProMarkShape(shape)

  const turnChips = chipShown ? (
    <>
      {turnChip && chipTurn ? (
        <FadeOutSlot>
          <View pointerEvents="box-none" style={$chipWithMode}>
            <TurnChip
              state={turnChip}
              seatNumber={seatNumber}
              foreground={foreground}
              compact={compact}
              maxHeight={chipMaxHeight}
              size={chipSize}
            />
            {modeBeside}
          </View>
        </FadeOutSlot>
      ) : null}
      {undoPass && chipUndo ? (
        <UndoPassChip
          seatNumber={seatNumber}
          foreground={foreground}
          compact={compact}
          maxHeight={chipMaxHeight}
          onUndo={undoPass}
        />
      ) : null}
      {priorityChip && chipPriority ? (
        <PriorityChip
          state={priorityChip}
          seatNumber={seatNumber}
          foreground={foreground}
          compact={compact}
          maxHeight={chipMaxHeight}
          size={chipSize}
        />
      ) : null}
    </>
  ) : null

  useEffect(() => {
    if (frozen) {
      setEditorOpen(false)
    }
  }, [frozen])

  const outLabel = out && translate("board:lifeCard.out", { reason: out.reason })
  const lifeFontStyle: TextStyle = {
    fontSize: resolvedLifeFontSize,
    lineHeight: getLifeLineHeight(resolvedLifeFontSize),
  }
  const lifeTotal = (...style: StyleProp<TextStyle>[]) => (
    <Text
      testID={`life-total-seat-${seatNumber}`}
      text={shownLife}
      weight="bold"
      accessible
      accessibilityLabel={translate("board:counters.seatItem", {
        identity,
        label: counterValueLabel(system, life),
      })}
      accessibilityLiveRegion="polite"
      maxFontSizeMultiplier={LIFE_MAX_FONT_SCALE}
      numberOfLines={1}
      style={[themed($life), ...style, { color: foreground }]}
    />
  )

  const { viewRef: cardViewRef, onCardLayout } = useSeatAnchorTracker(
    `life-card-seat-${seatNumber}`,
  )
  const setCardRef = useCallback(
    (node: View | null) => {
      cardViewRef.current = node
      if (commanderDamage) anchors?.(flingKey.card(commanderDamage.ownerPlayerId))(node)
    },
    [anchors, cardViewRef, commanderDamage],
  )

  function measureCard(event: LayoutChangeEvent) {
    const { layout } = event.nativeEvent
    const { width, height } = layout
    onCardLayout(layout)
    setCardSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    )
  }

  return (
    <Animated.View
      testID={`life-card-seat-${seatNumber}`}
      accessibilityLabel={[ownershipLabel, outLabel]
        .filter((part): part is string => Boolean(part))
        .reduce(
          (label, part) => translate("board:counters.seatItem", { identity: label, label: part }),
          identity,
        )}
      ref={setCardRef}
      onLayout={measureCard}
      style={[
        themed($card),
        compact && themed($compactCard),
        ownership === "disabled" && themed($disabledCard),
        staleSince !== undefined && themed($staleCard),
        fillStyle,
        style,
        strike.recoil,
      ]}
    >
      {!team && shape && isProMarkShape(shape) && cardSize.height > 0 ? (
        <View
          testID={`pro-mark-watermark-seat-${seatNumber}`}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={proWatermarkPlacement(contentRotation, cardSize)}
        >
          <MarkArt
            shape={shape}
            color={foreground}
            size={(Math.abs(contentRotation) === 90 ? cardSize.width : cardSize.height) * 0.8}
          />
        </View>
      ) : null}
      <View
        pointerEvents={diceCovers ? "none" : "box-none"}
        accessibilityElementsHidden={tableSheetOpen || diceCovers}
        importantForAccessibility={tableSheetOpen || diceCovers ? "no-hide-descendants" : "auto"}
        style={themed($content)}
      >
        <View
          testID={`life-readout-seat-${seatNumber}`}
          pointerEvents="none"
          style={[themed($readout), lifeShift ? turned(lifeShift, contentRotation) : undefined]}
        >
          {out?.cause === "life" ? (
            <View style={[$outReadout, contentRotationStyle]}>
              {lifeTotal(lifeFontStyle)}
              <Text
                testID={`life-out-label-seat-${seatNumber}`}
                text={translate("board:lifeCard.outLabel")}
                weight="bold"
                accessible={false}
                maxFontSizeMultiplier={LIFE_MAX_FONT_SCALE}
                style={[themed($outLabel), { color: foreground }]}
              />
            </View>
          ) : out ? (
            <View style={[$outReadout, contentRotationStyle]}>
              {lifeTotal(lifeFontStyle)}
              <View testID={`life-out-cause-seat-${seatNumber}`} style={$outCause}>
                {out.cause === "counter" ? (
                  <TableGlyph id={out.counterId} size={OUT_CAUSE_GLYPH} color={foreground} />
                ) : out.attacker ? (
                  <PlayerMark
                    seatNumber={out.attacker.seatNumber}
                    shape={out.attacker.shape}
                    color={foreground}
                    insetSwordColor={color}
                    size={OUT_CAUSE_GLYPH}
                  />
                ) : null}
                <Text
                  testID={`life-out-amount-seat-${seatNumber}`}
                  text={out.amount}
                  weight="bold"
                  accessible={false}
                  maxFontSizeMultiplier={1}
                  numberOfLines={1}
                  style={[$outAmount, { color: foreground }]}
                />
              </View>
            </View>
          ) : (
            <View
              testID={`life-upright-seat-${seatNumber}`}
              style={[$outReadout, contentRotationStyle]}
            >
              {lifeTotal(lifeFontStyle)}
            </View>
          )}
        </View>
      </View>
      {out ? (
        <View
          testID={`life-eliminated-seat-${seatNumber}`}
          pointerEvents="none"
          style={[themed($eliminated), locked && !holdingDelta && $lockedOverlay]}
        />
      ) : null}
      {/* why: the − and + fade out as a sheet takes the card and back in after, but not when the board first draws. */}
      <LayoutAnimationConfig skipEntering>
        {lifeControlsShown || plantedOnly ? (
          <Animated.View
            entering={lifeFadeDuration ? FadeIn.duration(lifeFadeDuration) : undefined}
            exiting={lifeFadeDuration ? FadeOut.duration(lifeFadeDuration) : undefined}
            pointerEvents="box-none"
            style={[
              StyleSheet.absoluteFill,
              (out?.cause === "life" ||
                holdingDelta ||
                (!!commanderDamage?.plantedAttack && !locked)) &&
                $aboveOutOverlay,
            ]}
          >
            <LifeControls
              playerId={commanderDamage?.ownerPlayerId}
              playerName={displayName}
              seatNumber={seatNumber}
              contentInsets={contentInsets}
              cardSize={cardSize}
              disabled={disabled}
              lockedReason={locked ? outLabel : undefined}
              reducedMotion={reducedMotion}
              contrastCheckedForeground={foreground}
              compact={compact}
              contentRotation={contentRotation}
              system={system}
              recentDelta={recentDelta}
              pendingDelta={preview}
              lifeFontSize={resolvedLifeFontSize}
              lifeDigits={shownDigits}
              totalInk={
                lifeShift ? { ...readoutInk, y: readoutInk.y + lifeShift / textScale } : readoutInk
              }
              targetInk={commanderDamage?.armedInk}
              gridBounds={(commanderStripShown && stripBounds) || undefined}
              plantedAttack={commanderDamage?.plantedAttack}
              plantedOnly={plantedOnly}
              onChange={onChange}
              onPreview={showPreview}
              onOpenEditor={() => setEditorOpen(true)}
            />
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>
      {dice && diceCovers ? (
        <DiceSeatOverlay
          seatNumber={seatNumber}
          playerName={displayName}
          shape={shape}
          color={color}
          foreground={foreground}
          contentRotation={contentRotation}
          compact={compact}
          dice={dice}
        />
      ) : null}
      {commanderDamage && commanderStripShown ? (
        <CommanderStrip
          seatNumber={seatNumber}
          identity={identity}
          ownerPlayerId={commanderDamage.ownerPlayerId}
          players={commanderDamage.players ?? []}
          seats={commanderDamage.seats}
          incoming={commanderDamage.incoming}
          split={team ? undefined : commanderDamage.split}
          lethal={commanderDamage.lethal}
          foreground={foreground}
          contentRotation={contentRotation}
          contentInsets={contentInsets}
          compact={compact}
          from={team ? teamRow?.starts[1] : Number(identityCorner.position.left ?? 0)}
          lift={headMark || bottomInset > 0 ? footMin : undefined}
          onBoundsChange={setStripBounds}
          crowded={!!commanderDamage.plantedAttack}
          onPress={commanderDamage.onOpenTable}
        />
      ) : null}
      {cornerMeasured && !tableSheetOpen && !dice?.view ? (
        // why: switching an old game to another layout turns a mounted seat from sideways to upright, and the reused layer hid the identity on iOS; a fresh layer per rotation does not.
        <Animated.View
          key={contentRotation}
          entering={CORNER_LAYER_IN}
          testID={`life-corner-layer-seat-${seatNumber}`}
          pointerEvents="box-none"
          style={[
            themed($cornerLayer),
            identityCorner.layer,
            { transform: [{ rotate: `${contentRotation}deg` }] },
          ]}
        >
          {headMark ? (
            <CommanderMarks
              playerId={commanderDamage?.ownerPlayerId}
              seatNumber={seatNumber}
              playerName={displayName}
              shape={shape}
              ink={foreground}
              swordColor={color}
              compact={compact}
              foil={markFoil}
              names={deckCommanders.map(({ name }) => name)}
              partners={commanderDamage?.partners}
              who={commanderDamage?.who}
              style={[$headMark, { top: markTop }]}
            />
          ) : null}
          <Animated.View
            testID={`life-identity-row-seat-${seatNumber}`}
            pointerEvents="box-none"
            layout={cornerSlide}
            onLayout={({ nativeEvent: { layout } }) =>
              setIdentityRowAt((current) =>
                current?.x === layout.x && current.y === layout.y && current.width === layout.width
                  ? current
                  : { x: layout.x, y: layout.y, width: layout.width },
              )
            }
            style={[
              $cornerRow,
              {
                // why: the row has a fixed height centered on the trimmed mark, so a taller name, status, or chip centers on the mark instead of lifting it off the spot the commander exit mark takes.
                height: identityRowHeight,
                gap: identityMetrics.gap,
                left: teamRow ? teamRow.starts[0] : identityCorner.position.left,
                bottom:
                  (teamRow ? teamRowBottom : Number(identityCorner.position.bottom ?? 0)) -
                  (identityRowHeight - markArt.height) / 2,
                maxWidth: rowCap,
              },
              headMark && $centeredRow,
              headMark && {
                left: (zoneRun - nameRun) / 2,
                right: (zoneRun - nameRun) / 2,
                bottom: nameBottom,
              },
            ]}
          >
            {team ? null : (
              <View
                testID={`life-identity-seat-${seatNumber}`}
                pointerEvents="box-none"
                onLayout={({ nativeEvent: { layout } }) =>
                  setNameWidth((current) => (current === layout.width ? current : layout.width))
                }
                accessibilityElementsHidden={diceCovers}
                importantForAccessibility={diceCovers ? "no-hide-descendants" : "auto"}
                style={[
                  $cornerIdentity,
                  // why: the half-run cap, or the row less the bag, leaves the far corner to the seat's bag; without it the name runs to the row's limit.
                  {
                    maxWidth: headMark
                      ? nameRun
                      : bagReserve && typeof rowCap === "number"
                        ? Math.max(rowCap - bagReserve, 0)
                        : undefined,
                  },
                ]}
              >
                <View pointerEvents={pressName ? "box-none" : "none"}>
                  <SeatIdentity
                    seatNumber={seatNumber}
                    playerName={displayName}
                    shape={shape}
                    color={foreground}
                    compact={compact}
                    foil={markFoil}
                    staleSince={staleSince}
                    markOnly={markOnly}
                    renderMark={headMark ? () => null : undefined}
                    onPressName={pressName}
                    phoneHint={pressName ? phoneHint : undefined}
                    onPhone={onPhone}
                  />
                </View>
              </View>
            )}
            {rowTurnChipShown ? (
              <View
                ref={chipSlot}
                testID={`turn-row-chip-seat-${seatNumber}`}
                pointerEvents="box-none"
                onLayout={({ nativeEvent: { layout } }) => {
                  setShownChip({ width: layout.width, size: chipSize })
                  setTurnChipWidth((current) => (current === layout.width ? current : layout.width))
                }}
                style={$chipRow}
              >
                {turnChips}
              </View>
            ) : null}
          </Animated.View>
          {firstChipShown && diceChips && dice?.onPressChip ? (
            <View
              testID={`first-player-slot-seat-${seatNumber}`}
              pointerEvents="box-none"
              style={
                team
                  ? [$teamFirstChip, teamFirstAt]
                  : [$headFirstChip, { top: headLeftTop, left: headFirstLeft }]
              }
            >
              <DiceChips
                seatNumber={seatNumber}
                playerName={displayName}
                foreground={foreground}
                compact={compact}
                chips={diceChips}
                onPress={dice.onPressChip}
                onWidthChange={setFirstChipWidth}
                bloomCenterInRow={
                  cardSize.width > 0
                    ? {
                        x:
                          (sidewaysContent ? cardSize.height : cardSize.width) / 2 -
                          (team ? 0 : headFirstLeft),
                        y:
                          (sidewaysContent ? cardSize.width : cardSize.height) / 2 -
                          (team ? teamFirstAt.top : headLeftTop),
                      }
                    : undefined
                }
              />
            </View>
          ) : null}
          {headChip ? (
            <Animated.View
              ref={chipSlot}
              testID={`turn-corner-chip-seat-${seatNumber}`}
              pointerEvents="box-none"
              entering={lifeFadeDuration ? FadeIn.duration(HANDOFF_MS) : undefined}
              exiting={lifeFadeDuration ? FadeOut.duration(NAME_OUT_MS) : undefined}
              layout={cornerSlide}
              onLayout={({ nativeEvent: { layout } }) =>
                setShownChip({ width: layout.width, size: chipSize })
              }
              style={[$headChip, { top: headTop, right: headRight }]}
            >
              {turnChips}
            </Animated.View>
          ) : null}
          {calculatorButtonShown ? (
            <BoardPressable
              testID={`life-calculator-open-seat-${seatNumber}`}
              accessibilityRole="button"
              accessibilityLabel={translate("board:lifeCard.openCalculator", { identity })}
              hitSlop={12}
              onPress={() => setEditorOpen(true)}
              style={({ pressed }) => [
                $cornerButton,
                {
                  right: identityCorner.trailing.right,
                  bottom: trailingBottom,
                  width: trailingButtonSize,
                  height: trailingButtonSize,
                },
                pressed && { opacity: 0.72 },
              ]}
            >
              <CalculatorGlyph color={foreground} inkHeight={identityMetrics.icon} />
            </BoardPressable>
          ) : null}
        </Animated.View>
      ) : null}
      {(seatTable || seatBag || seatRoll) &&
      (!team || sheetOwner === undefined || sheetOwner === "zone") &&
      !diceCovers &&
      !editorOpen ? (
        <CounterChips
          key={playerId}
          seat={seatTable ?? DICE_ONLY_SEAT}
          dice={seatBag}
          roll={seatRoll}
          bagAt={
            teamRow
              ? {
                  right: zoneRun - teamRow.starts[2] - sharedRowWidth,
                  bottom: teamBagBottom,
                }
              : {
                  right:
                    identityCorner.trailing.right +
                    (calculatorButtonShown ? trailingButtonSize + identityMetrics.gap : 0),
                  bottom: trailingBottom,
                }
          }
          seatNumber={seatNumber}
          identity={identity}
          color={color}
          foreground={foreground}
          compact={compact}
          contentRotation={contentRotation}
          contentInsets={contentInsets}
          menuEdgeCenter={menuEdgeCenter}
          cardSize={cardSize}
          nameEnd={
            teamRow
              ? 0
              : identityRowEnd({
                  headMark,
                  gap: identityMetrics.gap,
                  identityRowAt,
                  nameWidth,
                  turnChip: { shown: rowTurnChipShown, width: turnChipWidth },
                })
          }
          bagless={!!team}
          onRowWidth={team ? setSharedRowWidth : undefined}
          onSheetOpenChange={team ? zoneSheet : setTableSheetOpen}
        />
      ) : null}
      {team && teamRow ? (
        <TeamCorners
          heads={team.heads}
          shared={team.shared}
          rotation={contentRotation}
          cardSize={cardSize}
          contentInsets={contentInsets}
          screenEdges={screenEdges}
          menuCorner={menuCorner}
          menuEdgeCenter={menuEdgeCenter}
          compact={compact}
          row={{ start: teamRow.start, end: teamRow.end, bottom: teamBagBottom }}
          middle={[
            { top: lifeTop, width: drawnInk.width },
            ...(firstChipShown ? [{ top: teamFirstAt.top, width: firstChipWidth }] : []),
          ]}
          namesHidden={tableSheetOpen || diceCovers}
          countersShown={!diceCovers && !editorOpen}
          sheetOwner={sheetOwner}
          onSheetFor={sheetFor}
        />
      ) : null}
      {editorOpen && calculator ? (
        <LifeCalculator
          playerId={playerId}
          seatNumber={seatNumber}
          playerName={displayName}
          life={life}
          system={system}
          color={color}
          rotation={contentRotation}
          cardWidth={cardSize.width}
          cardHeight={cardSize.height}
          contentInsets={clearOfCutout(contentInsets)}
          menuCorner={menuCorner}
          menuEdgeCenter={menuEdgeCenter}
          onChange={onChange}
          onClose={() => setEditorOpen(false)}
        />
      ) : editorOpen ? (
        <LifeEditor
          seatNumber={seatNumber}
          playerName={displayName}
          life={life}
          sourceFontSize={resolvedLifeFontSize}
          system={system}
          color={color}
          rotation={contentRotation}
          boardRotation={boardRotation}
          cardWidth={cardSize.width}
          cardHeight={cardSize.height}
          contentInsets={clearOfCutout(contentInsets)}
          menuCorner={menuCorner}
          menuEdgeCenter={menuEdgeCenter}
          onChange={onChange}
          onClose={() => setEditorOpen(false)}
        />
      ) : null}
      <Animated.View pointerEvents="none" style={strike.flash} />
    </Animated.View>
  )
}, structurallyEqual)

export function identityRowEnd(input: {
  headMark: boolean
  gap: number
  identityRowAt?: { x: number; width: number }
  nameWidth?: number
  turnChip?: { shown: boolean; width?: number }
}): number | undefined {
  const { headMark, gap, identityRowAt, nameWidth, turnChip } = input
  if (!identityRowAt) return undefined
  const awaitingMeasure =
    nameWidth === undefined || (turnChip?.shown && turnChip.width === undefined)
  if (awaitingMeasure) return identityRowAt.x + identityRowAt.width
  const widths = [
    nameWidth,
    ...(turnChip?.shown && turnChip.width !== undefined ? [turnChip.width] : []),
  ]
  const contentWidth =
    widths.reduce((total, width) => total + width, 0) + gap * Math.max(widths.length - 1, 0)
  const endInRow = headMark
    ? (identityRowAt.width + contentWidth) / 2
    : Math.max(identityRowAt.width, contentWidth)
  return identityRowAt.x + endInRow
}

/** why: a view's measured width depends on which part of a pixel it starts at, so a start between pixels, set from that width, can flip the two back and forth forever. */
export function centeredRow(run: number, gap: number, widths: readonly number[]) {
  const shown = widths.filter((width) => width > 0)
  const total = shown.reduce((sum, width) => sum + width, 0) + gap * Math.max(shown.length - 1, 0)
  const start = (run - total) / 2
  let at = start
  const starts = widths.map((width) => {
    const here = PixelRatio.roundToNearestPixel(at)
    if (width > 0) at += width + gap
    return here
  })
  return { start, end: start + total, starts }
}

const CONTROLS_FADE_MS = 300

const $card: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  overflow: "hidden",
  padding: spacing.xs,
  borderWidth: 0,
  borderRadius: seatCardRadius(),
})

const $content: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  alignItems: "center",
  zIndex: 1,
})

const $readout: ThemedStyle<ViewStyle> = () => ({
  ...StyleSheet.absoluteFill,
  alignItems: "center",
  justifyContent: "center",
})

const $compactCard: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.xxs,
  borderRadius: seatCardRadius(true),
})

const $life: ThemedStyle<TextStyle> = () => ({
  width: "100%",
  textAlign: "center",
  fontVariant: ["tabular-nums"],
})

const $cornerLayer: ThemedStyle<ViewStyle> = () => ({
  ...StyleSheet.absoluteFill,
  zIndex: 10,
})

const $cornerRow: ViewStyle = { position: "absolute", flexDirection: "row", alignItems: "center" }
const $centeredRow: ViewStyle = { justifyContent: "center" }
const $chipWithMode: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6 }
const $chipRow: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $headChip: ViewStyle = { ...$chipRow, position: "absolute" }
const $headFirstChip: ViewStyle = { ...$chipRow, position: "absolute" }
const $teamFirstChip: ViewStyle = { position: "absolute", left: 0, alignItems: "center" }
// why: below this the head corner beside a commander grid can't hold even a stepped-down clock chip.
const HEAD_CHIP_MIN = 72
// why: a pass-only chip, the next player's mark beside its chevron, is this wide.
const TEAM_CHIP_MIN = 58
const RING_LIFE_GAP = 2
const $cornerIdentity: ViewStyle = { flexShrink: 1, minWidth: 0 }
const $cornerButton: ViewStyle = {
  position: "absolute",
  alignItems: "center",
  justifyContent: "center",
  opacity: 0.6,
}

const CONTENT_LEFT_EDGE = {
  0: "left",
  180: "right",
  90: "top",
  [-90]: "bottom",
} as const

const CONTENT_RIGHT_EDGE = {
  0: "right",
  180: "left",
  90: "bottom",
  [-90]: "top",
} as const

const CONTENT_TOP_EDGE = { 0: "top", 180: "bottom", 90: "right", [-90]: "left" } as const

/** why: the total centers on the card, level with the − and + beside it, and moves off that line only to clear the mark above or what sits below. */
export function stackedReadoutPlacement(input: {
  contentHigh: number
  headMarkTop: number
  markHeight: number
  markGap: number
  pairBottom: number
  inkHeight: number
  inkY: number
}) {
  const { contentHigh, headMarkTop, markHeight, markGap, pairBottom, inkHeight, inkY } = input
  const inkTop = Math.max(
    headMarkTop + markHeight + markGap,
    Math.min((contentHigh - inkHeight) / 2, pairBottom - inkHeight),
  )
  return {
    inkTop,
    markTop: inkTop - markGap - markHeight,
    lifeShift: inkTop - (contentHigh / 2 + inkY - inkHeight / 2),
  }
}

/** why: a shift down the seat's upright frame, turned with its content onto the card. */
function turned(y: number, rotation: LifeCardContentRotation): ViewStyle {
  const turn = (rotation * Math.PI) / 180
  return {
    transform: [
      { translateX: -y * Math.round(Math.sin(turn)) },
      { translateY: y * Math.round(Math.cos(turn)) },
    ],
  }
}

export function proWatermarkPlacement(
  rotation: LifeCardContentRotation,
  cardSize: { width: number; height: number },
): ViewStyle {
  const size = (Math.abs(rotation) === 90 ? cardSize.width : cardSize.height) * 0.8
  return {
    position: "absolute",
    width: size,
    height: size,
    opacity: 0.11,
    [CONTENT_TOP_EDGE[rotation]]: -size * 0.22,
    [CONTENT_RIGHT_EDGE[rotation]]: -size * 0.33,
    transform: [{ rotate: `${rotation}deg` }],
  }
}

const MIN_NAME_ROOM = 48

// why: insets give a notch's depth but not its width; a tucked name stops short of a Dynamic Island sized cutout.
export const CUTOUT_HALF_WIDTH = 64

const CONTENT_BOTTOM_EDGE = {
  0: "bottom",
  180: "top",
  90: "left",
  [-90]: "right",
} as const

/** why: the layer swaps its sides before turning sideways; turned as is, the identity pokes past the card. */
export function seatIdentityPlacement({
  rotation,
  cardSize,
  gap,
  insets,
  screenEdges,
  markHeight,
  buttonSize,
}: {
  rotation: LifeCardContentRotation
  cardSize: { width: number; height: number }
  gap: number
  markHeight: number
  buttonSize: number
  insets?: LifeCardContentInsets
  screenEdges?: LifeCardScreenEdges
}) {
  const { width, height } = cardSize
  const sideways = Math.abs(rotation) === 90
  const bottomEdge = CONTENT_BOTTOM_EDGE[rotation]
  const leftEdge = CONTENT_LEFT_EDGE[rotation]
  const rightEdge = CONTENT_RIGHT_EDGE[rotation]
  const spansScreenEdge = !!screenEdges?.[leftEdge] && !!screenEdges[rightEdge]
  const reachesMidEdge =
    !!screenEdges?.[bottomEdge] && (!screenEdges[leftEdge] || !screenEdges[rightEdge])
  const inset = insets?.[bottomEdge] ?? 0
  const contentHeight = sideways ? width : height
  const raised = seatIdentityBottomGap(gap, inset) + inset
  // why: a mid-edge notch or home indicator truncates the name, so the pair rises past it; on a short card that lands the mark on the − and + glyphs, so it tucks instead.
  const roomAboveCutout = raised + markHeight <= contentHeight / 2 - LIFE_GLYPH_LINE_HEIGHT / 2
  const underCutout = spansScreenEdge && inset > 0
  const cutoutAtMiddle =
    (underCutout || (reachesMidEdge && inset > SCREEN_CORNER_CLEARANCE)) && roomAboveCutout
  const left = cornerOffset(gap, leftEdge, bottomEdge, insets, screenEdges)
  const bottom = cutoutAtMiddle
    ? raised
    : cornerOffset(gap, bottomEdge, leftEdge, insets, screenEdges)
  // why: the outside corner opposite the name holds the seat's bag and calculator, centered on the identity row; when their own corner sits deeper, they center on a row placed there instead.
  const trailing = {
    right: cornerOffset(gap, rightEdge, bottomEdge, insets, screenEdges),
    bottom:
      Math.max(bottom, cornerOffset(gap, bottomEdge, rightEdge, insets, screenEdges)) +
      (markHeight - buttonSize) / 2,
  }
  const run = sideways ? height : width
  const layer: ViewStyle | undefined = sideways
    ? {
        width: height,
        height: width,
        left: (width - height) / 2,
        top: (height - width) / 2,
        right: undefined,
        bottom: undefined,
      }
    : undefined
  const tucked = underCutout && !cutoutAtMiddle
  const position: ViewStyle = {
    left,
    bottom,
    maxWidth: run
      ? Math.max(run / 2 - left - gap - (tucked ? CUTOUT_HALF_WIDTH : 0), 0)
      : undefined,
  }
  const farCutout =
    insets?.cutout?.edge === rightEdge && insets.cutout.side === bottomEdge
      ? insets.cutout.size - CUTOUT_ENDS_INSIDE_INSET
      : 0
  const farTab = cornerStep(insets?.tabCorners ?? [], rightEdge, bottomEdge)
  // why: dice chips trail the name past the half-run line, except beside a tucked name, where they'd reach the cutout; name and chips stop short of a far-end first-player tab.
  const rowMaxWidth =
    run && !tucked
      ? Math.max(run - left - Math.max(left, farCutout, farTab && gap + farTab), 0)
      : position.maxWidth
  return { layer, position, rowMaxWidth, trailing }
}

const $eliminated: ThemedStyle<ViewStyle> = ({ colors }) => ({
  ...StyleSheet.absoluteFill,
  zIndex: 2,
  backgroundColor: colors.board.background,
  opacity: 0.6,
})

const $lockedOverlay: ViewStyle = { zIndex: 9 }

const $aboveOutOverlay: ViewStyle = { zIndex: 3 }

const $outReadout: ViewStyle = { width: "100%", alignItems: "center" }

const $outCause: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: OUT_CAUSE_GAP,
  height: OUT_CAUSE.lineHeight,
  marginTop: OUT_CAUSE.marginTop,
}

const $outAmount: TextStyle = {
  fontSize: OUT_CAUSE.fontSize,
  lineHeight: OUT_CAUSE.lineHeight,
  fontVariant: ["tabular-nums"],
}

const $outLabel: ThemedStyle<TextStyle> = () => ({
  ...OUT_LABEL,
  letterSpacing: 2,
  textTransform: "uppercase",
})

const $disabledCard: ThemedStyle<ViewStyle> = () => ({ opacity: 0.72 })
const $staleCard: ThemedStyle<ViewStyle> = () => ({ opacity: 0.5 })

const $headMark: ViewStyle = { position: "absolute", left: 0, right: 0 }
