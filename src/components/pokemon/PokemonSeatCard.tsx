import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import type {
  LayoutChangeEvent,
  LayoutRectangle,
  StyleProp,
  TextStyle,
  ViewStyle,
} from "react-native"
import { AccessibilityInfo, Platform, StyleSheet, useWindowDimensions, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { useSeatAnchorTracker } from "@/devtools/perfMetrics"
import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import type { DiceSeatChip } from "@/features/game/dice"
import { counterValueLabel } from "@/features/game/playSystems"
import type { TableKnockout, TableRuntime } from "@/features/game/tableRuntime"
import type { LifeDelta } from "@/features/game/types"
import { formatSigned, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { structurallyEqual } from "@/utils/structurallyEqual"
import { useReducedMotion } from "@/utils/useReducedMotion"

import {
  benchChipMetrics,
  type BenchChipMetrics,
  menuClearance,
  CHIP_BAR_HEIGHT,
  CARDLESS_POKEMON,
  contentInsetsFor,
  heroFontSize,
  isCardless,
  knockoutMessage,
  moveFocus,
  pokemonName,
  pokemonReadout,
  rotatedLayerStyle,
} from "./pokemonCardLayout"
import { CONTENT_EDGES } from "../playerGridLayout"
import { PokemonSheet, type PokemonSheetMode } from "./PokemonSheet"
import { isProMarkShape, shapeForSeat, type PlayerMarkShape } from "../../../convex/lib/appearance"
import {
  findPokemon,
  POKEMON_CONDITIONS,
  pokemonBoardOf,
  type PokemonInPlay,
  type PokemonSlot,
} from "../../../convex/lib/table"
import { BoardPressable } from "../BoardPressable"
import { CounterChips, DICE_ONLY_SEAT, seatBagSize, type SeatRoll } from "../CounterChips"
import { DiceChips, hasVisibleDiceChips } from "../DiceChips"
import { diceCoversSeat, DiceSeatOverlay, type LifeCardDice } from "../DiceSeatOverlay"
import { overlayTint, useRecentDelta } from "../LifeControls"
import { MenuPentagonContext } from "../menuPentagon"
import {
  seatCardRadius,
  clearOfCutout,
  cornerObstacles,
  cornerOffset,
  cornerStep,
  useCornerSlide,
  CUTOUT_ENDS_INSIDE_INSET,
  getDeltaFontSizeThatFits,
  getLifeLineHeight,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
  type LifeCardMenuCorner,
  type LifeCardMenuEdge,
  type LifeCardScreenEdges,
} from "../playerCardTypes"
import {
  SeatIdentity,
  seatIdentityBottomGap,
  seatIdentityLabel,
  seatIdentityMetrics,
  seatMarkArt,
} from "../SeatIdentity"
import { Text } from "../Text"
import { TurnChip, TurnChipLayer, UndoPassChip } from "../TurnChip"
import { useSeatFill } from "../TurnSpotlight"

export interface PokemonSeatCardProps {
  playerId: string
  playerName: string
  seatNumber: number
  shape?: PlayerMarkShape
  foil?: boolean
  prizes: number
  color: string
  compact?: boolean
  contentRotation?: LifeCardContentRotation
  contentInsets?: LifeCardContentInsets
  screenEdges?: LifeCardScreenEdges
  menuCorner?: LifeCardMenuCorner
  menuEdgeCenter?: LifeCardMenuEdge
  disabled?: boolean
  ownership?: "owned" | "unowned" | "disabled"
  staleSince?: number
  deck?: SeatDeck
  opponents: readonly { id: string; name: string }[]
  table: TableRuntime
  dice?: LifeCardDice
  onChangePrizes: (delta: LifeDelta) => void
  onPlayStart?: () => void
  style?: StyleProp<ViewStyle>
}

const KNOCKOUT_TOAST_MS = 6_000
const FOCUS_MS = 3_000
const STANDARD_PRIZES = 6
const NAME_LINE_HEIGHT = 26
const NAME_MAX_FONT_SCALE = 1.3
const PRIZE_PIP_ASPECT = 4 / 5
const HERO_CAPTION_HEIGHT = 44
const COMPACT_HERO_CAPTION_HEIGHT = 24
const CRAMPED_CONTENT_HEIGHT = 260
const LONG_PRESS_MS = 450
const BAR_ON_DARK = "rgba(0,0,0,0.62)"
const BAR_ON_LIGHT = "rgba(255,255,255,0.78)"

type Sheet = { kind: "place"; slot: "active" | "bench" } | { kind: "edit"; pokemonId: string }
const EDIT_ACTIVE_TRIGGER = "edit-active"
const PLACE_ACTIVE_TRIGGER = "place-active"
const ADD_TRIGGER = "add"
type TakerAsk = { pokemonId: string; delta?: number }
type Focus = { pokemonId: string; tick: number }

export const PokemonSeatCard = memo(function PokemonSeatCard({
  playerId,
  playerName,
  seatNumber,
  shape,
  foil,
  prizes,
  color,
  compact,
  dice,
  contentRotation = 0,
  contentInsets,
  screenEdges,
  menuCorner,
  menuEdgeCenter,
  disabled,
  ownership,
  staleSince,
  deck,
  opponents,
  table,
  onChangePrizes,
  onPlayStart,
  style,
}: PokemonSeatCardProps) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const { fontScale } = useWindowDimensions()
  const ink = accessibleForeground(color)
  const board = pokemonBoardOf(table.table, playerId)
  const rules = table.tableRules.pokemon ?? { benchSize: 5, damageStep: 10 }
  const readOnly = ownership === "unowned"
  const frozen = Boolean(disabled) || ownership === "disabled"
  const canEdit = !readOnly && !frozen
  const displayName = playerName.trim() || translate("board:seat.unnamedPlayer")
  const identity = seatIdentityLabel(seatNumber, playerName)
  const insets = contentInsetsFor(contentRotation, contentInsets)
  const clearance = menuClearance(
    contentRotation,
    menuCorner,
    menuEdgeCenter,
    useContext(MenuPentagonContext),
  )
  const sideways = Math.abs(contentRotation) === 90
  const diceCovers = diceCoversSeat(dice)
  const diceChips = dice?.chips
  const turnChip = diceChips?.flatMap((chip) => (chip.kind === "turn" ? [chip.state] : []))[0]
  const undoPass = diceChips?.flatMap((chip) => (chip.kind === "undoPass" ? [chip.onUndo] : []))[0]
  const rollChip = diceChips?.find(
    (chip): chip is Extract<DiceSeatChip, { kind: "roll" }> => chip.kind === "roll",
  )
  const onPressRollFallback = useCallback(() => {
    if (rollChip) dice?.onPressChip?.(rollChip)
  }, [dice, rollChip])
  const seatRoll: SeatRoll | undefined = rollChip
    ? {
        roll: rollChip.roll,
        history: rollChip.history?.length ? rollChip.history : [rollChip.roll],
        editable: canEdit && (!!dice?.bag || !!dice?.onPressChip),
        onReroll: dice?.bag ? dice.bag.rollFor : onPressRollFallback,
        onClear: dice?.onClearRoll ?? onPressRollFallback,
      }
    : undefined
  const firstChipShown =
    hasVisibleDiceChips(diceChips) && !!dice?.onPressChip && !dice.view && !diceCovers
  const fillStyle = useSeatFill(color, playerId)
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 })
  const layer = sideways
    ? { width: cardSize.height, height: cardSize.width }
    : { width: cardSize.width, height: cardSize.height }
  const cramped = Boolean(compact) || (layer.height > 0 && layer.height < CRAMPED_CONTENT_HEIGHT)
  const padding = cramped ? spacing.xxs : spacing.xs
  const benchChip = benchChipMetrics(cramped, fontScale)
  const identityMetrics = seatIdentityMetrics(cramped)
  // why: an inset already keeps clear of the camera and home indicator, so it replaces the rows' edge gap instead of adding to it.
  const sidePadding = {
    left: padding + Math.max(insets.left - identityMetrics.edge, 0),
    right: padding + Math.max(insets.right - identityMetrics.edge, 0),
  }
  const prizeRowHeight = seatMarkArt(shape ?? shapeForSeat(seatNumber), cramped).height
  const edges = CONTENT_EDGES[contentRotation]
  // why: boards hide the status bar and a cutout ends at least 11pt above its inset, so a full-width row rises until its name line meets that line. A roll chip and the stale line are taller than the name, so they keep it put.
  const besideCutout =
    edges.bottom !== "bottom" &&
    insets.bottom > 0 &&
    !!screenEdges?.[edges.left] &&
    !!screenEdges[edges.right] &&
    !seatRoll &&
    staleSince === undefined
  const nameLine = NAME_LINE_HEIGHT * Math.min(fontScale, NAME_MAX_FONT_SCALE)
  const bottomRowLift = besideCutout
    ? Math.max(
        cornerOffset(identityMetrics.edge, edges.bottom, edges.left, contentInsets, screenEdges),
        insets.bottom - CUTOUT_ENDS_INSIDE_INSET + nameLine / 2 - prizeRowHeight / 2,
      ) -
      insets.bottom -
      padding
    : seatIdentityBottomGap(identityMetrics.edge, insets.bottom) - padding
  // why: the board drops a corner camera hole's side inset, so identity and prizes step along their row past whatever sits in their corner. The bench sits deeper than a first-player tab reaches, so only the hole moves it.
  const cornerChromeStep = (side: "left" | "right") =>
    cornerStep(cornerObstacles(contentInsets), edges[side], edges.bottom)
  const cornerSlide = useCornerSlide()
  const benchStep = (side: "left" | "right") =>
    cornerStep([contentInsets?.cutout], edges[side], edges.bottom)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)
  const [focusHeld, setFocusHeld] = useState(false)
  const focusTick = useRef(0)
  const [takerAsk, setTakerAsk] = useState<TakerAsk | null>(null)
  const [knockout, setKnockout] = useState<TableKnockout | null>(null)
  const [pendingUndo, setPendingUndo] = useState<TableKnockout | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const triggers = useRef(new Map<string, View>()).current
  const returnFocusTo = useRef<string | null>(null)
  const trigger = (key: string) => (node: View | null) => {
    if (node) triggers.set(key, node)
    else triggers.delete(key)
  }
  const openSheet = (next: Sheet, from: string) => {
    onPlayStart?.()
    returnFocusTo.current = from
    setSheet(next)
  }
  const editing = sheet?.kind === "edit" ? findPokemon(board, sheet.pokemonId) : undefined
  const sheetMode: PokemonSheetMode | null =
    sheet?.kind === "place"
      ? sheet
      : editing
        ? { kind: "edit", pokemon: editing.pokemon, slot: editing.slot }
        : null
  const focused = focus ? board.bench.find(({ id }) => id === focus.pokemonId) : undefined
  const shown = focused ?? board.active
  const asking = takerAsk ? findPokemon(board, takerAsk.pokemonId)?.pokemon : undefined
  const controlsLive = canEdit && !sheetMode
  const [bottomRowAt, setBottomRowAt] = useState<LayoutRectangle>()
  const [identityAt, setIdentityAt] = useState<LayoutRectangle>()
  const [prizesAt, setPrizesAt] = useState<LayoutRectangle>()
  const bagSize = seatBagSize(cramped)
  const bagAt =
    bottomRowAt && prizesAt
      ? {
          right: layer.width - (bottomRowAt.x + prizesAt.x) + padding,
          bottom: layer.height - bottomRowAt.y - bottomRowAt.height / 2 - bagSize / 2,
        }
      : seatRoll && layer.width > 0
        ? {
            right: identityMetrics.edge + cornerChromeStep("right"),
            bottom: padding + insets.bottom + bottomRowLift,
          }
        : undefined
  const nameEnd =
    bottomRowAt && identityAt ? bottomRowAt.x + identityAt.x + identityAt.width : undefined

  useEffect(() => {
    if (!canEdit) {
      returnFocusTo.current = null
      setSheet(null)
      setFocus(null)
      setTakerAsk(null)
      setKnockout(null)
    }
  }, [canEdit])

  // why: a long press opens the editor and unmounts the pressed zone before onPressOut, which would leave the focus held for good.
  useEffect(() => setFocusHeld(false), [controlsLive, focus?.pokemonId])

  useEffect(() => {
    if (!focus || focusHeld) return
    const timer = setTimeout(() => setFocus(null), FOCUS_MS)
    return () => clearTimeout(timer)
  }, [focus, focusHeld])

  const sheetOpen = sheetMode !== null
  useEffect(() => {
    if (sheetOpen || returnFocusTo.current === null) return
    const from = returnFocusTo.current
    returnFocusTo.current = null
    moveFocus(
      triggers.get(from) ??
        triggers.get(EDIT_ACTIVE_TRIGGER) ??
        triggers.get(PLACE_ACTIVE_TRIGGER) ??
        triggers.get(ADD_TRIGGER),
    )
  }, [sheetOpen, triggers])

  const undoable = knockout && board.lastKnockout?.operationId === knockout.operationId
  const undoLands =
    !!knockout &&
    ((knockout.slot === "active" && !board.active) || board.bench.length < rules.benchSize)
  useEffect(() => {
    if (!knockout) return
    announce(toastMessage(knockout))
    const timer = setTimeout(() => setKnockout(null), KNOCKOUT_TOAST_MS)
    return () => clearTimeout(timer)
  }, [knockout]) // eslint-disable-line react-hooks/exhaustive-deps

  function announce(message: string) {
    if (Platform.OS === "web") setAnnouncement(message)
    else AccessibilityInfo.announceForAccessibility(message)
  }

  function undo(ko: TableKnockout) {
    table.undoKnockout(playerId, ko.operationId)
    setKnockout(null)
    setPendingUndo(ko)
  }

  const lastKnockoutId = board.lastKnockout?.operationId
  useEffect(() => {
    if (!pendingUndo) return
    setPendingUndo(null)
    if (lastKnockoutId === pendingUndo.operationId) {
      announce(translate("board:pokemon.undoFailed", { name: pokemonName(pendingUndo.pokemon) }))
      return
    }
    const restored = findPokemon(board, pendingUndo.pokemon.id)
    const takerName = opponents.find(({ id }) => id === pendingUndo.takerPlayerId)?.name
    const slot = restored?.slot === "active" ? "active" : "bench"
    const name = pokemonName(pendingUndo.pokemon)
    announce(
      takerName && pendingUndo.prizesTaken > 0
        ? translate(`board:pokemon.undoReturnsGivesBack.${slot}`, {
            name,
            taker: takerName,
            count: pendingUndo.prizesTaken,
          })
        : translate(`board:pokemon.undoReturns.${slot}`, { name }),
    )
  }, [pendingUndo, lastKnockoutId]) // eslint-disable-line react-hooks/exhaustive-deps

  function toastMessage(ko: TableKnockout) {
    return knockoutMessage({
      pokemon: ko.pokemon,
      takerName: opponents.find(({ id }) => id === ko.takerPlayerId)?.name,
      prizesTaken: ko.prizesTaken,
    })
  }

  const { viewRef: cardViewRef, onCardLayout } = useSeatAnchorTracker(
    `pokemon-card-seat-${seatNumber}`,
  )

  function measureCard(event: LayoutChangeEvent) {
    const { layout } = event.nativeEvent
    const { width, height } = layout
    onCardLayout(layout)
    setCardSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    )
  }

  function landKnockout(ko: TableKnockout | null) {
    if (!ko) return
    setKnockout(ko)
    setSheet(null)
    setTakerAsk(null)
  }

  function damage(pokemonId: string, delta: number, takerPlayerId?: string) {
    const found = findPokemon(board, pokemonId)
    const lethal = found && delta > 0 && found.pokemon.damage + delta >= found.pokemon.hp
    if (lethal && opponents.length > 1 && takerPlayerId === undefined) {
      setSheet(null)
      setTakerAsk({ pokemonId, delta })
      return
    }
    landKnockout(table.adjustPokemonDamage(playerId, pokemonId, delta, takerPlayerId))
  }

  function knockOut(pokemonId: string, takerPlayerId?: string) {
    if (opponents.length > 1 && takerPlayerId === undefined) {
      setSheet(null)
      setTakerAsk({ pokemonId })
      return
    }
    landKnockout(table.knockOut(playerId, pokemonId, takerPlayerId))
  }

  function resolveTaker(takerPlayerId: string) {
    if (!takerAsk) return
    if (takerAsk.delta === undefined) knockOut(takerAsk.pokemonId, takerPlayerId)
    else damage(takerAsk.pokemonId, takerAsk.delta, takerPlayerId)
  }

  function putPrizeBack() {
    if (controlsLive && prizes < STANDARD_PRIZES) onChangePrizes(1)
  }

  function touchFocus(pokemonId: string) {
    setFocus({ pokemonId, tick: ++focusTick.current })
  }

  function pressBench(pokemon: PokemonInPlay) {
    if (!canEdit) return
    if (!board.active) {
      table.switchActive(playerId, pokemon.id)
      return
    }
    touchFocus(pokemon.id)
  }

  const tapPicksCard = deck !== undefined
  const holdCopy = tapPicksCard
    ? {
        caption: translate("board:pokemon.holdToCount"),
        hint: translate("board:pokemon.holdToCountHint"),
        action: translate("board:pokemon.countDamage"),
        placeActiveHint: translate("board:pokemon.placeActiveDeckHint"),
      }
    : {
        caption: translate("board:pokemon.holdToChoose"),
        hint: translate("board:pokemon.holdToChooseHint"),
        action: translate("board:pokemon.chooseCard"),
        placeActiveHint: translate("board:pokemon.placeActiveHint"),
      }

  function placeOn(slot: PokemonSlot, from: string, picksCard: boolean) {
    if (picksCard || table.placePokemon(playerId, slot, CARDLESS_POKEMON) === null)
      openSheet({ kind: "place", slot }, from)
  }

  function placeActive(picksCard: boolean) {
    placeOn("active", PLACE_ACTIVE_TRIGGER, picksCard || board.bench.length > 0)
  }

  function switchIn(pokemonId: string) {
    table.switchActive(playerId, pokemonId)
    setFocus(null)
  }

  const ownershipLabel = ownership ? translate(`board:seat.ownership.${ownership}`) : undefined
  const heroDigits = shown ? String(pokemonReadout(shown)).length : 1
  const fontSize = heroFontSize({
    width: layer.width - sidePadding.left - sidePadding.right,
    height:
      layer.height -
      padding * 2 -
      insets.top -
      insets.bottom -
      clearance.top -
      benchChip.height -
      padding -
      prizeRowHeight -
      bottomRowLift -
      (cramped ? COMPACT_HERO_CAPTION_HEIGHT : HERO_CAPTION_HEIGHT),
    digits: heroDigits,
    fontScale: 1,
  })
  const prizePips = Math.max(STANDARD_PRIZES, prizes)
  const pipGap = cramped ? 1.5 : 2
  const pipHeight = (prizeRowHeight - pipGap * 2) / 3
  const pip = { width: pipHeight * PRIZE_PIP_ASPECT, height: pipHeight, gap: pipGap }
  const tint = (alpha: number) => overlayTint(ink, alpha)
  const bar = [
    themed($bar),
    {
      backgroundColor: ink === "#FFFFFF" ? BAR_ON_DARK : BAR_ON_LIGHT,
      left: Math.max(spacing.xs, insets.left),
      right: Math.max(spacing.xs, insets.right),
      bottom: padding * 2 + insets.bottom + bottomRowLift + prizeRowHeight + benchChip.height,
    },
  ]
  const barInk = ink
  const onBarInk = accessibleForeground(barInk)
  const readyToLayout = !sideways || (cardSize.width > 0 && cardSize.height > 0)

  return (
    <Animated.View
      ref={cardViewRef}
      testID={`pokemon-card-seat-${seatNumber}`}
      accessibilityLabel={
        ownershipLabel
          ? translate("board:counters.seatItem", { identity, label: ownershipLabel })
          : identity
      }
      onLayout={measureCard}
      style={[
        themed($card),
        compact && themed($compactCard),
        ownership === "disabled" && themed($disabledCard),
        staleSince !== undefined && themed($staleCard),
        fillStyle,
        style,
      ]}
    >
      {Platform.OS === "web" ? (
        <Text
          testID={`pokemon-announcement-seat-${seatNumber}`}
          accessibilityLiveRegion="polite"
          text={announcement}
          style={$liveRegion}
        />
      ) : null}
      <View
        testID={`pokemon-layer-seat-${seatNumber}`}
        pointerEvents={sheetMode || diceCovers ? "none" : "box-none"}
        accessibilityElementsHidden={!!sheetMode || diceCovers}
        importantForAccessibility={sheetMode || diceCovers ? "no-hide-descendants" : "auto"}
        aria-hidden={!!sheetMode || diceCovers}
        style={[
          StyleSheet.absoluteFill,
          rotatedLayerStyle(contentRotation, cardSize.width, cardSize.height),
          {
            paddingTop: Math.max(padding + insets.top, clearance.top),
            paddingBottom: padding + insets.bottom,
            paddingLeft: sidePadding.left,
            paddingRight: sidePadding.right,
          },
          !readyToLayout && $hidden,
        ]}
      >
        {shown ? (
          <PokemonHero
            key={shown.id}
            identity={identity}
            seatNumber={seatNumber}
            pokemon={shown}
            ink={ink}
            fontSize={fontSize}
            compact={cramped}
            step={rules.damageStep}
            interactive={controlsLive}
            editRef={trigger(EDIT_ACTIVE_TRIGGER)}
            bench={
              focused && focus
                ? {
                    restartKey: focus.tick,
                    switchKind: board.active ? "switchIn" : "makeActive",
                    onSwitchIn: () => switchIn(focused.id),
                  }
                : undefined
            }
            onDamage={(delta) => {
              damage(shown.id, delta)
              if (focused) touchFocus(focused.id)
            }}
            // why: expiring mid-press remounts the hero and drops the press, so a held tap or long press would never land.
            onHoldChange={(held) => {
              setFocusHeld(held)
              if (!held && focused) touchFocus(focused.id)
            }}
            onEdit={() =>
              openSheet(
                { kind: "edit", pokemonId: shown.id },
                focused ? `bench:${focused.id}` : EDIT_ACTIVE_TRIGGER,
              )
            }
          />
        ) : (
          <BoardPressable
            ref={trigger(PLACE_ACTIVE_TRIGGER)}
            testID={`pokemon-place-active-seat-${seatNumber}`}
            accessibilityRole={controlsLive ? "button" : undefined}
            accessibilityLabel={translate("board:pokemon.noActiveLabel", { identity })}
            accessibilityHint={
              canEdit
                ? board.bench.length
                  ? translate("board:pokemon.placeActiveFromBenchHint")
                  : holdCopy.placeActiveHint
                : undefined
            }
            accessibilityActions={
              controlsLive ? [{ name: "longpress", label: holdCopy.action }] : undefined
            }
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "longpress") placeActive(!tapPicksCard)
            }}
            disabled={!controlsLive}
            delayLongPress={LONG_PRESS_MS}
            // why: React Native Web never fires long press from the keyboard, and Enter also presses, so keyboard players hold with + or the up arrow.
            onLongPress={() => placeActive(!tapPicksCard)}
            onKeyDown={(event) => {
              if (HOLD_KEYS.has(event.key) && !event.repeat) placeActive(!tapPicksCard)
            }}
            onPress={() => placeActive(tapPicksCard)}
            style={({ pressed }) => [
              themed($placeActive),
              {
                borderColor: tint(canEdit ? 0.55 : 0.3),
                marginHorizontal: cramped ? spacing.sm : spacing.xl,
                marginVertical: cramped ? spacing.xxs : spacing.xs,
              },
              pressed && { backgroundColor: tint(0.14) },
            ]}
          >
            <Text
              tx={canEdit ? "board:pokemon.placeActive" : "board:pokemon.noActive"}
              size={cramped ? "md" : "lg"}
              maxFontSizeMultiplier={1.5}
              weight="medium"
              style={{ color: ink }}
            />
            {canEdit ? (
              <Text
                text={board.bench.length ? translate("board:pokemon.orTapBench") : holdCopy.caption}
                size="xxs"
                style={[{ color: ink }, $dim70]}
              />
            ) : null}
          </BoardPressable>
        )}

        <View
          testID={`pokemon-bench-seat-${seatNumber}`}
          accessibilityLabel={translate("board:pokemon.benchLabel", {
            identity,
            filled: board.bench.length,
            size: rules.benchSize,
          })}
          style={[
            themed($bench),
            {
              height: benchChip.height,
              marginLeft: identityMetrics.edge - padding + benchStep("left"),
              marginRight: identityMetrics.edge - padding + benchStep("right"),
              marginBottom: padding,
            },
          ]}
        >
          {Array.from({ length: Math.max(rules.benchSize, board.bench.length) }, (_, index) => {
            const pokemon = board.bench[index]
            if (pokemon)
              return (
                <BenchChip
                  key={pokemon.id}
                  pokemon={pokemon}
                  ink={ink}
                  chip={benchChip}
                  interactive={controlsLive}
                  promotes={!board.active}
                  focused={focused?.id === pokemon.id}
                  triggerRef={trigger(`bench:${pokemon.id}`)}
                  onPress={() => pressBench(pokemon)}
                  onLongPress={() =>
                    openSheet({ kind: "edit", pokemonId: pokemon.id }, `bench:${pokemon.id}`)
                  }
                />
              )
            if (index === board.bench.length && controlsLive)
              return (
                <BoardPressable
                  key="add"
                  ref={trigger(ADD_TRIGGER)}
                  testID={`pokemon-bench-add-seat-${seatNumber}`}
                  accessibilityRole="button"
                  accessibilityLabel={translate("board:pokemon.addBench", { identity })}
                  accessibilityHint={holdCopy.hint}
                  accessibilityActions={[{ name: "longpress", label: holdCopy.action }]}
                  onAccessibilityAction={({ nativeEvent }) => {
                    if (nativeEvent.actionName === "longpress")
                      placeOn("bench", ADD_TRIGGER, !tapPicksCard)
                  }}
                  delayLongPress={LONG_PRESS_MS}
                  onLongPress={() => placeOn("bench", ADD_TRIGGER, !tapPicksCard)}
                  onKeyDown={(event) => {
                    if (HOLD_KEYS.has(event.key) && !event.repeat)
                      placeOn("bench", ADD_TRIGGER, !tapPicksCard)
                  }}
                  onPress={() => placeOn("bench", ADD_TRIGGER, tapPicksCard)}
                  style={({ pressed }) => [
                    themed($chip),
                    $slot,
                    { borderColor: tint(0.45) },
                    pressed && { backgroundColor: tint(0.14) },
                  ]}
                >
                  <Text text="+" size="lg" weight="medium" style={[{ color: ink }, $dim80]} />
                </BoardPressable>
              )
            return (
              <View
                key={`slot-${index}`}
                testID={`pokemon-bench-slot-${index}-seat-${seatNumber}`}
                style={[themed($chip), $slot, { borderColor: tint(0.3) }]}
              />
            )
          })}
        </View>

        <View
          testID={`pokemon-bottom-row-seat-${seatNumber}`}
          onLayout={({ nativeEvent }) => setBottomRowAt(nativeEvent.layout)}
          style={[themed($bottomRow), { height: prizeRowHeight, marginBottom: bottomRowLift }]}
        >
          <Animated.View
            testID={`pokemon-identity-slot-seat-${seatNumber}`}
            onLayout={({ nativeEvent }) => setIdentityAt(nativeEvent.layout)}
            layout={cornerSlide}
            style={[
              $identity,
              { marginLeft: identityMetrics.edge - padding + cornerChromeStep("left") },
            ]}
          >
            <SeatIdentity
              seatNumber={seatNumber}
              playerName={displayName}
              shape={shape}
              color={ink}
              compact={cramped}
              foil={foil && !!shape && isProMarkShape(shape)}
              staleSince={staleSince}
              style={$identity}
            />
          </Animated.View>
          <Animated.View
            testID={`pokemon-prizes-slot-seat-${seatNumber}`}
            onLayout={({ nativeEvent }) => setPrizesAt(nativeEvent.layout)}
            layout={cornerSlide}
            style={[$prizesSlot, { marginRight: cornerChromeStep("right") }]}
          >
            <BoardPressable
              testID={`pokemon-prizes-seat-${seatNumber}`}
              accessibilityRole={controlsLive ? "button" : undefined}
              accessibilityLabel={translate("board:counters.seatItem", {
                identity,
                label: counterValueLabel("pokemon", prizes),
              })}
              accessibilityHint={controlsLive ? translate("board:pokemon.prizesHint") : undefined}
              disabled={!controlsLive}
              delayLongPress={LONG_PRESS_MS}
              accessibilityActions={[
                { name: "longpress", label: translate("board:pokemon.putPrizeBack") },
              ]}
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "longpress") putPrizeBack()
              }}
              // why: React Native Web never fires long press from the keyboard, so keyboard players put a prize back with + or the up arrow.
              onKeyDown={(event) => {
                if (HOLD_KEYS.has(event.key)) putPrizeBack()
              }}
              onPress={() => prizes > 0 && onChangePrizes(-1)}
              onLongPress={putPrizeBack}
              style={({ pressed }) => [themed($prizes), pressed && { backgroundColor: tint(0.14) }]}
            >
              {/* why: a two-wide flexWrap grid can wrap after every pip when Yoga's float sums overshoot its width, standing the cards in one line. */}
              <View
                style={{ gap: pip.gap }}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {Array.from({ length: Math.ceil(prizePips / 2) }, (_, row) => (
                  <View key={row} style={[$prizeRow, { gap: pip.gap }]}>
                    {[row * 2, row * 2 + 1]
                      .filter((index) => index < prizePips)
                      .map((index) => (
                        <View
                          key={index}
                          testID={`pokemon-prize-pip-${index}-seat-${seatNumber}`}
                          style={[
                            $prizePip,
                            { width: pip.width, height: pip.height },
                            index < prizes
                              ? { backgroundColor: ink }
                              : [$prizePipGone, { borderColor: tint(0.45) }],
                          ]}
                        />
                      ))}
                  </View>
                ))}
              </View>
            </BoardPressable>
          </Animated.View>
        </View>

        {asking ? (
          <View
            testID={`pokemon-taker-ask-seat-${seatNumber}`}
            accessibilityLiveRegion="polite"
            style={bar}
          >
            <Text
              text={translate("board:pokemon.whoTakes", {
                name: pokemonName(asking),
                count: asking.prizes,
              })}
              size="xs"
              style={{ color: barInk }}
            />
            <View style={themed($barActions)}>
              {opponents.map((opponent) => (
                <BoardPressable
                  key={opponent.id}
                  testID={`pokemon-taker-${opponent.id}-seat-${seatNumber}`}
                  accessibilityRole="button"
                  accessibilityLabel={translate("board:pokemon.takesPrizes", {
                    name: opponent.name,
                  })}
                  onPress={() => resolveTaker(opponent.id)}
                  style={[themed($barButton), { backgroundColor: overlayTint(barInk, 0.16) }]}
                >
                  <Text
                    text={opponent.name}
                    size="xs"
                    weight="medium"
                    numberOfLines={1}
                    style={{ color: barInk }}
                  />
                </BoardPressable>
              ))}
              <BoardPressable
                testID={`pokemon-taker-cancel-seat-${seatNumber}`}
                accessibilityRole="button"
                accessibilityLabel={translate("board:pokemon.cancelKnockout")}
                onPress={() => setTakerAsk(null)}
                style={[
                  themed($barButton),
                  themed($ghostButton),
                  { borderColor: overlayTint(barInk, 0.4) },
                ]}
              >
                <Text tx="common:cancel" size="xs" style={{ color: barInk }} />
              </BoardPressable>
            </View>
          </View>
        ) : null}

        {undoable ? (
          <View
            testID={`pokemon-knockout-toast-seat-${seatNumber}`}
            style={[bar, themed($toastRow)]}
          >
            <Text
              testID={`pokemon-knockout-message-seat-${seatNumber}`}
              text={toastMessage(knockout)}
              size="xs"
              style={[$grow, { color: barInk }]}
            />
            {undoLands && controlsLive ? (
              <BoardPressable
                testID={`pokemon-knockout-undo-seat-${seatNumber}`}
                accessibilityRole="button"
                accessibilityLabel={translate("board:pokemon.undoKnockout", {
                  name: pokemonName(knockout.pokemon),
                })}
                onPress={() => undo(knockout)}
                style={[themed($barButton), $noGrow, { backgroundColor: barInk }]}
              >
                <Text tx="common:undo" size="xs" weight="bold" style={{ color: onBarInk }} />
              </BoardPressable>
            ) : (
              <Text
                testID={`pokemon-knockout-no-undo-seat-${seatNumber}`}
                tx="board:pokemon.noRoomToUndo"
                size="xxs"
                style={[{ color: barInk }, $dim75]}
              />
            )}
          </View>
        ) : null}
      </View>

      {((dice?.bag && controlsLive) || seatRoll) && bagAt && !sheetMode && !diceCovers ? (
        <CounterChips
          seat={DICE_ONLY_SEAT}
          dice={controlsLive ? dice?.bag : undefined}
          roll={seatRoll}
          bagAt={bagAt}
          nameEnd={nameEnd}
          seatNumber={seatNumber}
          identity={identity}
          color={color}
          foreground={ink}
          compact={cramped}
          contentRotation={contentRotation}
          contentInsets={contentInsets}
          menuEdgeCenter={menuEdgeCenter}
          cardSize={cardSize}
        />
      ) : null}
      {(turnChip || undoPass || firstChipShown) && !dice?.view && !sheetMode && !diceCovers ? (
        <TurnChipLayer
          seatNumber={seatNumber}
          rotation={contentRotation}
          cardSize={cardSize}
          contentInsets={contentInsets}
          menuCorner={menuCorner}
          menuEdgeCenter={menuEdgeCenter}
        >
          {turnChip ? (
            <TurnChip state={turnChip} seatNumber={seatNumber} foreground={ink} compact={cramped} />
          ) : undoPass ? (
            <UndoPassChip
              seatNumber={seatNumber}
              foreground={ink}
              compact={cramped}
              onUndo={undoPass}
            />
          ) : diceChips && dice?.onPressChip ? (
            <DiceChips
              seatNumber={seatNumber}
              playerName={playerName}
              foreground={ink}
              compact={cramped}
              chips={diceChips}
              onPress={dice.onPressChip}
            />
          ) : null}
        </TurnChipLayer>
      ) : null}
      {dice && diceCovers ? (
        <DiceSeatOverlay
          seatNumber={seatNumber}
          playerName={playerName}
          shape={shape}
          color={color}
          foreground={ink}
          contentRotation={contentRotation}
          compact={cramped}
          dice={dice}
        />
      ) : null}
      {sheetMode && canEdit ? (
        <PokemonSheet
          seatNumber={seatNumber}
          deck={deck}
          color={color}
          rotation={contentRotation}
          cardWidth={cardSize.width}
          cardHeight={cardSize.height}
          insets={contentInsetsFor(contentRotation, clearOfCutout(contentInsets))}
          clearance={clearance}
          compact={cramped}
          damageStep={rules.damageStep}
          mode={sheetMode}
          onPlace={(card) => {
            if (sheetMode.kind !== "place") return false
            if (table.placePokemon(playerId, sheetMode.slot, card) === null) return false
            setSheet(null)
            return true
          }}
          onUpdate={(pokemonId, card) => table.updatePokemon(playerId, pokemonId, card)}
          onDamage={damage}
          onMakeActive={(pokemonId) => {
            table.switchActive(playerId, pokemonId)
            setSheet(null)
          }}
          onKnockOut={(pokemonId) => {
            setSheet(null)
            knockOut(pokemonId)
          }}
          onRemove={(pokemonId) => {
            table.removePokemon(playerId, pokemonId)
            setSheet(null)
          }}
          turnedConditions={table.turnedConditions !== false}
          onCondition={(pokemonId, condition, on) =>
            table.setPokemonCondition(playerId, pokemonId, condition, on)
          }
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Animated.View>
  )
}, structurallyEqual)

