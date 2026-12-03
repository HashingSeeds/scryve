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
import { StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  makeMutable,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated"

import { accessibleForeground } from "@/utils/colorContrast"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { Sword } from "./Sword"

type Point = { x: number; y: number }
type Anchor = (node: View | null) => void
/** why: `turn` is which way the thrower swings toward its target: 1 clockwise on screen, -1 counterclockwise. */
type Beat = { key: string; id: number; turn: number } | undefined

/** why: the mark that threw, the seat it struck, and one clock for the whole throw, as shared values so the mark, the sword and the card move in step on the UI thread without re-rendering the board. */
type Fling = {
  anchor: (key: string) => Anchor
  clock: SharedValue<number>
  thrown: SharedValue<Beat>
  struck: SharedValue<string | undefined>
}

const FlingContext = createContext<Fling | undefined>(undefined)
const WaitingContext = createContext<string | undefined>(undefined)

/** why: marks and grid cells the sword can leave from or land on, keyed by `flingKey`. */
export function useFlingAnchors() {
  return useContext(FlingContext)?.anchor
}

/** why: a seat with one mark answers for either commander, so a flight looks for the split mark first and then the seat's one mark. A mark registers its inset sword under its key, plus the sword's tip and the mark's pivot. */
export const flingKey = {
  mark: (playerId: string, partner: boolean) => `mark:${playerId}:${partner ? 1 : 0}`,
  seat: (playerId: string) => `mark:${playerId}`,
  cell: (defenderId: string, attackerId: string) => `cell:${defenderId}:${attackerId}`,
  tip: (mark: string) => `${mark}:tip`,
  pivot: (mark: string) => `${mark}:pivot`,
  card: (defenderId: string) => `card:${defenderId}`,
}

/** why: how long an armed or continued − burst pauses before the attacker throws, so rapid taps land as one throw while still finishing inside `WHO_MS`. */
export const TAP_SETTLE_MS = 700
/** why: the mark winds away from its target, swings through a little past where it started, and settles. The sword rides the swing and lets go near its end. */
const WIND_MS = 200
const SWING_MS = 240
const SETTLE_MS = 240
const SWUNG_MS = WIND_MS + SWING_MS
export const MARK_MS = SWUNG_MS + SETTLE_MS
export const RELEASE_MS = WIND_MS + SWING_MS * 0.8
const FLIGHT_MS = 460
const LAND_MS = RELEASE_MS + FLIGHT_MS
/** why: the tip lands in a slot cut across the sword's path on the cell, and the sword slows as it sinks through and out of sight; then the slot closes. */
const SINK_MS = 200
const SUNK_MS = LAND_MS + SINK_MS
const SLOT_OPEN_MS = 70
const SLOT_CLOSE_MS = 160
const SLOT_WIDTH = 20
/** why: the slot stays this far inside the cell's edges, ends included, so it reads as a cut on the pip rather than past it. */
const SLOT_MARGIN = 3
const SLOT_THICKNESS = 3
/** why: the slot is a red cut, the same red the card flashes, edged in the sword's faded outline so it still shows on a red card. */
const SLOT_EDGE = 0.75
const SLOT_EDGE_ALPHA = "66"
/** why: after the hit lands and the card recoils, the sword fades back into the mark. */
const RETURN_DELAY_MS = LAND_MS + 350
const RETURN_MS = 260
const END_MS = RETURN_DELAY_MS + RETURN_MS
/** why: the card's knock back peaks this soon after the hit and eases off over the rest. */
const PEAK_MS = 60
const EASE_MS = 320
/** why: drawn at its flight size and scaled down to the inset, so it starts as the inset's exact pixels and stays sharp as it grows. */
const SWORD_SIZE = 30
/** why: how far the sword's tip, and its pommel, sit from its center at flight size, from the sword's 24-unit drawing. */
const TIP = (SWORD_SIZE * 9.5) / 24
const SWING = 22
const OVERSHOOT = 0.25
/** why: the most the sword turns in the mark beyond the mark's own swing, to aim, starting `LEAD_FROM` of the way from the turn to letting go. A target it doesn't face by then, like a seat on the same side, it reaches on a curve. */
const LEAD = 40
const LEAD_FROM = 0.4
/** why: the sword's angle chases where the mark and the throw want it on a spring, so it trails the mark as the mark changes direction, whips through as it lets go, and turns into its curve without a kink. Stiffness in radians a second, damping below 1 so it carries a little past. */
const SPRING = 30
const DAMPING = 0.6
/** why: the spring is worked out once per throw at 1ms steps and kept every `SAMPLE_MS` for the animation to read. */
const SAMPLE_MS = 4
/** why: how far the curve's control point sits along the sword's heading, as a share of the distance to the target. */
const ARC = 0.5
/** why: in flight the sword's color turns richer, so it stands out on any card, its own color's included, while staying the attacker's. */
const SATURATE = 0.55
const MIDTONE = 0.35
const RECOIL = 0.05
const FLASH = 0.45
const HIT_RED = "#FF2020"
const idle = {
  clock: makeMutable(END_MS),
  thrown: makeMutable<Beat>(undefined),
  struck: makeMutable<string | undefined>(undefined),
}

/** why: when a − is labeled, the attacker's mark winds back and throws its own inset sword at the cell on the defender's grid that now counts it. That cell keeps its old total until the sword lands, and the defender's card takes the hit then. A mark tap throws right away; − taps wait for the burst to settle before leaving. */
export function CommanderFling({
  flight,
  children,
}: {
  flight?: {
    attacker: string
    partner: boolean
    defender: string
    cells: readonly string[]
    color: string
    amount: number
    wait?: boolean
  }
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
  const clock = useSharedValue(END_MS)
  const thrown = useSharedValue<Beat>(undefined)
  const struck = useSharedValue<string | undefined>(undefined)
  const fling = useMemo(() => ({ anchor, clock, thrown, struck }), [anchor, clock, thrown, struck])
  const overlay = useRef<View>(null)
  const reducedMotion = useReducedMotion()
  const from = flight && flingKey.mark(flight.attacker, flight.partner)
  const seat = flight && flingKey.seat(flight.attacker)
  // why: the landing cells join into one key, so a flight starts only when they change.
  const to = flight?.cells.map((cell) => flingKey.cell(flight.defender, cell)).join(" ")
  const defender = flight?.defender
  const color = flight?.color
  const key = flight && `${from} ${to}`
  const amount = flight?.amount ?? 0
  const wait = !!flight?.wait
  // why: set while rendering, not in an effect, so the grid never draws the new total before its sword has left.
  const [run, setRun] = useState<{
    key?: string
    id: number
    amount: number
    phase: "idle" | "waiting" | "throwing"
  }>({
    id: 0,
    amount: 0,
    phase: "idle",
  })
  if (run.key !== key) {
    setRun({
      key,
      id: run.id + 1,
      amount,
      phase: !key ? "idle" : wait ? "waiting" : "throwing",
    })
  } else if (key && run.amount !== amount) {
    if (amount > run.amount) {
      setRun({ key, id: run.id + 1, amount, phase: wait ? "waiting" : "throwing" })
    } else if (run.phase === "waiting") {
      setRun({ key, id: run.id + 1, amount, phase: "waiting" })
    } else {
      setRun({ ...run, amount })
    }
  }
  const [blade, setBlade] = useState<Throw>()
  const land = useCallback(
    (id: number) =>
      setRun((current) => (current.id === id ? { ...current, phase: "idle" } : current)),
    [],
  )
  // why: the thrower and target are named before the clock restarts, so a mark from an earlier throw never reads the new clock as its own.
  const throwing = useCallback(
    (mark: string, id: number, turn: number, defender: string) => {
      thrown.set({ key: mark, id, turn })
      struck.set(defender)
      clock.set(0)
      clock.set(
        withSequence(
          withTiming(LAND_MS, { duration: LAND_MS, easing: Easing.linear }, (finished) => {
            if (finished) runOnJS(land)(id)
          }),
          withTiming(END_MS, { duration: END_MS - LAND_MS, easing: Easing.linear }),
        ),
      )
    },
    [clock, thrown, struck, land],
  )
  // why: a hit relabeled, taken back, or bumped mid-flight stops its throw, so the old target never recoils for it; so does reduced motion turning on, which lands the hit at once.
  useEffect(() => {
    cancelAnimation(clock)
    clock.set(END_MS)
  }, [run.id, reducedMotion, clock])
  useEffect(() => {
    if (run.phase !== "waiting") return
    if (reducedMotion !== false) {
      land(run.id)
      return
    }
    const timer = setTimeout(
      () =>
        setRun((current) =>
          current.id === run.id && current.phase === "waiting"
            ? { ...current, phase: "throwing" }
            : current,
        ),
      TAP_SETTLE_MS,
    )
    return () => clearTimeout(timer)
  }, [run.id, run.phase, reducedMotion, land])
  useEffect(() => {
    // why: a run that has landed, even by skipping its throw, never throws later.
    if (!from || !seat || !to || run.phase !== "throwing") return
    const mark = nodes.current.has(from) ? from : seat
    const parts = [
      overlay.current,
      nodes.current.get(mark),
      nodes.current.get(flingKey.tip(mark)),
      nodes.current.get(flingKey.pivot(mark)),
      to
        .split(" ")
        .map((cell) => nodes.current.get(cell))
        .find(Boolean),
    ].filter((part) => !!part)
    const id = run.id
    if (parts.length < 5 || !defender || reducedMotion !== false) {
      land(id)
      return
    }
    const card = nodes.current.get(flingKey.card(defender))
    let live = true
    void Promise.all([...parts, ...(card ? [card] : [])].map(measure)).then(
      ([frame, sword, tip, pivot, end, beside]) => {
        if (!live) return
        const at = (box: Box): Point => ({
          x: box.x + box.width / 2 - frame.x,
          y: box.y + box.height / 2 - frame.y,
        })
        setBlade({
          id,
          mark,
          sword: at(sword),
          width: sword.width,
          tip: at(tip),
          pivot: at(pivot),
          to: at(end),
          half: { x: end.width / 2, y: end.height / 2 },
          card: beside && at(beside),
        })
      },
    )
    return () => {
      live = false
    }
  }, [from, seat, to, defender, run.id, run.phase, reducedMotion, land])
  return (
    <FlingContext.Provider value={fling}>
      <WaitingContext.Provider value={run.phase === "idle" ? undefined : defender}>
        {children}
      </WaitingContext.Provider>
      <View ref={overlay} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {blade && blade.id === run.id && defender && color ? (
          <Blade
            key={blade.id}
            {...blade}
            clock={clock}
            color={color}
            defender={defender}
            onThrow={throwing}
          />
        ) : null}
      </View>
    </FlingContext.Provider>
  )
}

/** why: a defender's grid keeps the totals it showed before the sword left until it lands, so the number changes on contact. */
export function useLandedValue<T>(defender: string, value: T): T {
  const waiting = useContext(WaitingContext) === defender
  const [shown, setShown] = useState(value)
  if (!waiting && shown !== value) setShown(value)
  return waiting ? shown : value
}

/** why: the thrower's mark winds away from its target, swings through as the sword leaves, and its inset sword stays out until the hit has landed. */
export function useThrow(mark: string | undefined) {
  const { clock, thrown } = useContext(FlingContext) ?? idle
  const turn = useDerivedValue(() => {
    const now = thrown.value
    return now && now.key === mark ? swing(clock.value, now.turn) : 0
  })
  const swordStyle = useAnimatedStyle(() => ({
    opacity:
      thrown.value?.key === mark
        ? Math.min(1, Math.max(0, (clock.value - RETURN_DELAY_MS) / RETURN_MS))
        : 1,
  }))
  return { turn, swordStyle }
}

/** why: the defender's card is knocked back and flushes red the moment the sword lands. */
export function useStrike(defender: string | undefined) {
  const { clock, struck } = useContext(FlingContext) ?? idle
  const hit = useDerivedValue(() =>
    defender && struck.value === defender ? impact(clock.value - LAND_MS) : 0,
  )
  const recoil = useAnimatedStyle(() => ({ transform: [{ scale: 1 - RECOIL * hit.value }] }))
  const flash = useAnimatedStyle(() => ({ opacity: FLASH * hit.value }))
  return { recoil, flash: [$flash, flash] }
}

type Box = { x: number; y: number; width: number; height: number }

/** why: where the inset sword sits when thrown, the cell it flies at, and the center of the card that cell sits on, in the overlay's space. */
type Throw = {
  id: number
  mark: string
  sword: Point
  width: number
  tip: Point
  pivot: Point
  to: Point
  half: Point
  card?: Point
}

function Blade({
  id,
  mark,
  sword,
  width,
  tip,
  pivot,
  to,
  half,
  card,
  clock,
  color,
  defender,
  onThrow,
}: Throw & {
  clock: SharedValue<number>
  color: string
  defender: string
  onThrow: (mark: string, id: number, turn: number, defender: string) => void
}) {
  const { turn, base, arm, release, control, slot, entry, into, wide, angles } = plan({
    sword,
    tip,
    pivot,
    to,
    half,
  })
  const start = width / SWORD_SIZE
  // why: a frame turned to the sword's last heading, centered on the slot, big enough to hold the whole board at any turn.
  const screen = useWindowDimensions()
  const span = 3 * Math.hypot(screen.width, screen.height)
  const middle = span / 2
  const across = (into * Math.PI) / 180
  // why: the card is knocked back about its center, so the slot, and the sword in it, ride along as if fixed to the grid.
  const pull = card ? { x: card.x - slot.x, y: card.y - slot.y } : { x: 0, y: 0 }
  useEffect(() => {
    onThrow(mark, id, turn, defender)
  }, [id, mark, turn, defender, onThrow])
  const anchored = useAnimatedStyle(() => {
    const scale = 1 - RECOIL * impact(clock.value - LAND_MS)
    return {
      transform: [
        { translateX: pull.x * (1 - scale) },
        { translateY: pull.y * (1 - scale) },
        { rotate: `${into}deg` },
        { scale },
      ],
    }
  })
  // why: once the tip reaches the slot, the frame cuts off everything past it, so the sword sinks out of sight tip first. Before then nothing is cut, since a curving sword can pass that line on its way.
  const cut = useAnimatedStyle(() => ({
    transform: [{ translateY: clock.value >= LAND_MS ? middle : 0 }],
  }))
  const style = useAnimatedStyle(() => {
    const ms = clock.value
    let x: number
    let y: number
    let scale: number
    if (ms < RELEASE_MS) {
      // why: until it lets go the sword rides the mark, turning about its center.
      const radians = (swing(ms, turn) * Math.PI) / 180
      x = pivot.x + arm.x * Math.cos(radians) - arm.y * Math.sin(radians)
      y = pivot.y + arm.x * Math.sin(radians) + arm.y * Math.cos(radians)
      scale = start
    } else if (ms < LAND_MS) {
      const u = Math.min(1, (ms - RELEASE_MS) / FLIGHT_MS)
      const p = flown(u)
      const q = 1 - p
      x = q * q * release.x + 2 * q * p * control.x + p * p * entry.x
      y = q * q * release.y + 2 * q * p * control.y + p * p * entry.y
      scale = start + (1 - start) * Math.min(1, u * 2)
    } else {
      // why: it slows as it sinks, until its pommel has passed the slot.
      const t = Math.min(1, (ms - LAND_MS) / SINK_MS)
      const depth = 2 * TIP * (1 - (1 - t) ** 3)
      x = entry.x + Math.sin(across) * depth
      y = entry.y - Math.cos(across) * depth
      scale = 1
    }
    const at = Math.min(ms / SAMPLE_MS, angles.length - 1)
    const low = Math.floor(at)
    const high = Math.min(low + 1, angles.length - 1)
    const angle = base + angles[low] + (angles[high] - angles[low]) * (at - low)
    // why: from the screen into the turned frame, then up by however much the cut has moved it down.
    const dx = x - slot.x
    const dy = y - slot.y
    const local = {
      x: middle + dx * Math.cos(across) + dy * Math.sin(across),
      y: middle - dx * Math.sin(across) + dy * Math.cos(across) - (ms >= LAND_MS ? middle : 0),
    }
    return {
      opacity: ms >= SUNK_MS ? 0 : 1,
      transform: [
        { translateX: local.x - SWORD_SIZE / 2 },
        { translateY: local.y - SWORD_SIZE / 2 },
        { rotate: `${angle - into}deg` },
        { scale },
      ],
    }
  })
  const opening = useAnimatedStyle(() => {
    const ms = clock.value
    const open =
      ms < SUNK_MS
        ? smooth((ms - (LAND_MS - SLOT_OPEN_MS)) / SLOT_OPEN_MS)
        : 1 - smooth((ms - SUNK_MS) / SLOT_CLOSE_MS)
    return { opacity: open, transform: [{ scaleX: open }] }
  })
  const lifted = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, (clock.value - RELEASE_MS) / (FLIGHT_MS / 3))),
  }))
  const outline = accessibleForeground(color)
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        $turned,
        { left: slot.x - middle, top: slot.y - middle, width: span, height: span },
        anchored,
      ]}
    >
      <Animated.View style={[$cut, cut]}>
        <Animated.View testID="commander-fling-blade" style={[$blade, style]}>
          <Sword size={SWORD_SIZE} color={color} outline={outline} />
          <Animated.View style={[StyleSheet.absoluteFill, lifted]}>
            <Sword size={SWORD_SIZE} color={vivid(color)} outline={outline} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
      <Animated.View
        testID="commander-fling-slot"
        style={[
          $slot,
          {
            left: middle - wide,
            top: middle - SLOT_THICKNESS / 2,
            width: 2 * wide,
            borderColor: `${outline}${SLOT_EDGE_ALPHA}`,
          },
          opening,
        ]}
      />
    </Animated.View>
  )
}

