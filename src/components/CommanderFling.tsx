import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

export const flingKey = {
  mark: (playerId: string, partner: boolean) => `mark:${playerId}:${partner ? 1 : 0}`,
  cell: (defenderId: string, attackerId: string) => `cell:${defenderId}:${attackerId}`,
}

const FLIGHT_MS = 420
const SWORD_SIZE = 26

/** why: when a − is labeled, a sword flies from the attacker's mark to the cell on the defender's grid that now counts it, so the hit lands where the eye is. `flight` names the two anchors; a new pair starts a new flight. */
export function CommanderFling({
  flight,
  children,
}: {
  flight?: { from: string; to: string }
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
  const from = flight?.from
  const to = flight?.to
  useEffect(() => {
    const start = from && nodes.current.get(from)
    const end = to && nodes.current.get(to)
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
  }, [from, to, reducedMotion])
  const value = useMemo(() => anchor, [anchor])
  return (
    <FlingContext.Provider value={value}>
      {children}
      <View ref={overlay} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {blade ? (
          <Blade
            key={blade.id}
            from={blade.from}
            to={blade.to}
            onDone={() => setBlade((shown) => (shown?.id === blade.id ? undefined : shown))}
          />
        ) : null}
      </View>
    </FlingContext.Provider>
  )
}

function Blade({ from, to, onDone }: { from: Point; to: Point; onDone: () => void }) {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.value = withTiming(
      1,
      { duration: FLIGHT_MS, easing: Easing.inOut(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(onDone)()
      },
    )
  }, [onDone, progress])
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
