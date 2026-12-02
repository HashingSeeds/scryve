import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { StyleSheet, View, type ViewStyle } from "react-native"
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { useReducedMotion } from "@/utils/useReducedMotion"

import { Sword } from "./Sword"

type Point = { x: number; y: number }
type Anchor = (node: View | null) => void

const FlingContext = createContext<((key: string) => Anchor) | undefined>(undefined)

/** why: marks and grid cells the sword can leave from or land on, keyed by `flingKey`. */
export function useFlingAnchors() {
  return useContext(FlingContext)
}

/** why: a seat with one mark answers for either commander, so a flight looks for the split mark first and then the seat's one mark. */
export const flingKey = {
  mark: (playerId: string, partner: boolean) => `mark:${playerId}:${partner ? 1 : 0}`,
  seat: (playerId: string) => `mark:${playerId}`,
  cell: (defenderId: string, attackerId: string) => `cell:${defenderId}:${attackerId}`,
}

const FLIGHT_MS = 420
const SWORD_SIZE = 26

/** why: when a − is labeled, a sword flies from the attacker's mark to the cell on the defender's grid that now counts it, so the hit lands where the eye is. A new label starts a new flight. */
export function CommanderFling({
  flight,
  children,
}: {
  flight?: { attacker: string; partner: boolean; defender: string; cells: readonly string[] }
  children: ReactNode
}) {
  const nodes = useRef(new Map<string, View>())
  const anchors = useRef(new Map<string, Anchor>())
  const anchor = useCallback((key: string) => {
    const known = anchors.current.get(key)
    if (known) return known
    const made: Anchor = (node) => {
      if (node) nodes.current.set(key, node)
      else nodes.current.delete(key)
    }
    anchors.current.set(key, made)
    return made
  }, [])
  const overlay = useRef<View>(null)
  const reducedMotion = useReducedMotion()
  const [blade, setBlade] = useState<{ from: Point; to: Point; id: number }>()
  const launched = useRef(0)
  const from = flight && flingKey.mark(flight.attacker, flight.partner)
  const seat = flight && flingKey.seat(flight.attacker)
  // why: the landing cells join into one key, so the flight reruns only when they change.
  const to = flight?.cells.map((cell) => flingKey.cell(flight.defender, cell)).join(" ")
  useEffect(() => {
    const start = from && seat && (nodes.current.get(from) ?? nodes.current.get(seat))
    const end = to
      ?.split(" ")
      .map((key) => nodes.current.get(key))
      .find(Boolean)
    const frame = overlay.current
    if (!start || !end || !frame || reducedMotion !== false) return
    const id = ++launched.current
    void Promise.all([center(frame, true), center(start), center(end)]).then(([origin, a, b]) => {
      if (id !== launched.current) return
      setBlade({
        id,
        from: { x: a.x - origin.x, y: a.y - origin.y },
        to: { x: b.x - origin.x, y: b.y - origin.y },
      })
    })
  }, [from, seat, to, reducedMotion])
  const landed = useCallback(
    (id: number) => setBlade((shown) => (shown?.id === id ? undefined : shown)),
    [],
  )
  return (
    <FlingContext.Provider value={anchor}>
      {children}
      <View ref={overlay} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {blade ? <Blade key={blade.id} {...blade} onDone={landed} /> : null}
      </View>
    </FlingContext.Provider>
  )
}

function Blade({
  id,
  from,
  to,
  onDone,
}: {
  id: number
  from: Point
  to: Point
  onDone: (id: number) => void
}) {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.value = withTiming(
      1,
      { duration: FLIGHT_MS, easing: Easing.inOut(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(onDone)(id)
      },
    )
  }, [id, onDone, progress])
  // why: the sword points where it flies, tip first.
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 90
  const style = useAnimatedStyle(() => ({
    opacity: progress.value < 0.85 ? 1 : (1 - progress.value) / 0.15,
    transform: [
      { translateX: from.x + (to.x - from.x) * progress.value - SWORD_SIZE / 2 },
      { translateY: from.y + (to.y - from.y) * progress.value - SWORD_SIZE / 2 },
      { rotate: `${angle}deg` },
      { scale: 1.25 - 0.45 * progress.value },
    ],
  }))
  return (
    <Animated.View testID="commander-fling-blade" style={[$blade, style]}>
      <Sword size={SWORD_SIZE} color="#FFFFFF" />
    </Animated.View>
  )
}

function center(node: View, origin = false) {
  return new Promise<Point>((resolve) =>
    node.measureInWindow((x, y, width, height) =>
      resolve(origin ? { x, y } : { x: x + width / 2, y: y + height / 2 }),
    ),
  )
}

const $blade: ViewStyle = {
  position: "absolute",
  left: 0,
  top: 0,
  shadowColor: "#000000",
  shadowOpacity: 0.35,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
}