type BenchFocus = {
  restartKey: number
  switchKind: "switchIn" | "makeActive"
  onSwitchIn: () => void
}

function PokemonHero({
  identity,
  seatNumber,
  pokemon,
  ink,
  fontSize,
  compact,
  step,
  interactive,
  editRef,
  bench,
  onDamage,
  onEdit,
  onHoldChange,
}: {
  identity: string
  seatNumber: number
  pokemon: PokemonInPlay
  ink: string
  fontSize: number
  compact?: boolean
  step: number
  interactive: boolean
  editRef: (node: View | null) => void
  bench?: BenchFocus
  onDamage: (delta: number) => void
  onEdit: () => void
  onHoldChange: (held: boolean) => void
}) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const { fontScale } = useWindowDimensions()
  const [heroWidth, setHeroWidth] = useState(0)
  const cardless = isCardless(pokemon)
  const readout = pokemonReadout(pokemon)
  const reveal = useCardReveal(pokemon)
  const unit = translate(cardless ? "board:pokemon.unit.damage" : "board:pokemon.unit.hp")
  const name = pokemonName(pokemon)
  const slotLabel = bench ? translate("board:pokemon.benchSlot", { name }) : name
  const conditions = POKEMON_CONDITIONS.filter((condition) => pokemon[condition]).map((condition) =>
    translate(`board:pokemon.condition.${condition}`),
  )
  const onInk = accessibleForeground(ink)
  const recentDelta = useRecentDeltaValue(pokemon.damage)
  const longPressHandled = useRef<number | null>(null)
  const previous = useRef(readout)
  useEffect(() => {
    if (previous.current === readout) return
    previous.current = readout
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        cardless
          ? translate("board:pokemon.damageOn", { name, damage: readout })
          : translate("board:pokemon.hpLeft", { name, remaining: readout }),
      )
  }, [cardless, name, readout])
  const zones = [
    { direction: -1, glyph: "−", align: "flex-start" as const },
    { direction: 1, glyph: "+", align: "flex-end" as const },
  ]
  const recentReadout = cardless ? recentDelta : -recentDelta
  return (
    <View
      testID={`pokemon-hero-seat-${seatNumber}`}
      onLayout={(event) => setHeroWidth(event.nativeEvent.layout.width)}
      style={themed($hero)}
    >
      {interactive ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, themed($zones)]}>
          {zones.map(({ direction, glyph, align }) => {
            const delta = (cardless ? direction : -direction) * step
            const showingDelta = direction * recentReadout > 0
            const feedback = showingDelta ? formatSigned(recentReadout) : glyph
            return (
              <BoardPressable
                key={delta}
                testID={`pokemon-damage-seat-${seatNumber}-${delta}`}
                accessibilityRole="button"
                accessibilityLabel={translate(
                  delta > 0 ? "board:pokemon.addDamage" : "board:pokemon.heal",
                  { identity, slot: slotLabel, amount: Math.abs(delta) },
                )}
                accessibilityHint={translate("board:pokemon.longPressToEdit", { name })}
                accessibilityActions={[
                  { name: "longpress", label: translate("board:pokemon.edit", { name }) },
                ]}
                delayLongPress={LONG_PRESS_MS}
                onPressIn={() => {
                  longPressHandled.current = null
                  onHoldChange(true)
                }}
                onPressOut={() => onHoldChange(false)}
                onLongPress={() => {
                  longPressHandled.current = direction
                  onEdit()
                }}
                onAccessibilityAction={({ nativeEvent }) => {
                  if (nativeEvent.actionName === "longpress") onEdit()
                }}
                onPress={() => {
                  if (longPressHandled.current === direction) {
                    longPressHandled.current = null
                    return
                  }
                  onDamage(delta)
                }}
                style={({ pressed }) => [
                  themed($zone),
                  { alignItems: align },
                  pressed && { backgroundColor: overlayTint(ink, 0.14) },
                ]}
              >
                <Text
                  text={feedback}
                  maxFontSizeMultiplier={1.3}
                  numberOfLines={1}
                  style={[
                    themed(compact ? $compactGlyph : $glyph),
                    showingDelta && {
                      fontSize: getDeltaFontSizeThatFits({
                        text: feedback,
                        baseSize: compact ? COMPACT_GLYPH_SIZE : GLYPH_SIZE,
                        run: heroWidth,
                        inset: spacing.xs,
                        lifeFontSize: fontSize,
                        lifeDigits: String(readout).length,
                        fontScale,
                      }),
                    },
                    { color: ink },
                  ]}
                />
              </BoardPressable>
            )
          })}
        </View>
      ) : null}
      <View pointerEvents="box-none" style={themed($heroReadout)}>
        <View pointerEvents="box-none" style={$readoutRow}>
          <Text
            testID={`pokemon-unit-seat-${seatNumber}`}
            text={unit}
            weight="bold"
            accessible={false}
            maxFontSizeMultiplier={1.3}
            style={[{ fontSize: fontSize * 0.2, color: ink }, $dim80]}
          />
          <Text
            testID={`pokemon-hp-seat-${seatNumber}`}
            text={reveal?.damage === pokemon.damage ? reveal.hp : readout}
            accessible
            accessibilityLabel={
              cardless
                ? translate("board:pokemon.damageLabel", {
                    identity,
                    slot: slotLabel,
                    damage: readout,
                  })
                : translate("board:pokemon.hpLabel", {
                    identity,
                    slot: slotLabel,
                    remaining: readout,
                    hp: pokemon.hp,
                    damage: pokemon.damage,
                  })
            }
            accessibilityLiveRegion="polite"
            maxFontSizeMultiplier={1.3}
            numberOfLines={1}
            style={[themed($hp), { fontSize, lineHeight: getLifeLineHeight(fontSize), color: ink }]}
          />
          <Text
            text={unit}
            weight="bold"
            accessible={false}
            maxFontSizeMultiplier={1.3}
            style={[{ fontSize: fontSize * 0.2 }, $hidden]}
          />
          {reveal ? <DamageReveal damage={reveal.damage} ink={ink} fontSize={fontSize} /> : null}
        </View>
        <View style={themed($captionRow)} pointerEvents="box-none">
          {bench ? (
            <Text
              testID={`pokemon-hero-bench-tag-seat-${seatNumber}`}
              tx="board:pokemon.benchTag"
              size="xxs"
              weight="medium"
              style={[$tag, { color: ink }, $dim75]}
            />
          ) : null}
          <Text
            testID={`pokemon-active-name-seat-${seatNumber}`}
            text={name}
            size={compact ? "xxs" : "xs"}
            weight="medium"
            numberOfLines={1}
            style={[$shrink, { color: ink }]}
          />
          <Text
            text={
              cardless
                ? translate("board:pokemon.damageCounted")
                : translate(compact ? "board:pokemon.damageShort" : "board:pokemon.damageCaption", {
                    damage: pokemon.damage,
                    hp: pokemon.hp,
                  })
            }
            size="xxs"
            numberOfLines={1}
            style={[{ color: ink }, $dim75]}
          />
          {interactive ? (
            <BoardPressable
              ref={editRef}
              testID={`pokemon-edit-active-seat-${seatNumber}`}
              accessibilityRole="button"
              accessibilityLabel={translate("board:pokemon.edit", { name })}
              hitSlop={8}
              onPressIn={() => onHoldChange(true)}
              onPressOut={() => onHoldChange(false)}
              onPress={onEdit}
              style={({ pressed }) => [
                themed($inlineAction),
                compact && $inlineActionCramped,
                pressed && $pressed,
              ]}
            >
              <Text tx="common:edit" size="xxs" weight="medium" style={[{ color: ink }, $dim75]} />
            </BoardPressable>
          ) : null}
          {bench && interactive ? (
            <BoardPressable
              testID={`pokemon-switch-in-seat-${seatNumber}`}
              accessibilityRole="button"
              accessibilityLabel={translate(`board:pokemon.switchLabel.${bench.switchKind}`, {
                name,
              })}
              hitSlop={6}
              onPressIn={() => onHoldChange(true)}
              onPressOut={() => onHoldChange(false)}
              onPress={bench.onSwitchIn}
              style={({ pressed }) => [
                themed($switchIn),
                compact && $inlineActionCramped,
                { backgroundColor: ink },
                pressed && $pressed,
              ]}
            >
              <Text
                tx={`board:pokemon.switch.${bench.switchKind}`}
                size="xxs"
                weight="bold"
                style={{ color: onInk }}
              />
            </BoardPressable>
          ) : null}
        </View>
        {conditions.length > 0 ? (
          <Text
            testID={`pokemon-conditions-seat-${seatNumber}`}
            text={joinParts(conditions)}
            size="xxs"
            weight="bold"
            numberOfLines={1}
            style={{ color: ink }}
          />
        ) : null}
        {bench ? (
          <DrainBar ink={ink} restartKey={bench.restartKey} seatNumber={seatNumber} />
        ) : null}
      </View>
    </View>
  )
}

