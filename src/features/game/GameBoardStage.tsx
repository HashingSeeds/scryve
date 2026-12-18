import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import { Dimensions, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native"
import Animated from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BoardCornerRadiiContext, boardCornerRadii } from "@/components/boardCorners"
import { seatBagSize } from "@/components/CounterChips"
import { CounterNameOpenContext } from "@/components/CounterNamePanel"
import { EdgeTabsShownContext, type BoardEdge, type EdgeTab } from "@/components/EdgeTabs"
import {
  ANCHOR_LOW_ON_SCREEN,
  GameMenuBackdrop,
  GameMenuCluster,
  GameRadialMenu,
  type GameRadialMenuProps,
} from "@/components/GameRadialMenu"
import {
  COMPACT_MENU_BUTTON_SIZE,
  MENU_BUTTON_SIZE,
  MenuPentagonContext,
  turnEdge,
} from "@/components/menuPentagon"
import {
  getPlayerGridFacings,
  getPlayerGridMenuAnchor,
  type PlayerGridLayoutVariant,
  type PlayerGridProps,
} from "@/components/PlayerGrid"
import {
  getMenuSeamNeighbors,
  getPlayerGridRows,
  getPlayerSlotFacings,
  homeEdgeFor,
} from "@/components/playerGridLayout"
import { RoundClockTabs } from "@/components/RoundClockTabs"
import { seatIdentityMetrics } from "@/components/SeatIdentity"
import { teamChipCrowded } from "@/components/teamGridGeometry"
import { TurnSpotlightContext, type TurnSpotlight } from "@/components/TurnSpotlight"
import { usePlayerGridLayout } from "@/components/usePlayerGridLayout"
import {
  BoardLayoutEpochContext,
  remeasureAnchors,
  startInteractionTimer,
} from "@/devtools/perfMetrics"
import { $tableDirection } from "@/theme/direction"
import { useTopEdgeBand } from "@/utils/useTopEdgeBand"

import { boardPointToWindowPoint } from "./pinnedBoardGeometry"
import type { PlaySystemId } from "./playSystems"
import type { RoundClock } from "./roundClock"
import { clockwiseSlots } from "./turnTab"
import { rotateGameBoardAnchor, useGameBoardOrientation } from "./useGameBoardOrientation"
import { turnGroupOf, type TurnGroups } from "../../../convex/lib/turns"
import { displayCorners } from "../../../modules/display-corners"
import {
  SCREEN_PINNING_AVAILABLE,
  ScreenPinnedView,
  type ScreenPinnedMetrics,
} from "../../../modules/screen-pinned-view"

export interface GameBoardStageProps {
  playerCount: number
  teamBoard?: boolean
  layoutVariant: PlayerGridLayoutVariant
  renderGrid: (boardOrientation: PlayerGridProps["boardOrientation"]) => ReactNode
  menu: Omit<GameRadialMenuProps, "anchor" | "boardAnchor" | "nativeFrame" | "compact">
  roundClock?: BoardRoundClock
  turns?: BoardTurns
  seam?: (geometry: BoardSeamGeometry) => ReactNode
  windowOverlay?: ReactNode
  toast?: ReactNode
  onBoardSizeChange?: (size: BoardSize) => void
  testID?: string
}

export interface BoardRoundClock {
  clock: RoundClock
  system?: PlaySystemId
  onPress: () => void
}

export interface BoardTurns {
  active?: string
  groups?: TurnGroups
  nextOf: (clockwiseSlots: number[]) => string | undefined
}

export interface BoardSeamGeometry {
  anchor: { x: number; y: number }
  facings: readonly number[]
  edgeTabs: boolean
  sides: ReturnType<typeof getMenuSeamNeighbors>
  width: number
  menuSize: number
  teamChipCrowded?: (slot: number) => boolean
}

const seamTeams = (
  teamBoard: boolean | undefined,
  teamCount: number,
  layout: Parameters<typeof teamChipCrowded>[1],
) =>
  teamBoard ? { teamChipCrowded: (slot: number) => teamChipCrowded(teamCount, layout, slot) } : {}

export interface BoardSize {
  width: number
  height: number
}

/** why: the pentagon draws smaller once more than two seats share the board, and turns with its cluster (`facingAngle`, clockwise degrees) to face the holder, so seats clear it as drawn. */
function useMenuPentagon(playerCount: number, facingAngle: number) {
  const size = playerCount > 2 ? COMPACT_MENU_BUTTON_SIZE : MENU_BUTTON_SIZE
  const apex = turnEdge("top", Math.round(facingAngle / 90))
  return useMemo(() => ({ apex, size }), [apex, size])
}