/** why: the worklets plugin turns worklet functions into consts, which do not hoist, so this comes before `swing`. */
function smooth(t: number) {
  "worklet"
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** why: how hard the card is knocked back, 0 to 1, `ms` after the sword lands. */
function impact(ms: number) {
  "worklet"
  if (ms < 0 || ms >= PEAK_MS + EASE_MS) return 0
  if (ms < PEAK_MS) return 1 - (1 - ms / PEAK_MS) ** 2
  return (1 - (ms - PEAK_MS) / EASE_MS) ** 3
}

/** why: how far along its path the sword is, `u` of the way through its flight. It leaves with the swing's speed and picks up more. */
function flown(u: number) {
  "worklet"
  return 0.3 * u + 0.7 * u * u
}

/** why: the mark's turn, in degrees, `ms` into a throw that swings `turn` (1 clockwise, -1 counterclockwise) toward its target. */
function swing(ms: number, turn: number) {
  "worklet"
  if (ms <= WIND_MS) return -turn * SWING * (1 - (1 - ms / WIND_MS) ** 2)
  if (ms <= SWUNG_MS) {
    return turn * (-SWING + SWING * (1 + OVERSHOOT) * smooth((ms - WIND_MS) / SWING_MS))
  }
  if (ms <= MARK_MS) return turn * SWING * OVERSHOOT * (1 - smooth((ms - SWUNG_MS) / SETTLE_MS))
  return 0
}

/** why: screen angle of a direction, 0 for straight up, clockwise positive like a rotate transform. */
function degrees({ x, y }: Point) {
  "worklet"
  return (Math.atan2(y, x) * 180) / Math.PI + 90
}

/** why: the throw's path and the sword's angle over it, relative to `base`, where it points in the mark. Before it lets go the angle chases the mark's swing plus a late lead toward the target; after, the direction of its path. It leaves along the heading the spring gave it and curves into the target, nose first; aimed straight at it, the curve is a line. */
function plan({
  sword,
  tip,
  pivot,
  to,
  half,
}: Pick<Throw, "sword" | "tip" | "pivot" | "to" | "half">) {
  // why: the sword's tip says which way it points on screen, whatever turns the seat and board apply.
  const up = { x: tip.x - sword.x, y: tip.y - sword.y }
  const toward = { x: to.x - pivot.x, y: to.y - pivot.y }
  const turn = up.x * toward.y - up.y * toward.x >= 0 ? 1 : -1
  const base = degrees(up)
  const arm = { x: sword.x - pivot.x, y: sword.y - pivot.y }
  const swung = swing(RELEASE_MS, turn)
  const release = add(pivot, spin(arm, swung))
  const chord = { x: to.x - release.x, y: to.y - release.y }
  const need = wrap(degrees(chord) - (base + swung))
  // why: only the way the mark swings, so the sword never turns against it.
  const lead = turn > 0 ? Math.min(Math.max(need, 0), LEAD) : Math.max(Math.min(need, 0), -LEAD)
  const reach = Math.hypot(chord.x, chord.y) * ARC
  const stiffness = SPRING * SPRING
  const damping = 2 * DAMPING * SPRING
  const angles: number[] = []
  let control: Point | undefined
  let slot = to
  let entry = to
  let into = 0
  let wide = SLOT_WIDTH / 2
  let angle = 0
  let speed = 0
  for (let ms = 0; ms <= SUNK_MS; ms++) {
    let target: number
    if (ms < RELEASE_MS) {
      const t = (ms - WIND_MS) / (RELEASE_MS - WIND_MS)
      target = swing(ms, turn) + lead * smooth((t - LEAD_FROM) / (1 - LEAD_FROM))
    } else {
      if (!control) {
        const heading = heads(base + angle)
        control = { x: release.x + heading.x * reach, y: release.y + heading.y * reach }
        // why: the sword arrives on a line through the cell's center. The slot sits on that line as far out as it can with both its ends inside the cell, so it lands on the side the sword comes from, and the path ends with the tip on it.
        into = degrees({ x: to.x - control.x, y: to.y - control.y })
        const last = heads(into)
        const room = { x: half.x - SLOT_MARGIN, y: half.y - SLOT_MARGIN }
        wide = Math.max(0, Math.min(wide, room.x, room.y))
        const inside = Math.max(
          0,
          Math.min(
            last.x === 0 ? Infinity : (room.x - Math.abs(last.y) * wide) / Math.abs(last.x),
            last.y === 0 ? Infinity : (room.y - Math.abs(last.x) * wide) / Math.abs(last.y),
          ),
        )
        slot = { x: to.x - last.x * inside, y: to.y - last.y * inside }
        entry = { x: slot.x - last.x * TIP, y: slot.y - last.y * TIP }
      }
      const p = flown(Math.min(1, (ms - RELEASE_MS) / FLIGHT_MS))
      const path =
        ms < LAND_MS
          ? degrees({
              x: (1 - p) * (control.x - release.x) + p * (entry.x - control.x),
              y: (1 - p) * (control.y - release.y) + p * (entry.y - control.y),
            })
          : into
      target = angle + wrap(path - base - angle)
    }
    speed += (stiffness * (target - angle) - damping * speed) / 1000
    angle += speed / 1000
    if (ms % SAMPLE_MS === 0) angles.push(angle)
  }
  return {
    turn,
    base,
    arm,
    release,
    control: control ?? release,
    slot,
    entry,
    into,
    wide,
    angles,
  }
}

/** why: the unit direction a screen angle points, the inverse of `degrees`. */
function heads(angle: number): Point {
  const radians = (angle * Math.PI) / 180
  return { x: Math.sin(radians), y: -Math.cos(radians) }
}

/** why: `color` with its saturation pushed toward full and its lightness pulled toward the middle, the same hue but louder. */
function vivid(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
  const high = Math.max(r, g, b)
  const low = Math.min(r, g, b)
  const light = (high + low) / 2
  const chroma = high - low
  const hue =
    chroma === 0
      ? 0
      : high === r
        ? ((g - b) / chroma + 6) % 6
        : high === g
          ? (b - r) / chroma + 2
          : (r - g) / chroma + 4
  const saturation = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * light - 1))
  const s = saturation + (1 - saturation) * SATURATE
  const l = light + (0.5 - light) * MIDTONE
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs((hue % 2) - 1))
  const [red, green, blue] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.floor(hue) % 6]
  const hex = (channel: number) =>
    Math.round((channel + l - c / 2) * 255)
      .toString(16)
      .padStart(2, "0")
  return `#${hex(red)}${hex(green)}${hex(blue)}`
}