function DrainBar({
  ink,
  restartKey,
  seatNumber,
}: {
  ink: string
  restartKey: number
  seatNumber: number
}) {
  const reducedMotion = useReducedMotion()
  const left = useSharedValue(1)
  useEffect(() => {
    cancelAnimation(left)
    left.value = 1
    if (reducedMotion === false)
      left.value = withTiming(0, { duration: FOCUS_MS, easing: Easing.linear })
    return () => cancelAnimation(left)
  }, [left, reducedMotion, restartKey])
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: left.value }] }))
  return (
    <View
      testID={`pokemon-focus-drain-seat-${seatNumber}`}
      style={[$drainTrack, { backgroundColor: overlayTint(ink, 0.2) }]}
    >
      <Animated.View style={[$drainFill, { backgroundColor: ink }, fill]} />
    </View>
  )
}

function useCardReveal(pokemon: PokemonInPlay) {
  const cardless = isCardless(pokemon)
  const wasCardless = useRef(cardless)
  const reducedMotion = useReducedMotion()
  const [reveal, setReveal] = useState<{ hp: number; damage: number } | null>(null)
  useLayoutEffect(() => {
    const was = wasCardless.current
    wasCardless.current = cardless
    if (cardless) {
      setReveal(null)
      return
    }
    if (!was || pokemon.damage === 0 || reducedMotion !== false) return
    setReveal({ hp: pokemon.hp, damage: pokemon.damage })
    const timer = setTimeout(() => setReveal(null), REVEAL_MS)
    return () => clearTimeout(timer)
  }, [cardless]) // eslint-disable-line react-hooks/exhaustive-deps
  return reveal
}