function usePinnedStageHost() {
  const window = useWindowDimensions()
  const safeArea = useSafeAreaInsets()
  const [metrics, setMetrics] = useState<ScreenPinnedMetrics>(() => {
    const screen = Dimensions.get("screen")
    return {
      pinned: true,
      holderAngle: 0,
      width: Math.min(screen.width, screen.height),
      height: Math.max(screen.width, screen.height),
      insets: safeArea,
    }
  })
  const { pinned, insets, homeInset } = metrics
  const width = pinned ? metrics.width : window.width
  const height = pinned ? metrics.height : window.height
  const holderAngle = pinned ? metrics.holderAngle : 0
  const fontScale = window.fontScale
  const homeEdge = homeEdgeFor(holderAngle)
  const boardOrientation = useMemo(
    () =>
      pinned
        ? {
            width,
            height,
            screenWidth: width,
            screenHeight: height,
            fontScale,
            rotation: 0,
            insets,
            homeEdge,
            homeInset,
            touchRotation: -holderAngle,
          }
        : undefined,
    [pinned, width, height, fontScale, insets, homeEdge, homeInset, holderAngle],
  )
  const windowWidth = window.width
  // why: Android measures the window's corners, which turn with it, so they are read again whenever the board's frame changes.
  const cornerRadii = useMemo(
    () => boardCornerRadii(displayCorners(), { pinned, holderAngle }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pinned, holderAngle, width, height, windowWidth],
  )
  return {
    mode: "pinned" as const,
    width,
    height,
    fontScale,
    rotation: 0,
    topInset: 0,
    facingAngle: holderAngle,
    homeInsetEdge: pinned ? homeEdge : ("bottom" as const),
    homeInsetSize: pinned ? (homeInset ?? insets[homeEdge]) : safeArea.bottom,
    boardOrientation,
    cornerRadii,
    pinned,
    setMetrics,
  }
}

function useLegacyStageHost() {
  const boardOrientation = useGameBoardOrientation()
  const safeArea = useSafeAreaInsets()
  const { width, height, fontScale, rotation } = boardOrientation
  const topEdgeBand = useTopEdgeBand()
  return {
    mode: "legacy" as const,
    width,
    height,
    fontScale,
    rotation,
    topInset: rotation === 0 ? topEdgeBand / height : 0,
    // why: the board turns under an upright menu, so the pentagon's apex turns the other way on the board.
    facingAngle: -rotation,
    homeInsetEdge: "bottom" as const,
    homeInsetSize: safeArea.bottom,
    boardOrientation,
  }
}

const useStageHost = SCREEN_PINNING_AVAILABLE ? usePinnedStageHost : useLegacyStageHost

