import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import type {
  LayoutChangeEvent,
  LayoutRectangle,
  StyleProp,
  TextStyle,
  ViewStyle,
} from "react-native"
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native"
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated"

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
import { COMMANDER_BEATS } from "./commanderBeats"
import {
  ATTACK_SHADE,
  sideRoom,
  CommanderDamageCardControls,
  shadowReached,
  CommanderTakeoverBackdrop,
  SHADOW_INK,
  TAKEOVER_LAYERS,
  useCommanderTakeover,
  type ArmedCommander,
  type CommanderAttacker,
  type CommanderDamageCardMode,
  attackerLifeSlot,
} from "./CommanderDamageCardControls"
import {
  commanderTakeover,
  lifeInk,
  OUT_CAUSE,
  OUT_CAUSE_GAP,
  OUT_CAUSE_GLYPH,
  OUT_LABEL,
  outInk,
  type CommanderBoardSeat,
  type CommanderFacing,
  type CommanderReach,
} from "./commanderDamageLayout"
import { useCommanderFlights } from "./CommanderFlights"
import { CommanderStrip } from "./CommanderStrip"
import {
  CounterChips,
  DICE_ONLY_SEAT,
  seatBagSize,
  TableGlyph,
  type SeatTable,
} from "./CounterChips"
import { DiceChips } from "./DiceChips"
import { diceCoversSeat, DiceSeatOverlay, type LifeCardDice } from "./DiceSeatOverlay"
import { CalculatorGlyph, LifeCalculator } from "./LifeCalculator"
import { LifeControls, useRecentDelta } from "./LifeControls"
import { LifeEditor } from "./LifeEditor"
import { menuCornerStep, MenuPentagonContext, pentagonReach } from "./menuPentagon"
import {
  seatCardRadius,
  COMPACT_LIFE_FONT_SIZE,
  COMPACT_LIFE_TARGET_SIZE,
  getLifeFontSizeThatFits,
  getLifeLineHeight,
  getLifeTargetTextSpace,
  LIFE_FONT_SIZE,
  LIFE_MAX_FONT_SCALE,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_TARGET_SIZE,
  clearOfCutout,
  cornerOffset,
  cornerStep,
  useCornerSlide,
  CUTOUT_ENDS_INSIDE_INSET,
  HANDOFF_MS,
  NAME_OUT_MS,
  type LifeCardContentInsets,
  type LifeCardEdge,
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
import { SeatSword } from "./SeatSword"
import { TeamCorners, type TeamHead, type TeamSheetOwner } from "./TeamZone"
import { Text } from "./Text"
import { FadeOutSlot, PriorityChip, TurnChip, UndoPassChip, type TurnChipSize } from "./TurnChip"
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
  armedPlayerId?: PlayerId | null
  onPressSword?: () => void
  attackerName?: string
  attacker?: CommanderAttacker
  commanders?: readonly ArmedCommander[]
  onPower?: (power: number, index: number) => void
  facing?: CommanderFacing
  reach?: CommanderReach
  /** why: what the next hit deals per commander, and in all. */
  steps?: readonly number[]
  dealt?: number
  /** why: each of this attack's hits on this seat, oldest first. */
  hits?: readonly number[]
  takeBack?: number
  /** why: how much of this attack's damage the defender's life already shows, so its readout can name the life it started from. */
  applied?: number
  onSit?: (slot: number) => void
  onHit?: () => void
  onUndo?: () => void
  armBar?: { stagedTargets: number; onSend: () => void }
  /** why: tapping the seat's grid opens its commander damage table, which the board draws over the seat with Close on the grid. */
  onOpenTable?: (grid: { x: number; y: number }) => void
}