function DamageReveal({
  damage,
  ink,
  fontSize,
}: {
  damage: number
  ink: string
  fontSize: number
}) {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.value = withTiming(1, { duration: REVEAL_MS, easing: Easing.out(Easing.cubic) })
    return () => cancelAnimation(progress)
  }, [progress])
  const rise = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ translateY: -progress.value * fontSize * 0.6 }],
  }))
  return (
    <Animated.View testID="pokemon-damage-reveal" pointerEvents="none" style={[$reveal, rise]}>
      <Text
        text={formatSigned(-damage)}
        weight="bold"
        maxFontSizeMultiplier={1.3}
        style={{ fontSize: fontSize * 0.36, color: ink }}
      />
    </Animated.View>
  )
}

function useRecentDeltaValue(damage: number) {
  const store = useRecentDelta(damage)
  const [value, setValue] = useState(store.get)
  useEffect(() => store.subscribe(() => setValue(store.get())), [store])
  return value
}

function BenchChip({
  pokemon,
  ink,
  chip,
  interactive,
  promotes,
  focused,
  triggerRef,
  onPress,
  onLongPress,
}: {
  pokemon: PokemonInPlay
  ink: string
  chip: BenchChipMetrics
  interactive: boolean
  promotes: boolean
  focused: boolean
  triggerRef: (node: View | null) => void
  onPress: () => void
  onLongPress: () => void
}) {
  const { themed } = useAppTheme()
  const name = pokemonName(pokemon)
  const cardless = isCardless(pokemon)
  const readout = pokemonReadout(pokemon)
  const longPressHandled = useRef(false)
  return (
    <BoardPressable
      ref={triggerRef}
      testID={`pokemon-bench-${pokemon.id}`}
      accessibilityRole={interactive ? "button" : undefined}
      accessibilityLabel={
        cardless
          ? translate("board:pokemon.benchChipDamageLabel", { name, damage: readout })
          : translate("board:pokemon.benchChipLabel", {
              name,
              remaining: readout,
              hp: pokemon.hp,
              damage: pokemon.damage,
            })
      }
      accessibilityHint={
        interactive
          ? promotes
            ? translate("board:pokemon.benchPromoteHint")
            : translate("board:pokemon.benchFocusHint")
          : undefined
      }
      accessibilityState={interactive ? { selected: focused } : undefined}
      accessibilityActions={
        interactive
          ? [{ name: "longpress", label: translate("board:pokemon.edit", { name }) }]
          : undefined
      }
      disabled={!interactive}
      delayLongPress={LONG_PRESS_MS}
      onPressIn={() => {
        longPressHandled.current = false
      }}
      onLongPress={() => {
        longPressHandled.current = true
        onLongPress()
      }}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "longpress") onLongPress()
      }}
      onPress={() => {
        if (longPressHandled.current) {
          longPressHandled.current = false
          return
        }
        onPress()
      }}
      style={({ pressed }) => [
        themed($chip),
        themed($benchChip),
        { borderColor: overlayTint(ink, focused ? 1 : 0.3) },
        focused && $focusedChip,
        pressed && { backgroundColor: overlayTint(ink, 0.14) },
      ]}
    >
      <Text
        text={name}
        allowFontScaling={false}
        numberOfLines={1}
        style={[
          $chipName,
          { fontSize: chip.nameSize, lineHeight: chip.nameLine, color: ink },
          $dim85,
        ]}
      />
      <View style={$chipReadout}>
        <Text
          tx={cardless ? "board:pokemon.unit.damage" : "board:pokemon.unit.hp"}
          weight="bold"
          allowFontScaling={false}
          style={[{ fontSize: chip.nameSize * 0.8, color: ink }, $dim80]}
        />
        <Text
          testID={`pokemon-bench-hp-${pokemon.id}`}
          text={readout}
          weight="bold"
          allowFontScaling={false}
          numberOfLines={1}
          style={[$chipHp, { fontSize: chip.hpSize, lineHeight: chip.hpLine, color: ink }]}
        />
      </View>
      <View style={$chipPips} pointerEvents="none">
        {Array.from({ length: pokemon.prizes }, (_, index) => (
          <View key={index} style={[$chipPip, { backgroundColor: ink }]} />
        ))}
      </View>
      {cardless ? null : (
        <View
          pointerEvents="none"
          style={[
            $chipBar,
            { backgroundColor: ink, width: `${Math.round((100 * readout) / pokemon.hp)}%` },
          ]}
        />
      )}
    </BoardPressable>
  )
}

