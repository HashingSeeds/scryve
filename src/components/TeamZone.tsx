import { useCallback, useContext } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { translate } from "@/i18n/translate"
import { accessibleForeground } from "@/utils/colorContrast"

import { flingKey } from "./CommanderFling"
import { isAwake, wakeRingOverhang, WakingMark, type LifeCardWho } from "./CommanderMarks"
import {
  contentFrame,
  CounterChips,
  DICE_ONLY_SEAT,
  type SeatRoll,
  type SeatTable,
} from "./CounterChips"
import type { SeatDiceBag } from "./DiceSeatOverlay"
import { menuCornerStep, MenuPentagonContext, pentagonReach } from "./menuPentagon"
import {
  cornerOffset,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
  type LifeCardMenuCorner,
  type LifeCardMenuEdge,
  type LifeCardScreenEdges,
} from "./playerCardTypes"
import { CONTENT_EDGES } from "./playerGridLayout"
import {
  SeatIdentity,
  seatIdentityLabel,
  seatIdentityMetrics,
  seatMarkArt,
  useSeatIdentityHeights,
} from "./SeatIdentity"
import { isProMarkShape, shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

export interface TeamHead {
  playerId: string
  seatNumber: number
  name: string
  color: string
  shape?: PlayerMarkShape
  foil?: boolean
  staleSince?: number
  ownership?: "owned" | "unowned" | "disabled"
  seat?: SeatTable
  bag?: SeatDiceBag
  roll?: SeatRoll
  /** why: a commander game's head mark carries a sword, and wakes while another seat's − waits to be told whose commander dealt it. */
  commander?: { who?: LifeCardWho }
}

export type TeamSheetOwner = "zone" | 0 | 1

const SIDES = ["left", "right"] as const
type Side = (typeof SIDES)[number]

export function TeamCorners({
  heads,
  shared,
  rotation,
  cardSize,
  contentInsets,
  screenEdges,
  menuCorner,
  menuEdgeCenter,
  compact,
  row,
  middle,
  namesHidden,
  countersShown,
  sheetOwner,
  onSheetFor,
}: {
  heads: readonly [TeamHead, TeamHead]
  shared: readonly string[]
  rotation: LifeCardContentRotation
  cardSize: { width: number; height: number }
  contentInsets?: LifeCardContentInsets
  screenEdges?: LifeCardScreenEdges
  menuCorner?: LifeCardMenuCorner
  menuEdgeCenter?: LifeCardMenuEdge
  compact?: boolean
  row: { start: number; end: number; bottom: number }
  /** why: the total and the "1st" chip sit in the middle of the zone, and the names stop short of either one that reaches up into their row. */
  middle: readonly { top: number; width: number }[]
  namesHidden: boolean
  countersShown: boolean
  sheetOwner?: TeamSheetOwner
  onSheetFor: (owner: TeamSheetOwner, open: boolean) => void
}) {
  const pentagon = useContext(MenuPentagonContext)
  const nameHeight = useSeatIdentityHeights(compact)
  const firstSheet = useCallback((open: boolean) => onSheetFor(0, open), [onSheetFor])
  const secondSheet = useCallback((open: boolean) => onSheetFor(1, open), [onSheetFor])
  if (cardSize.width === 0 || cardSize.height === 0) return null
  const edges = CONTENT_EDGES[rotation]
  const { gap } = seatIdentityMetrics(compact)
  const run = Math.abs(rotation) === 90 ? cardSize.height : cardSize.width
  // why: a head's mark grows a ring while it asks, and the ring must stay inside the card.
  const room = (head: TeamHead) => {
    if (!head.commander) return { x: gap, y: gap }
    const overhang = wakeRingOverhang(
      seatMarkArt(head.shape ?? shapeForSeat(head.seatNumber), compact),
    )
    return { x: Math.max(gap, overhang.x), y: Math.max(gap, overhang.y) }
  }
  const reach = [room(heads[0]), room(heads[1])] as const
  const nameTop = SIDES.map((side, index) =>
    cornerOffset(reach[index].y, edges.top, edges[side], contentInsets, screenEdges),
  )
  const inset = (side: Side, end: "top" | "bottom", depth: number, spacing: number = gap) =>
    Math.max(
      cornerOffset(spacing, edges[side], edges[end], contentInsets, screenEdges),
      menuCornerStep(pentagon, menuCorner, edges[end], edges[side], depth),
    )
  const nameAlong = SIDES.map((side, index) => inset(side, "top", nameTop[index], reach[index].x))
  const nameBottom = heads.map(
    ({ staleSince }, index) =>
      nameTop[index] + (staleSince === undefined ? nameHeight.fresh : nameHeight.stale),
  )
  // why: a pentagon centered on the top edge stops each name short of the middle by its drawn reach at the name's depth.
  const nameEnd = SIDES.map((side, index) =>
    Math.max(
      gap,
      menuEdgeCenter === edges.top
        ? pentagonReach(pentagon, edges[side], { edge: edges.top, depth: nameTop[index] })
        : 0,
      ...middle.map(({ top, width }) => (top < nameBottom[index] ? width / 2 + gap : 0)),
    ),
  )
  return (
    <>
      <View
        pointerEvents={namesHidden ? "none" : "box-none"}
        accessibilityElementsHidden={namesHidden}
        importantForAccessibility={namesHidden ? "no-hide-descendants" : "auto"}
        style={[contentFrame(rotation, cardSize), $layer, namesHidden && $hidden]}
      >
        {heads.map((head, index) => (
          <TeamName
            key={head.seatNumber}
            head={head}
            compact={compact}
            reversed={index === 1}
            style={{
              top: nameTop[index],
              [SIDES[index]]: nameAlong[index],
              maxWidth: Math.max(run / 2 - nameAlong[index] - nameEnd[index], 0),
            }}
          />
        ))}
      </View>
      {countersShown
        ? heads.map((head, index) =>
            (head.seat || head.bag || head.roll) &&
            (sheetOwner === undefined || sheetOwner === index) ? (
              <CounterChips
                key={head.seatNumber}
                seat={head.seat ?? DICE_ONLY_SEAT}
                dice={head.bag}
                roll={head.roll}
                bagAt={
                  index === 0
                    ? { left: inset("left", "bottom", row.bottom), bottom: row.bottom }
                    : { right: inset("right", "bottom", row.bottom), bottom: row.bottom }
                }
                nameEnd={index === 0 ? row.start : row.end}
                hidden={shared}
                seatNumber={head.seatNumber}
                identity={seatIdentityLabel(head.seatNumber, head.name)}
                color={head.color}
                foreground={accessibleForeground(head.color)}
                compact={compact}
                contentRotation={rotation}
                contentInsets={contentInsets}
                menuEdgeCenter={menuEdgeCenter}
                cardSize={cardSize}
                onSheetOpenChange={index === 0 ? firstSheet : secondSheet}
              />
            ) : null,
          )
        : null}
    </>
  )
}

function TeamName({
  head,
  compact,
  reversed,
  style,
}: {
  head: TeamHead
  compact?: boolean
  reversed: boolean
  style: ViewStyle
}) {
  const identity = seatIdentityLabel(head.seatNumber, head.name)
  const who = head.commander?.who
  const art = seatMarkArt(head.shape ?? shapeForSeat(head.seatNumber), compact)
  const seatIdentity = (
    <SeatIdentity
      seatNumber={head.seatNumber}
      playerName={head.name.trim() || translate("board:seat.unnamedPlayer")}
      shape={head.shape}
      color={accessibleForeground(head.color)}
      compact={compact}
      insetSwordColor={head.commander ? head.color : undefined}
      foil={head.foil && !!head.shape && isProMarkShape(head.shape)}
      staleSince={head.staleSince}
      style={[$shrink, reversed && $reversed]}
      renderMark={
        head.commander
          ? (mark) => (
              <WakingMark
                testID={`commander-mark-seat-${head.seatNumber}`}
                tappable={!!who}
                asking={isAwake(who)}
                ring={who?.window}
                ringSize={art.height * 2}
                selected={!!who?.chosen}
                accessibilityLabel={translate("board:commander.assignFrom", { identity })}
                ink={accessibleForeground(head.color)}
                anchorKey={flingKey.seat(head.playerId)}
                onPress={() => who?.onPress(undefined)}
              >
                {mark}
              </WakingMark>
            )
          : undefined
      }
    />
  )
  const shown = [
    $name,
    reversed ? $reversed : $forward,
    style,
    head.ownership === "disabled" && $disabled,
  ]
  return (
    <View
      testID={`team-identity-seat-${head.seatNumber}`}
      accessible={!who}
      accessibilityLabel={
        head.ownership
          ? translate("board:counters.seatItem", {
              identity,
              label: translate(`board:seat.ownership.${head.ownership}`),
            })
          : identity
      }
      style={shown}
    >
      {seatIdentity}
    </View>
  )
}

const $layer: ViewStyle = { zIndex: 10 }
const $name: ViewStyle = { position: "absolute" }
const $forward: ViewStyle = { flexDirection: "row" }
const $shrink: ViewStyle = { flexShrink: 1, minWidth: 0 }
const $reversed: ViewStyle = { flexDirection: "row-reverse" }
const $hidden: ViewStyle = { opacity: 0 }
const $disabled: ViewStyle = { opacity: 0.72 }