export type LifeCardOut = { reason: string } & (
  | { cause: "life" }
  | { cause: "commanderDamage"; amount: number; attacker?: CommanderAttacker }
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
  lifeStep?: number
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
  lifeStep,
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
  const { themed } = useAppTheme()
  const pentagon = useContext(MenuPentagonContext)
  const fillStyle = useSeatFill(color, playerId)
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
  const beats = COMMANDER_BEATS
  const lifeFadeDuration = motionDuration(reducedMotion, beats.tuck)
  // why: after an attack the life waits in its corner while the blades fly home and fold into the mark, then grows back last.
  const lifeReturnsAfter = lifeFadeDuration ? beats.flood + beats.fan : 0
  const locked = !!out && out.cause !== "life"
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
  const armedCommanderId = commanderDamage?.armedPlayerId
  const attacked =
    !!commanderDamage && !!armedCommanderId && armedCommanderId !== commanderDamage.ownerPlayerId
  // why: a seat already out sits an attack out; one knocked out during it stays a target so the lethal hit can be undone.
  const [outWhenArmed, setOutWhenArmed] = useState(() => (out ? armedCommanderId : undefined))
  const [armedSeen, setArmedSeen] = useState(armedCommanderId)
  if (armedSeen !== armedCommanderId) {
    setArmedSeen(armedCommanderId)
    setOutWhenArmed(out ? armedCommanderId : undefined)
  }
  const sittingOut = attacked && outWhenArmed === armedCommanderId
  const defending = attacked && !sittingOut
  const armedCommanders = commanderDamage?.commanders ?? [
    { power: 1, total: (armedCommanderId && commanderDamage?.incoming[armedCommanderId]) || 0 },
  ]
  const causeGlyphShown =
    out?.cause === "counter" || !!(out?.cause === "commanderDamage" && out.attacker)
  const incoming = armedCommanders.reduce((sum, { landed = 0 }) => sum + landed, 0)
  // why: a connected attack holds its hits until it is sent, so the defender's total already counts them down as they land.
  const held = defending && commanderDamage ? incoming - (commanderDamage.applied ?? 0) : 0
  const shownLife = life + preview - held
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
  const resolvedLifeFontSize = fontSizeFor(shownDigits)
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 })
  const sidewaysContent = Math.abs(contentRotation) === 90
  // why: a sideways corner layer is sized from the card, so laid out before the card measures, the row's corner slide carries the name across the seat into place.
  const cornerMeasured = !sidewaysContent || cardSize.width > 0
  const [identityRowAt, setIdentityRowAt] = useState<{ x: number; y: number; width: number }>()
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
  const recentDelta = useRecentDelta(life, playerId)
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
  const readoutInk = !out
    ? lifeInk(resolvedLifeFontSize, shownDigits)
    : out.cause === "life"
      ? outInk({
          fontSize: resolvedLifeFontSize,
          digits: shownDigits,
          below: { ...OUT_LABEL, chars: translate("board:lifeCard.outLabel").length },
        })
      : outInk({
          fontSize: resolvedLifeFontSize,
          digits: shownDigits,
          below: {
            ...OUT_CAUSE,
            chars: formatNumber(out.amount).length,
            lead: causeGlyphShown ? OUT_CAUSE_GLYPH + OUT_CAUSE_GAP : 0,
          },
        })
  const takeover =
    defending && cardSize.width > 0
      ? commanderTakeover({
          card: cardSize,
          rotation: contentRotation,
          lifeFontSize: resolvedLifeFontSize,
          ink: readoutInk,
          reach: commanderDamage?.reach,
          side: sideRoom(compact),
        })
      : undefined
  const floodedBy = useCommanderTakeover(takeover, {
    id: armedCommanderId,
    color: commanderDamage?.attacker?.color,
  })
  const trailingButtonSize = seatBagSize(compact)
  const identityMetrics = seatIdentityMetrics(compact)
  const markArt = seatMarkArt(shape ?? shapeForSeat(seatNumber), compact)
  const identityRowHeight = useSeatIdentityRowHeight(compact)
  const identityCorner = seatIdentityPlacement({
    rotation: contentRotation,
    cardSize,
    gap: identityMetrics.edge,
    insets: contentInsets,
    screenEdges,
    markHeight: markArt.height,
    buttonSize: trailingButtonSize,
  })
  // why: an attacker's total shrinks into the head corner, clear of its power boxes, and grows back after, one number throughout, turning regular weight once it lands.
  const lifeSlot =
    commanderSeat && cardSize.width > 0
      ? attackerLifeSlot({
          space: sidewaysContent ? { width: cardSize.height, height: cardSize.width } : cardSize,
          digits: shownDigits,
          compact,
          gap: identityMetrics.edge,
          menu: menuCornerStep(
            pentagon,
            menuCorner,
            CONTENT_TOP_EDGE[contentRotation],
            CONTENT_LEFT_EDGE[contentRotation],
            identityMetrics.edge,
          ),
          foot: team
            ? {
                y:
                  (sidewaysContent ? cardSize.width : cardSize.height) / 2 -
                  Number(identityCorner.position.bottom ?? 0) -
                  markArt.height / 2,
                beside: identityMetrics.icon / 2 + identityMetrics.gap,
              }
            : undefined,
        })
      : undefined
  // why: the attacker's power boxes sit between its life in the head corner, or a pentagon on its head edge, and its name row at the foot.
  const attackerBands = lifeSlot
    ? {
        head: Math.max(
          lifeSlot.band,
          menuClearance(contentRotation, menuCorner, menuEdgeCenter, pentagon).top,
        ),
        foot: Number(identityCorner.position.bottom ?? 0) + markArt.height,
      }
    : undefined
  // why: an attacker typing a power hides its own life total, which sits where the in-card keypad opens. A new attack starts with it shown.
  const [powerEditing, setPowerEditing] = useState(false)
  if (powerEditing && armedCommanderId !== commanderDamage?.ownerPlayerId) setPowerEditing(false)
  const commanderCardMode: CommanderDamageCardMode | undefined =
    commanderDamage && armedCommanderId === commanderDamage.ownerPlayerId
      ? {
          kind: "source",
          playerName: displayName,
          submit: commanderDamage.armBar?.stagedTargets ? "send" : "done",
          mark: { color, shape, seatNumber },
          commanders: armedCommanders,
          onSit: commanderDamage.onSit ?? (() => {}),
          onPower: commanderDamage.onPower ?? (() => {}),
          onEditing: setPowerEditing,
          bands: attackerBands,
          onSubmit: commanderDamage.armBar?.onSend ?? commanderDamage.onPressSword ?? (() => {}),
        }
      : commanderDamage && defending
        ? {
            kind: "target",
            attackerName:
              commanderDamage.attackerName ?? translate("board:commander.unknownAttacker"),
            attacker: commanderDamage.attacker,
            commanders: armedCommanders,
            lethal: commanderDamage.lethal,
            life: life - held,
            facing: commanderDamage.facing ?? {},
            takeover,
            wave: floodedBy.wave,
            steps: commanderDamage.steps ?? [],
            dealt: commanderDamage.dealt ?? 0,
            hits: commanderDamage.hits ?? [],
            takeBack: commanderDamage.takeBack ?? 0,
            onHit: commanderDamage.onHit ?? (() => {}),
            onUndo: commanderDamage.onUndo ?? (() => {}),
          }
        : undefined
  // why: a defender's ring and badges stay while the shadow drains, so they fade out as its edge passes the disc, mirroring how they came in.
  const lastTarget = useRef<CommanderDamageCardMode>(undefined)
  useEffect(() => {
    if (commanderCardMode)
      lastTarget.current = commanderCardMode.kind === "target" ? commanderCardMode : undefined
  })
  const shownCardMode = commanderCardMode ?? (floodedBy.takeover ? lastTarget.current : undefined)
  const attackerSide = commanderCardMode?.kind === "source"
  const commanderCovers = !!commanderCardMode && (!takeover || floodedBy.covered)
  const turnChipShown =
    !dice?.view &&
    !editorOpen &&
    !tableSheetOpen &&
    !commanderCovers &&
    !diceCovers &&
    !attackerSide
  const shownFlood = floodedBy.takeover?.flood
  // why: the strip keeps the attack's look until the flood has drained off it.
  const stripAttackerId = defending ? armedCommanderId : floodedBy.attacker?.id
  const stripAttack = stripAttackerId
    ? {
        attackerId: stripAttackerId,
        wave: floodedBy.takeover ? floodedBy.wave : undefined,
        flood: shownFlood,
      }
    : undefined
  // why: a connected game holds hits until the attacker sends them, so the lit totals read the attack's own running totals, one per partner, to move with each tap.
  const stripIncoming =
    defending && armedCommanderId && commanderDamage
      ? {
          ...commanderDamage.incoming,
          [armedCommanderId]: Math.max(...armedCommanders.map(({ total }) => total)),
        }
      : undefined
  const stripSplit = team
    ? undefined
    : defending && armedCommanderId && commanderDamage
      ? { ...commanderDamage.split, [armedCommanderId]: armedCommanders.map(({ total }) => total) }
      : commanderDamage?.split
  const readoutFit = floodedBy.takeover?.fit ?? 1
  const fitFlood = readoutFit < 1 ? shownFlood : undefined
  const fitWave = floodedBy.wave
  const readoutFitStyle = useAnimatedStyle(() => {
    if (readoutFit >= 1) return { transform: [{ scale: 1 }] }
    const reached = fitFlood
      ? shadowReached(fitFlood, fitWave.value, fitFlood.discGap)
      : fitWave.value
    return { transform: [{ scale: 1 + (readoutFit - 1) * reached }] }
  })
  const toSlot = attackerSide && !!lifeSlot
  // why: after an attack the life stays tucked, then returns, and the grid and life buttons come back only once it has landed.
  const [lifeAway, setLifeAway] = useState<"tucked" | "returning" | null>(null)
  if (toSlot && lifeAway !== "tucked") setLifeAway("tucked")
  useEffect(() => {
    if (toSlot || !lifeAway) return
    const next = setTimeout(
      () => setLifeAway(lifeAway === "tucked" ? "returning" : null),
      lifeAway === "tucked" ? lifeReturnsAfter : lifeFadeDuration,
    )
    return () => clearTimeout(next)
  }, [toSlot, lifeAway, lifeReturnsAfter, lifeFadeDuration])
  const inSlot = toSlot || lifeAway === "tucked"
  const [lifeInSlot, setLifeInSlot] = useState(false)
  if (lifeInSlot && !inSlot) setLifeInSlot(false)
  useEffect(() => {
    if (!toSlot) return
    const landed = setTimeout(() => setLifeInSlot(true), lifeFadeDuration)
    return () => clearTimeout(landed)
  }, [toSlot, lifeFadeDuration])
  const lifeLanded = inSlot && (lifeInSlot || !lifeFadeDuration)
  const slotPose =
    inSlot && lifeSlot
      ? {
          ...turnedOffset(lifeSlot, contentRotation),
          scale: lifeSlot.fontSize / resolvedLifeFontSize,
        }
      : { x: 0, y: 0, scale: 1 }
  const slotStyle = useAnimatedStyle(() => {
    if (!lifeSlot) return {}
    const timing = { duration: lifeFadeDuration, easing: Easing.out(Easing.cubic) }
    return {
      transform: [
        { translateX: withTiming(slotPose.x, timing) },
        { translateY: withTiming(slotPose.y, timing) },
        { scale: withTiming(slotPose.scale, timing) },
      ],
    }
  })
  // why: Reanimated applies a style a frame after the commit that mounts the power boxes, so with reduced motion the total takes its slot in that same commit.
  const slotAt = {
    transform: [{ translateX: slotPose.x }, { translateY: slotPose.y }, { scale: slotPose.scale }],
  }
  // why: while a seat attacks or defends, its mark and name show who it is and take no touches; the row stays open for the attacker's check.
  const cornerTouches = commanderCardMode ? "none" : "box-none"
  const knock = useSharedValue(0)
  const defenderTotal =
    commanderCardMode?.kind === "target"
      ? commanderCardMode.commanders.reduce((sum, { total }) => sum + total, 0)
      : undefined
  const knockFacing = commanderCardMode?.kind === "target" ? commanderCardMode.facing : undefined
  const lastDefenderTotal = useRef(defenderTotal)
  useEffect(() => {
    const previous = lastDefenderTotal.current
    lastDefenderTotal.current = defenderTotal
    if (defenderTotal === undefined || previous === undefined || defenderTotal <= previous) return
    if (reducedMotion !== false) return
    knock.value = withSequence(
      withTiming(1, { duration: 95 }),
      withTiming(-0.25, { duration: 130 }),
      withTiming(0, { duration: 155 }),
    )
  }, [defenderTotal, knock, reducedMotion])
  const facingX = knockFacing?.x === "left" ? 1 : knockFacing?.x === "right" ? -1 : 0
  const facingY = knockFacing?.y === "top" ? 1 : knockFacing?.y === "bottom" ? -1 : 0
  const knockDirection = takeover?.knock ?? {
    x: facingX && facingY ? facingX / Math.SQRT2 : facingX,
    y: facingX && facingY ? facingY / Math.SQRT2 : facingY,
  }
  const knockStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: knock.value * knockDirection.x * KNOCKBACK },
      { translateY: knock.value * knockDirection.y * KNOCKBACK },
    ],
  }))
  const lifeControlsShown =
    !commanderCovers &&
    !lifeAway &&
    !sittingOut &&
    !tableSheetOpen &&
    !diceCovers &&
    ownership !== "unowned"
  const calculatorButtonShown = calculator && lifeControlsShown && !editorOpen && !frozen
  // why: a commander seat shows its grid from the first turn. A defender keeps it through an attack, with the attacker's total lit, instead of moving the damage onto the card. The attacker's own grid steps aside for its power boxes until its life is back from its corner.
  const commanderStripShown =
    commanderSeat && !lifeAway && (!commanderCovers || defending) && !tableSheetOpen && !diceCovers
  // why: a seat someone else holds keeps its own bag on its own device.
  const seatBag = ownership === "unowned" || frozen ? undefined : dice?.bag
  const rowCap = team
    ? undefined
    : calculatorButtonShown && typeof identityCorner.rowMaxWidth === "number"
      ? Math.max(identityCorner.rowMaxWidth - trailingButtonSize - identityMetrics.gap, 0)
      : identityCorner.rowMaxWidth
  const [sharedRowWidth, setSharedRowWidth] = useState(0)
  const zoneRun = sidewaysContent ? cardSize.height : cardSize.width
  // why: during an attack the attacker's controls and the defender's disc lay out around a corner grid, so a team's grid leaves the centered row for its corner until the attack has drained.
  const gridCentered = !!team && !shownCardMode
  const teamRow = team
    ? centeredRow(zoneRun, identityMetrics.gap, [
        diceChips?.length ? (identityRowAt?.width ?? 0) : 0,
        gridCentered && commanderStripShown && stripBounds
          ? sidewaysContent
            ? stripBounds.height
            : stripBounds.width
          : 0,
        sharedRowWidth,
      ])
    : undefined
  const bottomInset = contentInsets?.[CONTENT_BOTTOM_EDGE[contentRotation]] ?? 0
  const teamRowBottom = seatIdentityBottomGap(identityMetrics.edge, bottomInset) + bottomInset
  const teamBagBottom = teamRowBottom + (markArt.height - trailingButtonSize) / 2
  const chipTurn = !!turnChip && turnChipShown
  const chipUndo = !!undoPass && turnChipShown
  const chipPriority = !!priorityChip && turnChipShown && !chipTurn && !chipUndo
  const chipShown = chipTurn || chipUndo || chipPriority
  // why: with the pentagon centered on the card's top edge the seam carries a mode's control instead (seamPlan's chipCrowdedBySeam), so it never shows twice or not at all.
  const modeBeside =
    menuEdgeCenter === CONTENT_EDGES[contentRotation].top ? undefined : turnChip?.beside
  const headEdges = CONTENT_EDGES[contentRotation]
  const headTop = cornerOffset(
    identityMetrics.edge,
    headEdges.top,
    headEdges.right,
    contentInsets,
    screenEdges,
  )
  const headRight = Math.max(
    cornerOffset(identityMetrics.edge, headEdges.right, headEdges.top, contentInsets, screenEdges),
    menuCornerStep(pentagon, menuCorner, headEdges.top, headEdges.right, headTop),
  )
  const headRoom =
    cardSize.width > 0
      ? zoneRun -
        headRight -
        identityMetrics.gap -
        Math.max(
          identityMetrics.edge,
          menuCornerStep(pentagon, menuCorner, headEdges.top, headEdges.left, headTop),
          commanderStripShown && stripBounds
            ? alongFromLeft(stripBounds, headEdges.left, cardSize)
            : 0,
          menuEdgeCenter === headEdges.top
            ? zoneRun / 2 +
                pentagonReach(pentagon, headEdges.right, { edge: headEdges.top, depth: headTop })
            : 0,
        )
      : Number.POSITIVE_INFINITY
  // why: a seat's turn chips take the head corner opposite its commander grid, stepping past a pentagon there. A team zone's heads hold both head corners, and at 8 to 10 seats a commander grid can fill the head, so there, or when even the smallest chip overflows it, the chips ride the identity row, where such seats show just their mark.
  const headOverflows = shownChip.size === "pass" && shownChipWidth > headRoom
  const headChip = chipShown && !team && headRoom >= HEAD_CHIP_MIN && !headOverflows
  const bagReserve = seatBag ? trailingButtonSize + identityMetrics.gap : 0
  const chipRoom = headChip
    ? headRoom
    : !team && typeof rowCap === "number"
      ? rowCap - bagReserve - markArt.width - identityMetrics.gap * 2
      : Number.POSITIVE_INFINITY
  // why: on short seats the chip steps down (TurnChipSize) instead of running into the commander grid, the pentagon, or the bag.
  useEffect(() => {
    if (!chipShown) {
      setShownChip({ width: 0, size: "full" })
      setChipSize("full")
      return
    }
    if (shownChipWidth > chipRoom) setChipSize((size) => (size === "full" ? "number" : "pass"))
  }, [chipShown, shownChipWidth, chipRoom])
  const seatRun = Math.abs(contentRotation) === 90 ? cardSize.height : cardSize.width
  // why: a name cut to a few letters reads worse than none, so in commander games short seats keep just their mark from the start; judged by seat length alone so seats of one size match.
  const markOnly =
    commanderSeat &&
    seatRun > 0 &&
    seatRun / 2 - identityMetrics.edge * 2 - identityMetrics.icon - identityMetrics.gap <
      MIN_NAME_ROOM
  // why: a commander seat's mark carries the sword that starts an attack, and holds the check that ends it, so the attacker's thumb finds Done where it started; a defender's mark only says whose seat it is. A team zone starts attacks from its heads' marks, so its row holds only the check.
  const swordShown = commanderSeat && (team ? attackerSide : !commanderCardMode || attackerSide)
  const markSword = swordShown && !team && !!commanderDamage
  const { anchor, waiting, homeBound } = useCommanderFlights()
  const rowInk = floodedBy.takeover ? SHADOW_INK : foreground
  const contentHeight = sidewaysContent ? cardSize.width : cardSize.height
  // why: Close takes the name's start, past the mark, so the tap that opened the panel closes it.
  const pressName =
    onPressName && !team && !commanderCardMode
      ? () =>
          onPressName({
            x: Number(identityCorner.position.left ?? 0) + markArt.width + identityMetrics.gap,
            y: contentHeight - Number(identityCorner.position.bottom ?? 0) - markArt.height / 2,
          })
      : undefined
  // why: the panel's Close lands on the name, which sits wrong until the card has measured.
  useEffect(() => {
    if (pressNameNow && contentHeight > 0) pressName?.()
  })
  const identityWith = (renderMark?: (mark: ReactElement) => ReactNode) => (
    <SeatIdentity
      seatNumber={seatNumber}
      playerName={displayName}
      shape={shape}
      color={rowInk}
      insetSwordColor={markSword ? color : undefined}
      insetGlyph={
        attackerSide
          ? waiting === seatNumber
            ? "sword"
            : "check"
          : homeBound === seatNumber
            ? "none"
            : "sword"
      }
      insetRef={markSword ? anchor("home", seatNumber) : undefined}
      compact={compact}
      foil={foil && !!shape && isProMarkShape(shape)}
      staleSince={staleSince}
      markOnly={markOnly}
      renderMark={renderMark}
      onPressName={pressName}
      phoneHint={pressName ? phoneHint : undefined}
      onPhone={onPhone}
    />
  )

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
          onUndo={undoPass}
        />
      ) : null}
      {priorityChip && chipPriority ? (
        <PriorityChip
          state={priorityChip}
          seatNumber={seatNumber}
          foreground={foreground}
          compact={compact}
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
      weight={lifeLanded ? "normal" : "bold"}
      accessible
      accessibilityLabel={translate("board:counters.seatItem", {
        identity,
        label: counterValueLabel(system, life - held),
      })}
      accessibilityLiveRegion="polite"
      maxFontSizeMultiplier={LIFE_MAX_FONT_SCALE}
      numberOfLines={1}
      style={[themed($life), ...style, { color: foreground }]}
    />
  )

  function measureCard(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout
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
      onLayout={measureCard}
      style={[
        themed($card),
        compact && themed($compactCard),
        ownership === "disabled" && themed($disabledCard),
        staleSince !== undefined && themed($staleCard),
        fillStyle,
        style,
        knockStyle,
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
      {floodedBy.takeover ? (
        <CommanderTakeoverBackdrop
          seatNumber={seatNumber}
          takeover={floodedBy.takeover}
          wave={floodedBy.wave}
          cardSize={cardSize}
          floodColor={ATTACK_SHADE}
          defenderColor={color}
        />
      ) : null}
      <Animated.View
        pointerEvents={commanderCardMode || diceCovers ? "none" : "box-none"}
        accessibilityElementsHidden={tableSheetOpen || diceCovers}
        importantForAccessibility={tableSheetOpen || diceCovers ? "no-hide-descendants" : "auto"}
        style={[
          themed($content),
          readoutFitStyle,
          floodedBy.takeover && $aboveFlood,
          (inSlot || !!lifeAway) && $aboveAttackerControls,
        ]}
      >
        <Animated.View
          testID={`life-readout-seat-${seatNumber}`}
          pointerEvents="none"
          style={[
            themed($readout),
            lifeFadeDuration ? slotStyle : slotAt,
            powerEditing && $powerEditingHidden,
          ]}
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
        </Animated.View>
      </Animated.View>
      {out ? (
        <View
          testID={`life-eliminated-seat-${seatNumber}`}
          pointerEvents="none"
          style={[themed($eliminated), locked && $lockedOverlay]}
        />
      ) : null}
      {/* why: the − and + fade out as commander mode or a sheet takes the card and back in after, but not when the board first draws. */}
      <LayoutAnimationConfig skipEntering>
        {shownCardMode ? (
          <CommanderDamageCardControls
            seatNumber={seatNumber}
            playerName={displayName}
            foreground={foreground}
            contentRotation={contentRotation}
            contentInsets={contentInsets}
            compact={compact}
            mode={shownCardMode}
            draining={!commanderCardMode}
          />
        ) : null}
        {lifeControlsShown ? (
          <Animated.View
            entering={lifeFadeDuration ? FadeIn.duration(lifeFadeDuration) : undefined}
            exiting={lifeFadeDuration ? FadeOut.duration(lifeFadeDuration) : undefined}
            pointerEvents="box-none"
            style={[StyleSheet.absoluteFill, out?.cause === "life" && $aboveOutOverlay]}
          >
            <LifeControls
              playerName={displayName}
              seatNumber={seatNumber}
              disabled={disabled}
              lockedReason={locked ? outLabel : undefined}
              reducedMotion={reducedMotion}
              contrastCheckedForeground={foreground}
              compact={compact}
              contentRotation={contentRotation}
              system={system}
              lifeStep={lifeStep}
              recentDelta={recentDelta}
              pendingDelta={preview}
              lifeFontSize={resolvedLifeFontSize}
              lifeDigits={shownDigits}
              obstacle={
                commanderStripShown && stripBounds && !team
                  ? { edge: CONTENT_LEFT_EDGE[contentRotation], bounds: stripBounds }
                  : undefined
              }
              totalInk={readoutInk}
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
          incoming={stripIncoming ?? commanderDamage.incoming}
          split={stripSplit}
          lethal={commanderDamage.lethal}
          foreground={stripAttack ? SHADOW_INK : foreground}
          contentRotation={contentRotation}
          contentInsets={contentInsets}
          screenEdges={screenEdges}
          menuCorner={menuCorner}
          compact={compact}
          foot={team ? { from: gridCentered ? teamRow?.starts[1] : undefined } : undefined}
          attack={stripAttack}
          onBoundsChange={setStripBounds}
          onPress={commanderCardMode ? undefined : commanderDamage.onOpenTable}
        />
      ) : null}
      {cornerMeasured && !tableSheetOpen && !dice?.view ? (
        // why: switching an old game to another layout turns a mounted seat from sideways to upright, and the reused layer hid the identity on iOS; a fresh layer per rotation does not.
        <Animated.View
          key={contentRotation}
          testID={`life-corner-layer-seat-${seatNumber}`}
          pointerEvents="box-none"
          style={[
            themed($cornerLayer),
            identityCorner.layer,
            { transform: [{ rotate: `${contentRotation}deg` }] },
            floodedBy.takeover && $aboveFlood,
          ]}
        >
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
            ]}
          >
            <View
              testID={`life-identity-seat-${seatNumber}`}
              pointerEvents={attackerSide ? "box-none" : cornerTouches}
              accessibilityElementsHidden={diceCovers}
              importantForAccessibility={diceCovers ? "no-hide-descendants" : "auto"}
              style={[
                $cornerIdentity,
                // why: the half-run cap, or the row less the bag, leaves the far corner to the seat's bag; without it the name runs to the row's limit.
                {
                  maxWidth: commanderSeat
                    ? identityCorner.position.maxWidth
                    : bagReserve && typeof rowCap === "number"
                      ? Math.max(rowCap - bagReserve, 0)
                      : undefined,
                },
              ]}
            >
              {team ? null : commanderCardMode?.kind === "source" ? (
                <BoardPressable
                  testID={`commander-finish-seat-${seatNumber}`}
                  accessibilityRole="button"
                  accessibilityLabel={translate(
                    `board:commander.submitAssigningFromSeat.${commanderCardMode.submit}`,
                    { seat: seatNumber },
                  )}
                  hitSlop={8}
                  onPress={commanderCardMode.onSubmit}
                  style={({ pressed }) => pressed && { opacity: 0.72 }}
                >
                  {identityWith()}
                </BoardPressable>
              ) : commanderDamage ? (
                identityWith((mark) => (
                  <BoardPressable
                    testID={`commander-mark-seat-${seatNumber}`}
                    accessibilityRole="button"
                    accessibilityLabel={translate(
                      staleSince !== undefined
                        ? "board:commander.assignFromStale"
                        : "board:commander.assignFrom",
                      { identity },
                    )}
                    accessibilityState={{ disabled: !!disabled || sittingOut }}
                    accessible={!commanderCardMode}
                    accessibilityElementsHidden={!!commanderCardMode}
                    importantForAccessibility={commanderCardMode ? "no-hide-descendants" : "auto"}
                    disabled={disabled || sittingOut || !!commanderCardMode}
                    hitSlop={8}
                    onPress={commanderDamage.onPressSword}
                    style={({ pressed }) => pressed && { opacity: 0.72 }}
                  >
                    {mark}
                  </BoardPressable>
                ))
              ) : (
                <View pointerEvents={pressName ? "box-none" : "none"}>{identityWith()}</View>
              )}
            </View>
            {team && swordShown && commanderDamage ? (
              <SeatSword
                seatNumber={seatNumber}
                identity={identity}
                color={rowInk}
                size={identityMetrics.icon}
                finish={
                  commanderCardMode?.kind === "source"
                    ? { submit: commanderCardMode.submit, onPress: commanderCardMode.onSubmit }
                    : undefined
                }
                disabled={!!disabled || sittingOut}
                onPress={commanderDamage.onPressSword}
              />
            ) : null}
            {diceChips?.length &&
            dice?.onPressChip &&
            !dice.view &&
            !editorOpen &&
            !shownCardMode ? (
              <DiceChips
                seatNumber={seatNumber}
                playerName={displayName}
                foreground={foreground}
                compact={compact}
                chips={diceChips}
                onPress={dice.onPressChip}
                bloomCenterInRow={
                  identityRowAt && cardSize.width > 0
                    ? {
                        x:
                          (sidewaysContent ? cardSize.height : cardSize.width) / 2 -
                          identityRowAt.x,
                        y:
                          (sidewaysContent ? cardSize.width : cardSize.height) / 2 -
                          identityRowAt.y,
                      }
                    : undefined
                }
              />
            ) : null}
            {chipShown && !headChip ? (
              <View
                ref={chipSlot}
                testID={`turn-row-chip-seat-${seatNumber}`}
                pointerEvents="box-none"
                onLayout={({ nativeEvent: { layout } }) =>
                  setShownChip({ width: layout.width, size: chipSize })
                }
                style={$chipRow}
              >
                {turnChips}
              </View>
            ) : null}
          </Animated.View>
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
                  bottom: identityCorner.trailing.bottom,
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
      {(seatTable || seatBag) &&
      (!team || sheetOwner === undefined || sheetOwner === "zone") &&
      !diceCovers &&
      !commanderCovers &&
      !sittingOut &&
      !editorOpen ? (
        <CounterChips
          key={playerId}
          seat={seatTable ?? DICE_ONLY_SEAT}
          dice={seatBag}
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
                  bottom: identityCorner.trailing.bottom,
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
          nameEnd={teamRow ? 0 : identityRowAt && identityRowAt.x + identityRowAt.width}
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
          namesHidden={tableSheetOpen || diceCovers || (commanderCovers && !attackerSide)}
          countersShown={!diceCovers && !commanderCovers && !sittingOut && !editorOpen}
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
    </Animated.View>
  )
}, structurallyEqual)

export function centeredRow(run: number, gap: number, widths: readonly number[]) {
  const shown = widths.filter((width) => width > 0)
  const total = shown.reduce((sum, width) => sum + width, 0) + gap * Math.max(shown.length - 1, 0)
  const start = (run - total) / 2
  let at = start
  const starts = widths.map((width) => {
    const here = at
    if (width > 0) at += width + gap
    return here
  })
  return { start, end: start + total, starts }
}

const KNOCKBACK = 12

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
const $chipWithMode: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6 }
const $chipRow: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $headChip: ViewStyle = { ...$chipRow, position: "absolute" }
// why: below this the head corner beside a commander grid can't hold even a stepped-down clock chip.
const HEAD_CHIP_MIN = 72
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

/** why: the strip reports its bounds on the card, but the turn chip shares the head edge with it in the seat's own frame. */
function alongFromLeft(
  box: LayoutRectangle,
  left: LifeCardEdge,
  card: { width: number; height: number },
) {
  if (left === "left") return box.x + box.width
  if (left === "right") return card.width - box.x
  if (left === "top") return box.y + box.height
  return card.height - box.y
}

/** why: an offset laid out in the seat's upright frame, turned with its content onto the card. */
function turnedOffset({ x, y }: { x: number; y: number }, rotation: LifeCardContentRotation) {
  const turn = (rotation * Math.PI) / 180
  const cos = Math.round(Math.cos(turn))
  const sin = Math.round(Math.sin(turn))
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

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
  const spansScreenEdge = !!screenEdges?.[leftEdge] && !!screenEdges[CONTENT_RIGHT_EDGE[rotation]]
  const inset = insets?.[bottomEdge] ?? 0
  const contentHeight = sideways ? width : height
  const raised = seatIdentityBottomGap(gap, inset) + inset
  // why: a mid-edge notch or home indicator truncates the name, so the pair rises past it; on a short card that lands the mark on the − and + glyphs, so it tucks instead.
  const roomAboveCutout = raised + markHeight <= contentHeight / 2 - LIFE_GLYPH_LINE_HEIGHT / 2
  const underCutout = spansScreenEdge && inset > 0
  const cutoutAtMiddle = underCutout && roomAboveCutout
  const rightEdge = CONTENT_RIGHT_EDGE[rotation]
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
const $powerEditingHidden: ViewStyle = { opacity: 0 }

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

const $aboveFlood: ViewStyle = { zIndex: TAKEOVER_LAYERS.life }

// why: the attacker's total crosses its power boxes (z 8) on the way to its slot, so it rides over them and under the corner layer's X (z 10).
const $aboveAttackerControls: ViewStyle = { zIndex: 9 }