const $grow: ViewStyle = { flex: 1, minWidth: 0 }
const $noGrow: ViewStyle = { flex: 0 }
const $hidden: ViewStyle = { opacity: 0 }
const $dim70: TextStyle = { opacity: 0.7 }
const $dim75: TextStyle = { opacity: 0.75 }
const $dim80: TextStyle = { opacity: 0.8 }
const $dim85: TextStyle = { opacity: 0.85 }
const $pressed: ViewStyle = { opacity: 0.6 }
const $shrink: ViewStyle = { flexShrink: 1 }
const $tag: TextStyle = { letterSpacing: 0.6 }
const $inlineActionCramped: ViewStyle = { minHeight: 18 }
const $liveRegion: TextStyle = { position: "absolute", width: 1, height: 1, opacity: 0 }
const $slot: ViewStyle = { borderWidth: 1.5, borderStyle: "dashed" }
const $focusedChip: ViewStyle = { borderWidth: 2 }
const $chipName: TextStyle = { alignSelf: "stretch" }
const $chipPips: ViewStyle = {
  position: "absolute",
  right: 5,
  bottom: 6,
  flexDirection: "row",
  gap: 2,
}
const $chipPip: ViewStyle = { width: 5, height: 7, borderRadius: 1, opacity: 0.8 }
const $chipBar: ViewStyle = {
  position: "absolute",
  left: 0,
  bottom: 0,
  height: CHIP_BAR_HEIGHT,
  opacity: 0.85,
}
const $prizePip: ViewStyle = { borderRadius: radius.xxs }
const $prizePipGone: ViewStyle = { borderWidth: 1.5 }
const $prizeRow: ViewStyle = { flexDirection: "row" }
const $identity: ViewStyle = { flexShrink: 1, minWidth: 0 }
const $drainTrack: ViewStyle = {
  alignSelf: "stretch",
  height: 2,
  marginTop: 4,
  marginHorizontal: 48,
  overflow: "hidden",
}
const $drainFill: ViewStyle = { width: "100%", height: "100%", transformOrigin: "left" }

