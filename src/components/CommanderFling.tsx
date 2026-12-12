import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
/** why: `turn` is which way the thrower swings toward its target: 1 clockwise on screen, -1 counterclockwise. `winding` is true during the interruptible pull-back before release, while the mark still holds its own inset sword. `planted` keeps the inset sword out of the mark while it sits planted on a defender's −. `aim` is the signed degree delta the mark rotates to face a planted throw's launch heading. */
type Beat =
  | { key: string; id: number; turn: number; winding?: boolean; planted?: boolean; aim?: number }
  | undefined

/** why: the mark that threw, the seats it struck, and one clock for the whole volley, as shared values so the mark, every sword and every hit card move in step on the UI thread without re-rendering the board. */
type Fling = {
  anchor: (key: string) => Anchor
  clock: SharedValue<number>
  thrown: SharedValue<Beat>
  struck: SharedValue<readonly string[]>
}

type WaitingStore = {
  gridState: (defender: string) => string
  isDeltaHeld: (defender: string) => boolean
  isThrowing: (playerId: string) => boolean
  subscribe: (listener: () => void) => () => void
  sync: (
    flying: ReadonlyMap<string, number>,
    pending: ReadonlyMap<string, number>,
    lingering: ReadonlySet<string>,
    throwingAttacker: string | undefined,
  ) => void
  notify: () => void
}

function createWaitingStore(): WaitingStore {
  let flying: ReadonlyMap<string, number> = new Map()
  let pending: ReadonlyMap<string, number> = new Map()
  let lingering: ReadonlySet<string> = new Set()
  let throwingAttacker: string | undefined
  const listeners = new Set<() => void>()
  return {
    gridState: (defender) => `${flying.get(defender) ?? 0}:${pending.get(defender) ?? 0}`,
    isDeltaHeld: (defender) =>
      flying.has(defender) || pending.has(defender) || lingering.has(defender),
    isThrowing: (playerId) => throwingAttacker === playerId,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    sync: (nextFlying, nextPending, nextLingering, nextThrowing) => {
      flying = nextFlying
      pending = nextPending
      lingering = nextLingering
      throwingAttacker = nextThrowing
    },
    notify: () => {
      for (const listener of listeners) listener()
    },
  }
}

const NO_WAITING: WaitingStore = {
  gridState: () => "0:0",
  isDeltaHeld: () => false,
  isThrowing: () => false,
  subscribe: () => () => {},
  sync: () => {},
  notify: () => {},
}

const FlingContext = createContext<Fling | undefined>(undefined)
const WaitingContext = createContext<WaitingStore>(NO_WAITING)

/** why: marks and grid cells the sword can leave from or land on, keyed by `flingKey`. */
export function useFlingAnchors() {
  return useContext(FlingContext)?.anchor
}

/** why: a seat with one mark answers for either commander, so a flight looks for the split mark first and then the seat's one mark. A mark registers its inset sword under its key, plus the sword's tip and the mark's pivot. */
export const flingKey = {
  mark: (playerId: string, partner: boolean) => `mark:${playerId}:${partner ? 1 : 0}`,
  seat: (playerId: string) => `mark:${playerId}`,
  cell: (defenderId: string, attackerId: string) => `cell:${defenderId}:${attackerId}`,
  minus: (defenderId: string) => `minus:${defenderId}`,
  tip: (mark: string) => `${mark}:tip`,
  pivot: (mark: string) => `${mark}:pivot`,
  card: (defenderId: string) => `card:${defenderId}`,
}

/** why: how long an armed − burst pauses before the attacker starts its pull-back wind-up. */
export const TAP_SETTLE_MS = 900
/** why: how long the armed mark pulls back as a visible telegraph before releasing all swords; another − during this eases back and restarts the settle pause. */
export const WIND_HOLD_MS = 450
const WIND_BACK_MS = 150
/** why: how long each hit defender's −N life delta badge lingers after the swords land. */
export const DELTA_AFTER_LAND_MS = 450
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
const NO_STRUCK: readonly string[] = []
const idle = {
  clock: makeMutable(END_MS),
  thrown: makeMutable<Beat>(undefined),
  struck: makeMutable<readonly string[]>(NO_STRUCK),
}

export type FlightTarget = {
  defender: string
  cells: readonly string[]
  amount: number
}

export type Flight = {
  attacker: string
  partner: boolean
  color: string
  targets: readonly FlightTarget[]
  wait?: boolean
}

export type PlantFlight = {
  id: number
  attacker: string
  partner: boolean
  defender: string
  color: string
}

type MeasuredTarget = {
  defender: string
  to: Point
  half: Point
  card?: Point
}

type Volley = {
  id: number
  attacker: string
  mark: string
  color: string
  turn: number
  sword: Point
  width: number
  tip: Point
  pivot: Point
  targets: readonly MeasuredTarget[]
  startedFromWind: boolean
  released: boolean
  landed: boolean
  ended: boolean
  /** why: a planted throw lands on the defender's − button and hands off to the planted sword there, without cutting a red slot or sinking. */
  plantId?: number
  flightMs?: number
  frameSize?: Point
  aim?: number
}