export function GameBoardStage({
  playerCount,
  teamBoard,
  layoutVariant,
  renderGrid,
  menu,
  roundClock,
  turns,
  seam,
  windowOverlay,
  toast,
  onBoardSizeChange,
  testID = "game-board",
}: GameBoardStageProps) {
  const host = useStageHost()
  const {
    mode,
    width,
    height,
    fontScale,
    rotation,
    topInset,
    facingAngle,
    homeInsetEdge,
    homeInsetSize,
    boardOrientation,
  } = host
  const gridLayout = usePlayerGridLayout({
    playerCount,
    width,
    height,
    fontScale,
    layoutVariant,
    teamBoard,
  })
  useEffect(() => onBoardSizeChange?.({ width, height }), [onBoardSizeChange, width, height])
  const boardAnchor = useMemo(
    () => getPlayerGridMenuAnchor(playerCount, gridLayout, topInset),
    [playerCount, gridLayout, topInset],
  )
  const windowAnchor = useMemo(
    () =>
      mode === "pinned"
        ? boardPointToWindowPoint(boardAnchor, { width, height }, facingAngle)
        : rotateGameBoardAnchor(boardAnchor, rotation),
    [mode, boardAnchor, width, height, facingAngle, rotation],
  )
  const tabs = useMemo(
    () =>
      edgeTabs(boardAnchor, getPlayerGridFacings(playerCount, gridLayout), rotation, {
        edge: homeInsetEdge,
        size: homeInsetSize,
      }),
    [boardAnchor, playerCount, gridLayout, rotation, homeInsetEdge, homeInsetSize],
  )
  const facings = useMemo(
    () => getPlayerSlotFacings(playerCount, gridLayout),
    [playerCount, gridLayout],
  )
  const tabsShown = !!roundClock && !menu.open
  const spotlight = useSpotlight(turns, playerCount, gridLayout)
  const [naming, setNaming] = useState(false)
  // why: a counter name panel covers the middle of the table, and these draw above the grid.
  const overlays = !naming || menu.open
  const pentagon = useMenuPentagon(playerCount, facingAngle)
  let grid = (
    <MenuPentagonContext.Provider value={pentagon}>
      {renderGrid(boardOrientation)}
    </MenuPentagonContext.Provider>
  )
  if (mode === "pinned") {
    grid = (
      <BoardCornerRadiiContext.Provider value={host.cornerRadii}>
        {grid}
      </BoardCornerRadiiContext.Provider>
    )
  }
  const compact = pentagon.size === COMPACT_MENU_BUTTON_SIZE
  const onMenuToggle = menu.onToggle
  const handleMenuToggle = useCallback(() => {
    const done = startInteractionTimer("board.menuToggle")
    onMenuToggle()
    done()
  }, [onMenuToggle])
  const boardLayoutKey = `${layoutVariant}:${playerCount}:${Boolean(teamBoard)}:${rotation}`
  const board = (
    <BoardLayoutEpochContext.Provider value={boardLayoutKey}>
      <EdgeTabsShownContext.Provider value={tabsShown}>
        <TurnSpotlightContext.Provider value={spotlight}>
          <CounterNameOpenContext.Provider value={setNaming}>
            {grid}
          </CounterNameOpenContext.Provider>
        </TurnSpotlightContext.Provider>
      </EdgeTabsShownContext.Provider>
      {seam && !menu.open && overlays && rotation === 0
        ? seam({
            anchor: boardAnchor,
            facings,
            edgeTabs: tabsShown,
            sides: getMenuSeamNeighbors(playerCount, gridLayout),
            width,
            menuSize: pentagon.size,
            ...seamTeams(teamBoard, playerCount, gridLayout),
          })
        : null}
      <HomeBarGuard edge={homeInsetEdge} size={homeInsetSize} />
      {mode === "pinned" ? (
        <>
          <GameMenuBackdrop open={menu.open} onClose={menu.onClose} />
          {overlays ? (
            <GameMenuCluster
              open={menu.open}
              searching={menu.searching}
              anchor={boardAnchor}
              holderAnchor={windowAnchor}
              holderHeight={facingAngle % 180 === 0 ? height : width}
              facingAngle={facingAngle}
              actions={menu.actions}
              compact={compact}
              signal={menu.signal}
              statusLine={menu.statusLine}
              onToggle={handleMenuToggle}
            />
          ) : null}
        </>
      ) : overlays ? (
        <GameRadialMenu
          {...menu}
          onToggle={handleMenuToggle}
          anchor={windowAnchor}
          boardAnchor={rotateGameBoardAnchor(windowAnchor, -rotation)}
          nativeFrame={host.boardOrientation.nativeFrame}
          compact={compact}
        />
      ) : null}
      {tabsShown && overlays ? <BoardTabs roundClock={roundClock} tabs={tabs} /> : null}
    </BoardLayoutEpochContext.Provider>
  )
  const windowContent = (
    <>
      {toast ? (
        <BoardToastSlot anchor={windowAnchor} hidden={menu.open || !overlays}>
          {toast}
        </BoardToastSlot>
      ) : null}
      {windowOverlay}
    </>
  )

  return mode === "pinned" ? (
    <View testID={testID} dir="ltr" style={$stage} onLayout={remeasureAnchors}>
      <ScreenPinnedView style={StyleSheet.absoluteFill} onOrientationChange={host.setMetrics}>
        <View
          collapsable={false}
          onLayout={remeasureAnchors}
          style={host.pinned ? [$pinnedBoard, { width, height }] : $fill}
        >
          {board}
        </View>
      </ScreenPinnedView>
      {windowContent}
    </View>
  ) : (
    <Animated.View
      ref={host.boardOrientation.frameRef}
      collapsable={false}
      testID={testID}
      dir="ltr"
      style={$stage}
      onLayout={remeasureAnchors}
    >
      {board}
      {windowContent}
    </Animated.View>
  )
}

function useSpotlight(
  turns: BoardTurns | undefined,
  playerCount: number,
  gridLayout: Parameters<typeof getPlayerGridRows>[1],
): TurnSpotlight | undefined {
  const active = turns?.active
  const nextOf = turns?.nextOf
  const groups = turns?.groups
  const passTo = useMemo(
    () =>
      active && nextOf
        ? nextOf(clockwiseSlots(getPlayerGridRows(playerCount, gridLayout)))
        : undefined,
    [active, nextOf, playerCount, gridLayout],
  )
  return useMemo(
    () => (active ? { active: turnGroupOf(groups, active), passTo } : undefined),
    [active, groups, passTo],
  )
}