const $card: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  overflow: "hidden",
  padding: spacing.xs,
  borderRadius: seatCardRadius(),
})
const $compactCard: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.xxs,
  borderRadius: seatCardRadius(true),
})
const $disabledCard: ThemedStyle<ViewStyle> = () => ({ opacity: 0.6 })
const $staleCard: ThemedStyle<ViewStyle> = () => ({ opacity: 0.85 })
const $bench: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xxs,
  alignItems: "stretch",
})
const $chip: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flex: 1,
  minWidth: 0,
  maxWidth: 180,
  borderRadius: radius.lg,
  borderWidth: StyleSheet.hairlineWidth,
  paddingHorizontal: spacing.xxs,
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
})
const $benchChip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "flex-start",
  justifyContent: "flex-start",
  paddingTop: spacing.xxxs,
  paddingHorizontal: spacing.xxs + 2,
})
const $chipHp: TextStyle = { fontVariant: ["tabular-nums"] }
const $chipReadout: ViewStyle = { flexDirection: "row", alignItems: "baseline", columnGap: 3 }
const $readoutRow: ViewStyle = { flexDirection: "row", alignItems: "baseline", columnGap: 6 }
const $reveal: ViewStyle = { position: "absolute", left: 0, right: 0, top: 0, alignItems: "center" }
const REVEAL_MS = 600
const HOLD_KEYS = new Set(["+", "=", "ArrowUp"])
const $hero: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
})
const $placeActive: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flex: 1,
  borderWidth: 2,
  borderStyle: "dashed",
  borderRadius: radius.xxl,
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xxxs,
  overflow: "hidden",
})
const $heroReadout: ThemedStyle<ViewStyle> = () => ({ alignItems: "center", maxWidth: "100%" })
const $captionRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  flexWrap: "wrap",
  columnGap: spacing.xs,
  maxWidth: "100%",
})
const $inlineAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.xxs,
  minHeight: 24,
  justifyContent: "center",
})
const $switchIn: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.xs,
  minHeight: 24,
  borderRadius: 7,
  justifyContent: "center",
})
const $hp: ThemedStyle<TextStyle> = () => ({
  textAlign: "center",
  fontVariant: ["tabular-nums"],
})
const $zones: ThemedStyle<ViewStyle> = () => ({ flexDirection: "row" })
const $zone: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flex: 1,
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
  borderRadius: radius.xl,
})
const GLYPH_SIZE = 44
const COMPACT_GLYPH_SIZE = 30
const $glyph: ThemedStyle<TextStyle> = () => ({
  fontSize: GLYPH_SIZE,
  lineHeight: 50,
  opacity: 0.6,
})
const $compactGlyph: ThemedStyle<TextStyle> = () => ({
  fontSize: COMPACT_GLYPH_SIZE,
  lineHeight: 34,
  opacity: 0.6,
})
const $bottomRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "flex-start",
  gap: spacing.xs,
})
const $prizes: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.xs,
  paddingVertical: spacing.xxs,
  borderRadius: radius.xl,
})
const $prizesSlot: ViewStyle = { maxWidth: "100%", marginLeft: "auto" }
const $bar: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  position: "absolute",
  borderRadius: 14,
  padding: spacing.xs,
  gap: spacing.xs,
  zIndex: 15,
})
const $toastRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $barActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xxs + 2,
  flexWrap: "wrap",
})
const $barButton: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flex: 1,
  minHeight: 36,
  minWidth: 72,
  borderRadius: radius.lg,
  paddingHorizontal: spacing.sm,
  alignItems: "center",
  justifyContent: "center",
})
const $ghostButton: ThemedStyle<ViewStyle> = () => ({ borderWidth: 1.5 })