function add(a: Point, b: Point): Point {
  return { x: a.x + b.x, y: a.y + b.y }
}

function wrap(angle: number) {
  return ((((angle + 180) % 360) + 360) % 360) - 180
}

function spin({ x, y }: Point, angle: number): Point {
  const radians = (angle * Math.PI) / 180
  return {
    x: x * Math.cos(radians) - y * Math.sin(radians),
    y: x * Math.sin(radians) + y * Math.cos(radians),
  }
}

function measure(node: View) {
  return new Promise<Box>((resolve) =>
    node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height })),
  )
}

const $blade: ViewStyle = {
  position: "absolute",
  left: 0,
  top: 0,
  width: SWORD_SIZE,
  height: SWORD_SIZE,
}

const $turned: ViewStyle = { position: "absolute" }

const $cut: ViewStyle = { ...StyleSheet.absoluteFill, overflow: "hidden" }

const $slot: ViewStyle = {
  position: "absolute",
  height: SLOT_THICKNESS,
  borderRadius: SLOT_THICKNESS / 2,
  borderWidth: SLOT_EDGE,
  backgroundColor: HIT_RED,
}

const $flash: ViewStyle = {
  ...StyleSheet.absoluteFill,
  zIndex: 20,
  backgroundColor: HIT_RED,
}