function BoardTabs({
  roundClock,
  tabs,
}: {
  roundClock?: BoardRoundClock
  tabs: readonly EdgeTab[]
}) {
  if (!roundClock) return null
  return <RoundClockTabs {...roundClock} tabs={tabs} />
}

/** why: with bottom gestures deferred, the first swipe up from the home edge lands on a seat and counts as a life press before the bar reveals; this band over the active home edge claims the touch so a home swipe never changes a life. Controls sit clear of the band thanks to `homeInset`, so nothing tappable is lost. */
function HomeBarGuard({ edge, size }: { edge: BoardEdge; size: number }) {
  if (size <= 0) return null
  // why: only the offsets that matter, so Yoga never over-constrains an edge pair into ignoring this one.
  const along: ViewStyle =
    edge === "bottom"
      ? { position: "absolute", left: 0, right: 0, bottom: 0, height: size }
      : edge === "top"
        ? { position: "absolute", left: 0, right: 0, top: 0, height: size }
        : edge === "left"
          ? { position: "absolute", top: 0, bottom: 0, left: 0, width: size }
          : { position: "absolute", top: 0, bottom: 0, right: 0, width: size }
  return (
    <View
      testID="home-bar-guard"
      // why: claiming the responder at touch-down keeps the pressable zones under the band from ever seeing the swipe.
      onStartShouldSetResponder={() => true}
      style={along}
    />
  )
}

/** why: the tabs sit where the menu's row meets the board's left and right edges, clear of the camera cutout and home indicator, each turned toward the players nearest it. `rotation` turns a board drawn sideways onto the screen; when a tab lands on the active home-bar edge, `homeInset` lifts it clear as a floating capsule. */
export function edgeTabs(
  boardAnchor: { x: number; y: number },
  facings: readonly number[],
  rotation = 0,
  homeInset?: { edge: BoardEdge; size: number },
): EdgeTab[] {
  return [
    { x: 0, toward: 90 },
    { x: 1, toward: -90 },
  ].map(({ x, toward }, index) => {
    const facing = facings.includes(toward) ? toward : (facings[index] ?? facings[0] ?? 0)
    const { x: sx, y: sy } = rotateGameBoardAnchor({ x, y: boardAnchor.y }, rotation)
    const edge = sx === 0 ? "left" : sx === 1 ? "right" : sy === 0 ? "top" : "bottom"
    const inset = homeInset && homeInset.size > 0 && edge === homeInset.edge ? homeInset.size : 0
    return {
      edge,
      at: edge === "left" || edge === "right" ? sy : sx,
      facing: facing + rotation,
      ...(inset > 0 ? { inset } : null),
    }
  })
}

// why: seats print their name and mark at the outer edges, so the toast sits just past the menu and out of the side bands sideways seats use. It stays mounted while the menu is open so a timed toast keeps its clock.
const SEAT_IDENTITY_BAND = seatIdentityMetrics().edge + seatBagSize()
const TOAST_MENU_CLEARANCE = MENU_BUTTON_SIZE / 2 + 8

function BoardToastSlot({
  anchor,
  hidden,
  children,
}: {
  anchor: { x: number; y: number }
  hidden: boolean
  children: ReactNode
}) {
  const below = anchor.y <= ANCHOR_LOW_ON_SCREEN
  return (
    <View
      testID="board-toast-slot"
      pointerEvents={hidden ? "none" : "box-none"}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      style={[
        $toastSlot,
        below
          ? { top: `${anchor.y * 100}%`, marginTop: TOAST_MENU_CLEARANCE }
          : { bottom: `${(1 - anchor.y) * 100}%`, marginBottom: TOAST_MENU_CLEARANCE },
        hidden && $hidden,
      ]}
    >
      {children}
    </View>
  )
}

const $toastSlot: ViewStyle = {
  position: "absolute",
  left: SEAT_IDENTITY_BAND,
  right: SEAT_IDENTITY_BAND,
  zIndex: 80,
  elevation: 80,
  alignItems: "center",
}
const $hidden: ViewStyle = { opacity: 0 }
const $pinnedBoard: ViewStyle = { position: "absolute", left: 0, top: 0 }
const $stage: ViewStyle = { flex: 1, width: "100%", ...$tableDirection }
const $fill: ViewStyle = StyleSheet.absoluteFill