/** why: when a − is labeled, the attacker's mark winds back and throws its inset sword at each hit defender's cell. Each held cell keeps its old total and −N life delta until the swords land. A mark tap throws right away; armed − taps wait to settle, telegraph with a pull-back that holds if another tap lands, and then throw to every hit defender at once. */
export function CommanderFling({
  flight,
  plant,
  onRelease,
  onPlantLand,
  children,
}: {
  flight?: Flight
  plant?: PlantFlight
  onRelease?: () => void
  onPlantLand?: (id: number) => void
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
  const [waitingStore] = useState(createWaitingStore)
  const clock = useSharedValue(END_MS)
  const thrown = useSharedValue<Beat>(undefined)
  const struck = useSharedValue<readonly string[]>(NO_STRUCK)
  const fling = useMemo(() => ({ anchor, clock, thrown, struck }), [anchor, clock, thrown, struck])
  const overlay = useRef<View>(null)
  const onReleaseRef = useRef(onRelease)
  const onPlantLandRef = useRef(onPlantLand)
  useLayoutEffect(() => {
    onReleaseRef.current = onRelease
    onPlantLandRef.current = onPlantLand
  })
  const reducedMotion = useReducedMotion()
  const from = flight && flingKey.mark(flight.attacker, flight.partner)
  const seat = flight && flingKey.seat(flight.attacker)
  const targets = flight?.targets ?? NO_TARGETS
  const hasTargets = !!flight && targets.length > 0
  const wait = !!flight?.wait
  const attackerKey = hasTargets ? `${from}` : undefined
  const targetsKey = hasTargets
    ? targets.map((t) => `${t.defender}:${t.cells.join(",")}:${t.amount}`).join("|")
    : ""
  const defendersKey = hasTargets ? targets.map((t) => t.defender).join(" ") : ""
  const totalAmount = hasTargets ? targets.reduce((sum, t) => sum + t.amount, 0) : 0
  const color = flight?.color

  // why: set while rendering, not in an effect, so the grid never draws the new total before its sword has left.
  const [run, setRun] = useState<{
    attackerKey?: string
    targetsKey: string
    defendersKey: string
    totalAmount: number
    id: number
    phase: "idle" | "waiting" | "winding" | "throwing"
  }>({
    targetsKey: "",
    defendersKey: "",
    totalAmount: 0,
    id: 0,
    phase: "idle",
  })

  if (!hasTargets) {
    if (run.attackerKey !== undefined || run.phase !== "idle") {
      setRun({
        attackerKey: undefined,
        targetsKey: "",
        defendersKey: "",
        totalAmount: 0,
        id: run.id + 1,
        phase: "idle",
      })
    }
  } else if (run.attackerKey !== attackerKey || run.targetsKey !== targetsKey) {
    const sameDefenders = run.attackerKey === attackerKey && run.defendersKey === defendersKey
    const decreasedInOrAfterFlight =
      sameDefenders &&
      totalAmount < run.totalAmount &&
      (run.phase === "idle" || run.phase === "throwing")
    setRun({
      attackerKey,
      targetsKey,
      defendersKey,
      totalAmount,
      id: decreasedInOrAfterFlight ? run.id : run.id + 1,
      phase: decreasedInOrAfterFlight ? run.phase : wait ? "waiting" : "throwing",
    })
  }

  const [activeVolley, setActiveVolley] = useState<Volley>()
  const [lingeringTick, setLingeringTick] = useState(0)
  const lingeringRef = useRef(new Set<string>())
  const lingerTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const clearLinger = useCallback((defender: string) => {
    const existing = lingerTimers.current.get(defender)
    if (existing !== undefined) {
      clearTimeout(existing)
      lingerTimers.current.delete(defender)
    }
    lingeringRef.current.delete(defender)
  }, [])

  const startLinger = useCallback((defenders: readonly string[]) => {
    let changed = false
    for (const defender of defenders) {
      const existing = lingerTimers.current.get(defender)
      if (existing !== undefined) clearTimeout(existing)
      if (!lingeringRef.current.has(defender)) {
        lingeringRef.current.add(defender)
        changed = true
      }
      lingerTimers.current.set(
        defender,
        setTimeout(() => {
          lingerTimers.current.delete(defender)
          if (lingeringRef.current.delete(defender)) setLingeringTick((n) => n + 1)
        }, DELTA_AFTER_LAND_MS),
      )
    }
    if (changed) setLingeringTick((n) => n + 1)
  }, [])

  useEffect(() => {
    const timers = lingerTimers.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const notifyPlantContact = useCallback((plantId: number) => {
    onPlantLandRef.current?.(plantId)
  }, [])

  const land = useCallback(
    (id: number, defenders?: readonly string[], plantId?: number) => {
      if (plantId !== undefined) {
        onPlantLandRef.current?.(plantId)
        setActiveVolley((current) => (current?.id === id ? undefined : current))
        return
      }
      if (defenders?.length) startLinger(defenders)
      setActiveVolley((current) =>
        current && current.id === id && !current.landed ? { ...current, landed: true } : current,
      )
      setRun((current) =>
        current.id === id && current.phase === "throwing" ? { ...current, phase: "idle" } : current,
      )
    },
    [startLinger],
  )

  const finishThrow = useCallback((id: number) => {
    setActiveVolley((current) => (current?.id === id ? undefined : current))
  }, [])

  const measureTargets = useCallback(
    (
      markFrom: string,
      markSeat: string,
      list: readonly FlightTarget[],
      anchorKind: "cell" | "minus" = "cell",
    ): Promise<
      | Omit<
          Volley,
          "id" | "attacker" | "color" | "startedFromWind" | "released" | "landed" | "ended"
        >
      | undefined
    > => {
      const mark = nodes.current.has(markFrom) ? markFrom : markSeat
      const frameNode = overlay.current
      const swordNode = nodes.current.get(mark)
      const tipNode = nodes.current.get(flingKey.tip(mark))
      const pivotNode = nodes.current.get(flingKey.pivot(mark))
      if (!frameNode || !swordNode || !tipNode || !pivotNode) return Promise.resolve(undefined)
      const entries = list.flatMap((target) => {
        const cellNode =
          (anchorKind === "minus"
            ? nodes.current.get(flingKey.minus(target.defender))
            : undefined) ??
          target.cells
            .map((cell) => nodes.current.get(flingKey.cell(target.defender, cell)))
            .find(Boolean)
        if (!cellNode) return []
        return [
          {
            defender: target.defender,
            cellNode,
            cardNode: nodes.current.get(flingKey.card(target.defender)),
          },
        ]
      })
      if (entries.length === 0) return Promise.resolve(undefined)
      const boxes: Promise<Box | undefined>[] = [
        measure(frameNode),
        measure(swordNode),
        measure(tipNode),
        measure(pivotNode),
      ]
      for (const entry of entries) {
        boxes.push(measure(entry.cellNode))
        boxes.push(entry.cardNode ? measure(entry.cardNode) : Promise.resolve(undefined))
      }
      return Promise.all(boxes).then(([frame, swordBox, tipBox, pivotBox, ...rest]) => {
        if (!frame || !swordBox || !tipBox || !pivotBox) return undefined
        const at = (box: Box): Point => ({
          x: box.x + box.width / 2 - frame.x,
          y: box.y + box.height / 2 - frame.y,
        })
        const sword = at(swordBox)
        const tip = at(tipBox)
        const pivot = at(pivotBox)
        const measured: MeasuredTarget[] = entries.flatMap((entry, index) => {
          const end = rest[index * 2]
          const beside = rest[index * 2 + 1]
          if (!end) return []
          return [
            {
              defender: entry.defender,
              to: at(end),
              half: { x: end.width / 2, y: end.height / 2 },
              card: beside && at(beside),
            },
          ]
        })
        if (measured.length === 0) return undefined
        const up = { x: tip.x - sword.x, y: tip.y - sword.y }
        let sumX = 0
        let sumY = 0
        for (const item of measured) {
          const dx = item.to.x - pivot.x
          const dy = item.to.y - pivot.y
          const dist = Math.hypot(dx, dy)
          if (dist > 0) {
            sumX += dx / dist
            sumY += dy / dist
          }
        }
        const toward =
          Math.hypot(sumX, sumY) > 1e-3
            ? { x: sumX, y: sumY }
            : { x: measured[0].to.x - pivot.x, y: measured[0].to.y - pivot.y }
        const turn = up.x * toward.y - up.y * toward.x >= 0 ? 1 : -1
        return {
          mark,
          sword,
          width: swordBox.width,
          tip,
          pivot,
          turn,
          targets: measured,
          frameSize: { x: frame.width, y: frame.height },
        }
      })
    },
    [],
  )

  const pendingMap = new Map<string, number>()
  if (run.phase !== "idle" && hasTargets) {
    for (const target of targets) pendingMap.set(target.defender, run.id)
  }
  const flyingMap = new Map<string, number>()
  if (activeVolley && !activeVolley.landed) {
    for (const target of activeVolley.targets) flyingMap.set(target.defender, activeVolley.id)
  }
  const throwingAttacker = activeVolley && !activeVolley.ended ? activeVolley.attacker : undefined
  waitingStore.sync(flyingMap, pendingMap, lingeringRef.current, throwingAttacker)
  const pendingKey = [...pendingMap.keys()].join(" ")
  const storeKey = `${[...flyingMap.entries()].map(([k, v]) => `${k}=${v}`).join(",")}|${[...pendingMap.entries()].map(([k, v]) => `${k}=${v}`).join(",")}|${lingeringTick}|${throwingAttacker ?? ""}`
  useLayoutEffect(() => {
    if (pendingKey) {
      for (const defender of pendingKey.split(" ")) clearLinger(defender)
    }
    waitingStore.notify()
  }, [storeKey, pendingKey, clearLinger, waitingStore])

  // why: cancel an unreleased (unarmed) volley when its hit is taken back or relabeled, or any volley if reduced motion turns on. A released armed volley finishes flying after onRelease disarms the attacker.
  useEffect(() => {
    if (reducedMotion !== false) {
      cancelAnimation(clock)
      clock.set(END_MS)
      setActiveVolley((current) => {
        if (current && !current.landed) startLinger(current.targets.map((t) => t.defender))
        return undefined
      })
      return
    }
    if (run.phase === "idle") {
      setActiveVolley((current) => {
        if (!current || current.released || current.landed) return current
        cancelAnimation(clock)
        clock.set(END_MS)
        return undefined
      })
      if (thrown.value?.winding) {
        cancelAnimation(clock)
        clock.set(withTiming(0, { duration: WIND_BACK_MS, easing: Easing.out(Easing.quad) }))
      }
    }
  }, [run.phase, run.id, reducedMotion, clock, thrown, startLinger])

  // why: settle pause for armed taps; eases back any interrupted pull-back, retires previous landed blades or superseded unreleased throws before a new wind-up reuses the clock, and advances to wind-up (or settles directly under reduced motion).
  useEffect(() => {
    if (run.phase !== "waiting") return
    setActiveVolley((current) => {
      if (!current) return undefined
      if (current.landed) return undefined
      if (!current.released) {
        cancelAnimation(clock)
        clock.set(END_MS)
        return undefined
      }
      return current
    })
    if (thrown.value?.winding) {
      cancelAnimation(clock)
      clock.set(withTiming(0, { duration: WIND_BACK_MS, easing: Easing.out(Easing.quad) }))
    }
    const id = run.id
    const defenders = targets.map((t) => t.defender)
    const timer = setTimeout(() => {
      if (reducedMotion !== false) {
        startLinger(defenders)
        setRun((current) => (current.id === id ? { ...current, phase: "idle" } : current))
        onReleaseRef.current?.()
        return
      }
      setRun((current) =>
        current.id === id && current.phase === "waiting"
          ? { ...current, phase: "winding" }
          : current,
      )
    }, TAP_SETTLE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: run.id identifies this exact waiting snapshot.
  }, [run.id, run.phase, reducedMotion, clock, thrown, startLinger])

  // why: armed wind-up telegraph — pulls the attacker mark back for WIND_HOLD_MS; if uninterrupted, releases all swords simultaneously from that exact cocked angle.
  useEffect(() => {
    if (run.phase !== "winding" || !flight || !from || !seat || !color || !hasTargets) return
    const id = run.id
    const attacker = flight.attacker
    const defenders = targets.map((t) => t.defender)
    let live = true
    let windTimer: ReturnType<typeof setTimeout> | undefined
    setActiveVolley((current) => {
      if (!current) return undefined
      if (!current.landed) startLinger(current.targets.map((t) => t.defender))
      return undefined
    })
    void measureTargets(from, seat, targets).then((measured) => {
      if (!live) return
      if (!measured || reducedMotion !== false) {
        startLinger(defenders)
        setRun((current) => (current.id === id ? { ...current, phase: "idle" } : current))
        onReleaseRef.current?.()
        return
      }
      thrown.set({ key: measured.mark, id, turn: measured.turn, winding: true })
      cancelAnimation(clock)
      clock.set(0)
      clock.set(withTiming(WIND_MS, { duration: WIND_HOLD_MS, easing: Easing.out(Easing.quad) }))
      windTimer = setTimeout(() => {
        if (!live) return
        setActiveVolley({
          ...measured,
          id,
          attacker,
          color,
          startedFromWind: true,
          released: true,
          landed: false,
          ended: false,
        })
        setRun((current) => (current.id === id ? { ...current, phase: "idle" } : current))
        onReleaseRef.current?.()
      }, WIND_HOLD_MS)
    })
    return () => {
      live = false
      clearTimeout(windTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: run.id identifies this exact wind-up snapshot.
  }, [run.id, run.phase, reducedMotion])

  // why: unarmed mark tap throws right away without a settle pause or pull-back hold.
  useEffect(() => {
    if (run.phase !== "throwing" || !flight || !from || !seat || !color || !hasTargets) return
    const id = run.id
    const attacker = flight.attacker
    const defenders = targets.map((t) => t.defender)
    if (reducedMotion !== false) {
      land(id, defenders)
      return
    }
    let live = true
    void measureTargets(from, seat, targets).then((measured) => {
      if (!live) return
      if (!measured) {
        land(id, defenders)
        return
      }
      setActiveVolley({
        ...measured,
        id,
        attacker,
        color,
        startedFromWind: false,
        released: false,
        landed: false,
        ended: false,
      })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: run.id identifies this exact throw snapshot.
  }, [run.id, run.phase, reducedMotion])

  // why: plant throw — when a player picks a defender from the attacker's picker, throw the sword straight to the defender's − button and keep the inset sword out while it sits planted there.
  const lastPlantId = useRef(0)
  useEffect(() => {
    if (!plant) {
      if (thrown.value?.planted) {
        thrown.set({ ...thrown.value, planted: false })
        cancelAnimation(clock)
        clock.set(RETURN_DELAY_MS)
        clock.set(withTiming(END_MS, { duration: RETURN_MS, easing: Easing.out(Easing.quad) }))
      }
      setActiveVolley((current) => (current?.plantId !== undefined ? undefined : current))
      return
    }
    if (reducedMotion !== false) {
      lastPlantId.current = plant.id
      onPlantLandRef.current?.(plant.id)
      return
    }
    if (plant.id === lastPlantId.current) return
    lastPlantId.current = plant.id
    const plantId = plant.id
    const plantFrom = flingKey.mark(plant.attacker, plant.partner)
    const plantSeat = flingKey.seat(plant.attacker)
    let live = true
    void measureTargets(
      plantFrom,
      plantSeat,
      [{ defender: plant.defender, cells: [plant.attacker], amount: 1 }],
      "minus",
    ).then((measured) => {
      if (!live) return
      if (!measured) {
        onPlantLandRef.current?.(plantId)
        return
      }
      const firstTarget = measured.targets[0]
      let aim: number | undefined
      let turn = measured.turn
      let arcLength = firstTarget
        ? Math.hypot(firstTarget.to.x - measured.sword.x, firstTarget.to.y - measured.sword.y)
        : 300
      if (firstTarget?.card) {
        const curve = plantArchCurve(
          measured.sword,
          firstTarget.to,
          firstTarget.card,
          measured.frameSize,
        )
        const base = degrees({
          x: measured.tip.x - measured.sword.x,
          y: measured.tip.y - measured.sword.y,
        })
        const launchAngle = degrees({
          x: curve.c1.x - measured.sword.x,
          y: curve.c1.y - measured.sword.y,
        })
        aim = wrap(launchAngle - base)
        turn = aim >= 0 ? 1 : -1
        arcLength = buildCubicArcLut(measured.sword, curve.c1, curve.c2, firstTarget.to).length
      }
      const plantFlightMs = Math.round(Math.min(780, Math.max(360, 140 + arcLength * 0.72)))
      setActiveVolley({
        ...measured,
        turn,
        id: -plantId,
        attacker: plant.attacker,
        color: plant.color,
        startedFromWind: false,
        released: true,
        landed: false,
        ended: false,
        plantId,
        flightMs: plantFlightMs,
        aim,
      })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: plant.id launches one plant throw per selection.
  }, [plant?.id, !!plant, reducedMotion])

  // why: one clock drives the thrower's swing, every sword in the volley, and every hit card's recoil/flash in lockstep.
  useEffect(() => {
    if (!activeVolley) return
    const { id, mark, turn, startedFromWind, targets: volleyTargets, plantId, aim } = activeVolley
    const defenders = volleyTargets.map((target) => target.defender)
    const startMs = startedFromWind ? WIND_MS : 0
    thrown.set({ key: mark, id, turn, winding: false, planted: plantId !== undefined, aim })
    struck.set(plantId !== undefined ? NO_STRUCK : defenders)
    cancelAnimation(clock)
    clock.set(startMs)
    if (plantId !== undefined) {
      const plantLandMs = RELEASE_MS + (activeVolley.flightMs ?? FLIGHT_MS)
      // why: fire `onPlantLand` right as the sword overlaps the defender's − so the plain − swaps into the pulling pill before the flying blade clears, leaving zero frames of plain − after contact.
      const contactMs = Math.max(startMs, plantLandMs - PLANT_CONTACT_LEAD_MS)
      clock.set(
        withSequence(
          withTiming(
            contactMs,
            { duration: contactMs - startMs, easing: Easing.linear },
            (finished) => {
              if (finished) runOnJS(notifyPlantContact)(plantId)
            },
          ),
          withTiming(
            plantLandMs,
            { duration: plantLandMs - contactMs, easing: Easing.linear },
            (finished) => {
              if (finished) runOnJS(land)(id, defenders, plantId)
            },
          ),
        ),
      )
      return
    }
    clock.set(
      withSequence(
        withTiming(LAND_MS, { duration: LAND_MS - startMs, easing: Easing.linear }, (finished) => {
          if (finished) runOnJS(land)(id, defenders)
        }),
        withTiming(END_MS, { duration: END_MS - LAND_MS, easing: Easing.linear }, (finished) => {
          if (finished) runOnJS(finishThrow)(id)
        }),
      ),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: activeVolley.id starts one clock per launched volley.
  }, [activeVolley?.id])

  return (
    <FlingContext.Provider value={fling}>
      <WaitingContext.Provider value={waitingStore}>{children}</WaitingContext.Provider>
      <View ref={overlay} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {activeVolley
          ? activeVolley.targets.map((target, index) => (
              <Blade
                key={`${activeVolley.id}:${target.defender}`}
                id={activeVolley.id}
                mark={activeVolley.mark}
                sword={activeVolley.sword}
                width={activeVolley.width}
                tip={activeVolley.tip}
                pivot={activeVolley.pivot}
                to={target.to}
                half={target.half}
                card={target.card}
                sharedTurn={activeVolley.turn}
                primary={index === 0}
                clock={clock}
                thrown={thrown}
                color={activeVolley.color}
                planting={activeVolley.plantId !== undefined}
                bounds={activeVolley.frameSize}
                aim={activeVolley.aim}
                flightMs={activeVolley.flightMs}
              />
            ))
          : null}
      </View>
    </FlingContext.Provider>
  )
}

const NO_TARGETS: readonly FlightTarget[] = []

function parseGridState(state: string): readonly [number, number] {
  const sep = state.indexOf(":")
  return [Number(state.slice(0, sep)), Number(state.slice(sep + 1))]
}

/** why: a defender's grid keeps the totals it showed before the sword left until it lands, so the number changes on contact; when a newer volley overlaps an airborne sword on the same defender, the first impact reveals the first volley's total while holding the newer damage. */
export function useLandedValue<T>(defender: string, value: T): T {
  const store = useContext(WaitingContext)
  const state = useSyncExternalStore(
    store.subscribe,
    () => store.gridState(defender),
    () => "0:0",
  )
  const [flying, pending] = parseGridState(state)
  const [cell, setCell] = useState<{
    shown: T
    lastValue: T
    flying: number
    pending: number
    revealOnLand?: { value: T }
  }>({ shown: value, lastValue: value, flying, pending })

  let next = cell
  if (flying === 0 && pending === 0) {
    if (
      cell.shown !== value ||
      cell.lastValue !== value ||
      cell.flying !== 0 ||
      cell.pending !== 0 ||
      cell.revealOnLand
    ) {
      next = { shown: value, lastValue: value, flying: 0, pending: 0 }
    }
  } else {
    let shown = cell.shown
    let revealOnLand = cell.revealOnLand
    if (flying !== 0 && pending !== 0 && cell.pending === 0) {
      revealOnLand = { value: cell.lastValue }
    }
    if (
      cell.flying !== 0 &&
      flying !== cell.flying &&
      (flying === 0 ? pending !== 0 : true) &&
      revealOnLand
    ) {
      shown = revealOnLand.value
      revealOnLand = undefined
    }
    if (
      shown !== cell.shown ||
      value !== cell.lastValue ||
      flying !== cell.flying ||
      pending !== cell.pending ||
      revealOnLand !== cell.revealOnLand
    ) {
      next = { shown, lastValue: value, flying, pending, revealOnLand }
    }
  }
  if (next !== cell) setCell(next)
  return next.shown
}

/** why: keeps a defender's −N life delta visible (and above the elimination scrim on lethal hits) while an attack is pending, in flight, and briefly after contact. */
export function useHoldingDelta(defender: string | undefined): boolean {
  const store = useContext(WaitingContext)
  return useSyncExternalStore(
    store.subscribe,
    () => (defender ? store.isDeltaHeld(defender) : false),
    () => false,
  )
}

/** why: keeps split partner marks and their anchor keys stable until the throw finishes, even after onRelease disarms the attacker. */
export function useThrowingAttacker(playerId: string | undefined): boolean {
  const store = useContext(WaitingContext)
  return useSyncExternalStore(
    store.subscribe,
    () => (playerId ? store.isThrowing(playerId) : false),
    () => false,
  )
}

/** why: the thrower's mark winds away from its target, swings through as the sword leaves, and its inset sword stays out until the hit has landed. */
export function useThrow(mark: string | undefined) {
  const { clock, thrown } = useContext(FlingContext) ?? idle
  const turn = useDerivedValue(() => {
    const now = thrown.value
    return now && now.key === mark ? swing(clock.value, now.turn, now.aim) : 0
  })
  const swordStyle = useAnimatedStyle(() => {
    const now = thrown.value
    if (!now || now.key !== mark || now.winding) return { opacity: 1 }
    if (now.planted) return { opacity: 0 }
    return { opacity: Math.min(1, Math.max(0, (clock.value - RETURN_DELAY_MS) / RETURN_MS)) }
  })
  return { turn, swordStyle }
}

function includes(list: readonly string[], id: string) {
  "worklet"
  for (let i = 0; i < list.length; i++) if (list[i] === id) return true
  return false
}

/** why: each struck defender's card is knocked back and flushes red the moment the swords land. */
export function useStrike(defender: string | undefined) {
  const { clock, struck } = useContext(FlingContext) ?? idle
  const hit = useDerivedValue(() =>
    defender && includes(struck.value, defender) ? impact(clock.value - LAND_MS) : 0,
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
  sword,
  width,
  tip,
  pivot,
  to,
  half,
  card,
  sharedTurn,
  primary,
  clock,
  thrown,
  color,
  planting,
  bounds,
  aim,
  flightMs = FLIGHT_MS,
}: Throw & {
  sharedTurn: number
  primary: boolean
  clock: SharedValue<number>
  thrown: SharedValue<Beat>
  color: string
  planting?: boolean
  bounds?: Point
  aim?: number
  flightMs?: number
}) {
  const landMs = RELEASE_MS + flightMs
  const { base, arm, release, control, control2, arcLut, slot, entry, into, wide, angles } = plan({
    sword,
    tip,
    pivot,
    to,
    half,
    forcedTurn: sharedTurn,
    alignToward: planting ? card : undefined,
    bounds,
    aim,
    flightMs,
  })
  const start = width / SWORD_SIZE
  // why: a frame turned to the sword's last heading, centered on the slot, big enough to hold the whole board at any turn.
  const screen = useWindowDimensions()
  const span = 3 * Math.hypot(screen.width, screen.height)
  const middle = span / 2
  const across = (into * Math.PI) / 180
  // why: the card is knocked back about its center, so the slot, and the sword in it, ride along as if fixed to the grid.
  const pull = card ? { x: card.x - slot.x, y: card.y - slot.y } : { x: 0, y: 0 }
  const anchored = useAnimatedStyle(() => {
    const scale = planting ? 1 : 1 - RECOIL * impact(clock.value - landMs)
    return {
      transform: [
        { translateX: pull.x * (1 - scale) },
        { translateY: pull.y * (1 - scale) },
        { rotate: `${into}deg` },
        { scale },
      ],
    }
  })
  // why: once the tip reaches the slot, the frame cuts off everything past it, so the sword sinks out of sight tip first. Before then nothing is cut, since a curving sword can pass that line on its way. Planted throws never sink into a slot.
  const cut = useAnimatedStyle(() => ({
    transform: [{ translateY: !planting && clock.value >= landMs ? middle : 0 }],
  }))
  const style = useAnimatedStyle(() => {
    const ms = clock.value
    let x: number
    let y: number
    let scale: number
    if (ms < RELEASE_MS) {
      // why: until it lets go the sword rides the mark, turning about its center.
      const radians = (swing(ms, sharedTurn, aim) * Math.PI) / 180
      x = pivot.x + arm.x * Math.cos(radians) - arm.y * Math.sin(radians)
      y = pivot.y + arm.x * Math.sin(radians) + arm.y * Math.cos(radians)
      scale = start
    } else if (ms < landMs) {
      const u = Math.min(1, (ms - RELEASE_MS) / flightMs)
      const p = control2 ? plantFlown(u) : flown(u)
      if (control2) {
        const t = arcLut ? sampleArc(arcLut, p) : p
        const q = 1 - t
        x =
          q * q * q * release.x +
          3 * q * q * t * control.x +
          3 * q * t * t * control2.x +
          t * t * t * entry.x
        y =
          q * q * q * release.y +
          3 * q * q * t * control.y +
          3 * q * t * t * control2.y +
          t * t * t * entry.y
      } else {
        const q = 1 - p
        x = q * q * release.x + 2 * q * p * control.x + p * p * entry.x
        y = q * q * release.y + 2 * q * p * control.y + p * p * entry.y
      }
      scale = start + (1 - start) * Math.min(1, u * 2)
    } else {
      // why: it slows as it sinks, until its pommel has passed the slot.
      const t = Math.min(1, (ms - landMs) / SINK_MS)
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
      y:
        middle -
        dx * Math.sin(across) +
        dy * Math.cos(across) -
        (!planting && ms >= landMs ? middle : 0),
    }
    const active = thrown.value?.id === id && !thrown.value?.winding
    const endMs = planting ? landMs : landMs + SINK_MS
    return {
      opacity: !active || ms >= endMs || (!primary && ms < RELEASE_MS) ? 0 : 1,
      transform: [
        { translateX: local.x - SWORD_SIZE / 2 },
        { translateY: local.y - SWORD_SIZE / 2 },
        { rotate: `${angle - into}deg` },
        { scale },
      ],
    }
  })
  const opening = useAnimatedStyle(() => {
    const active = thrown.value?.id === id && !thrown.value?.winding
    if (!active) return { opacity: 0, transform: [{ scaleX: 0 }] }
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
      {!planting ? (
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
      ) : null}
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

/** why: near-constant arc-length speed with a gentle deceleration into the defender's −, so long cross-board arches never launch like a blur and short throws stay snappy. */
function plantFlown(u: number) {
  "worklet"
  const c = Math.min(1, Math.max(0, u))
  return 1 - (1 - c) ** 1.15
}

/** why: maps an arc-length fraction `s` in [0, 1] to the cubic Bézier parameter `t` so unequal control handles still move at uniform screen speed. */
function sampleArc(lut: readonly number[], s: number) {
  "worklet"
  const clamped = Math.min(1, Math.max(0, s))
  const idx = clamped * (lut.length - 1)
  const lo = Math.floor(idx)
  const hi = Math.min(lo + 1, lut.length - 1)
  return lut[lo] + (lut[hi] - lut[lo]) * (idx - lo)
}

/** why: the mark's turn, in degrees, `ms` into a throw that swings `turn` (1 clockwise, -1 counterclockwise) toward its target. When `aim` is provided (planted throw), the mark turns all the way to face `aim` at release before settling back. */
function swing(ms: number, turn: number, aim?: number) {
  "worklet"
  if (aim !== undefined) {
    const wind = -turn * SWING
    const peak = aim + turn * 8
    if (ms <= WIND_MS) return wind * (1 - (1 - ms / WIND_MS) ** 2)
    if (ms <= SWUNG_MS) return wind + (peak - wind) * smooth((ms - WIND_MS) / SWING_MS)
    if (ms <= MARK_MS) return peak * (1 - smooth((ms - SWUNG_MS) / SETTLE_MS))
    return 0
  }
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
  forcedTurn,
  alignToward,
  bounds,
  aim,
  flightMs = FLIGHT_MS,
}: Pick<Throw, "sword" | "tip" | "pivot" | "to" | "half"> & {
  forcedTurn?: number
  alignToward?: Point
  bounds?: Point
  aim?: number
  flightMs?: number
}) {
  // why: the sword's tip says which way it points on screen, whatever turns the seat and board apply.
  const up = { x: tip.x - sword.x, y: tip.y - sword.y }
  const toward = { x: to.x - pivot.x, y: to.y - pivot.y }
  const turn = forcedTurn ?? (up.x * toward.y - up.y * toward.x >= 0 ? 1 : -1)
  const base = degrees(up)
  const arm = { x: sword.x - pivot.x, y: sword.y - pivot.y }
  const swung = swing(RELEASE_MS, turn, aim)
  const release = add(pivot, spin(arm, swung))
  const chord = { x: to.x - release.x, y: to.y - release.y }
  const need = wrap(degrees(chord) - (base + swung))
  // why: only the way the mark swings, so the sword never turns against it. Planted throws aim the mark directly at the launch heading, so no extra inset lead is needed.
  const lead =
    aim !== undefined
      ? 0
      : turn > 0
        ? Math.min(Math.max(need, 0), LEAD)
        : Math.max(Math.min(need, 0), -LEAD)
  const reach = Math.hypot(chord.x, chord.y) * ARC
  const stiffness = SPRING * SPRING
  const damping = 2 * DAMPING * SPRING
  const landMs = RELEASE_MS + flightMs
  const totalMs = Math.max(SUNK_MS, landMs)
  const angles: number[] = []
  let control: Point | undefined
  let control2: Point | undefined
  let arcLut: number[] | undefined
  let slot = to
  let entry = to
  let into = 0
  let wide = SLOT_WIDTH / 2
  let angle = 0
  let speed = 0
  for (let ms = 0; ms <= totalMs; ms++) {
    let target: number
    if (ms < RELEASE_MS) {
      const t = (ms - WIND_MS) / (RELEASE_MS - WIND_MS)
      target = swing(ms, turn, aim) + lead * smooth((t - LEAD_FROM) / (1 - LEAD_FROM))
    } else {
      if (!control) {
        if (alignToward && Math.hypot(alignToward.x - to.x, alignToward.y - to.y) > 1) {
          const curve = plantArchCurve(release, to, alignToward, bounds)
          control = curve.c1
          control2 = curve.c2
          into = degrees(curve.inward)
          slot = to
          entry = to
          arcLut = buildCubicArcLut(release, control, control2, entry).lut
        } else {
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
      }
      const u = Math.min(1, (ms - RELEASE_MS) / flightMs)
      const p = control2 ? plantFlown(u) : flown(u)
      const t = control2 && arcLut ? sampleArc(arcLut, p) : p
      const q = 1 - t
      const path =
        ms < landMs
          ? control2
            ? degrees({
                x:
                  3 * q * q * (control.x - release.x) +
                  6 * q * t * (control2.x - control.x) +
                  3 * t * t * (entry.x - control2.x),
                y:
                  3 * q * q * (control.y - release.y) +
                  6 * q * t * (control2.y - control.y) +
                  3 * t * t * (entry.y - control2.y),
              })
            : degrees({
                x: q * (control.x - release.x) + t * (entry.x - control.x),
                y: q * (control.y - release.y) + t * (entry.y - control.y),
              })
          : into
      target = angle + wrap(path - base - angle)
      if (control2 && ms < landMs && u > 0.7) {
        const settle = smooth((u - 0.7) / 0.3)
        const exact = angle + wrap(into - base - angle)
        target = target + (exact - target) * settle
      }
    }
    speed += (stiffness * (target - angle) - damping * speed) / 1000
    angle += speed / 1000
    if (control2 && ms >= RELEASE_MS && ms <= landMs) {
      const u = (ms - RELEASE_MS) / flightMs
      if (u > 0.85) {
        const lock = smooth((u - 0.85) / 0.15)
        angle = angle + wrap(into - base - angle) * lock
      }
    }
    if (ms % SAMPLE_MS === 0) angles.push(angle)
  }
  return {
    turn,
    base,
    arm,
    release,
    control: control ?? release,
    control2,
    arcLut,
    slot,
    entry,
    into,
    wide,
    angles,
  }
}

const ARC_SAMPLES = 64

function buildCubicArcLut(p0: Point, c1: Point, c2: Point, p3: Point) {
  const cum = [0]
  let prevX = p0.x
  let prevY = p0.y
  for (let i = 1; i <= ARC_SAMPLES; i++) {
    const t = i / ARC_SAMPLES
    const q = 1 - t
    const x = q * q * q * p0.x + 3 * q * q * t * c1.x + 3 * q * t * t * c2.x + t * t * t * p3.x
    const y = q * q * q * p0.y + 3 * q * q * t * c1.y + 3 * q * t * t * c2.y + t * t * t * p3.y
    cum.push(cum[i - 1] + Math.hypot(x - prevX, y - prevY))
    prevX = x
    prevY = y
  }
  const total = cum[ARC_SAMPLES] || 1
  const lut: number[] = []
  let seg = 0
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const target = (i / ARC_SAMPLES) * total
    while (seg < ARC_SAMPLES - 1 && cum[seg + 1] < target) seg++
    const span = cum[seg + 1] - cum[seg]
    const frac = span > 0 ? (target - cum[seg]) / span : 0
    lut.push((seg + frac) / ARC_SAMPLES)
  }
  return { length: total, lut }
}

const PLANT_CONTACT_LEAD_MS = 45

/** why: cubic Bézier for a planted throw that always lands dead-level along the defender's cardinal `inward` axis. When the attacker is already behind `−` (`along >= 0`), it curves gently straight into `−`; when the attacker is on the `inward` side (`along < 0`), it sweeps up the attacker's open lane, arches cleanly behind `−`, and drops straight into `−` without crossing the defender's life total. */
function plantArchCurve(start: Point, to: Point, cardCenter: Point, bounds?: Point) {
  const ix = cardCenter.x - to.x
  const iy = cardCenter.y - to.y
  const inward =
    Math.abs(ix) >= Math.abs(iy) ? { x: ix >= 0 ? 1 : -1, y: 0 } : { x: 0, y: iy >= 0 ? 1 : -1 }
  const chord = { x: to.x - start.x, y: to.y - start.y }
  const dist = Math.hypot(chord.x, chord.y) || 1
  const along = chord.x * inward.x + chord.y * inward.y

  if (along >= 0) {
    const approach = Math.min(Math.max(dist * 0.38, 55), 130)
    const c2 = { x: to.x - inward.x * approach, y: to.y - inward.y * approach }
    const c1 = {
      x: start.x + (c2.x - start.x) * 0.55,
      y: start.y + (c2.y - start.y) * 0.55,
    }
    return { c1, c2, inward }
  }

  const pRaw = { x: -inward.y, y: inward.x }
  const fromTo = { x: start.x - to.x, y: start.y - to.y }
  const rawLat = fromTo.x * pRaw.x + fromTo.y * pRaw.y
  const centerX = bounds ? bounds.x / 2 : cardCenter.x
  const centerY = bounds ? bounds.y / 2 : cardCenter.y
  const centerLat = (centerX - to.x) * pRaw.x + (centerY - to.y) * pRaw.y
  const sideSign = Math.abs(rawLat) > 20 ? Math.sign(rawLat) : Math.sign(centerLat) || 1
  const perp = { x: pRaw.x * sideSign, y: pRaw.y * sideSign }
  const laneOffset = Math.max(Math.abs(rawLat), 75)
  const approach = Math.min(Math.max(dist * 0.24, 85), 135)
  const c2 = { x: to.x - inward.x * approach, y: to.y - inward.y * approach }
  const c1 = {
    x: to.x + perp.x * (laneOffset * 0.85) - inward.x * (approach * 0.85),
    y: to.y + perp.y * (laneOffset * 0.85) - inward.y * (approach * 0.85),
  }
  return { c1, c2, inward }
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
