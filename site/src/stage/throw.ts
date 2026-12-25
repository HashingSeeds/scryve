import { accessibleForeground } from "@/utils/colorContrast"

import { swordSvg } from "./marks"

// The sword's flight from an attacker's mark to a seat's −, ported from the app's planted throw
// (src/components/CommanderFling.tsx). The mark winds back and swings to face the launch, the sword
// lets go near the end of the swing, and it arches in behind the − so it always lands pointing at
// the life total. The numbers are the app's, in app points.

type Point = { x: number; y: number }

const WIND_MS = 200
const SWING_MS = 240
const SETTLE_MS = 240
const SWUNG_MS = WIND_MS + SWING_MS
const MARK_MS = SWUNG_MS + SETTLE_MS
const RELEASE_MS = WIND_MS + SWING_MS * 0.8
const SWING = 22
const SWORD_SIZE = 30
// The board is as wide as the app's screen.
export const APP_WIDTH = 390
// The sword's drawn length, as a share of its box.
const SWORD_ART = 19 / 24
// The sword's angle chases its path on a spring, so it trails the mark and whips through.
const SPRING = 30
const DAMPING = 0.6
const ARC_SAMPLES = 64
const FRAME_MS = 16
const LONGEST_FLIGHT_MS = 780
export const LONGEST_THROW_MS = RELEASE_MS + LONGEST_FLIGHT_MS

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}
const wrap = (angle: number) => ((((angle + 180) % 360) + 360) % 360) - 180
// A direction's angle on screen: 0 is straight up, clockwise positive.
const degrees = ({ x, y }: Point) => (Math.atan2(y, x) * 180) / Math.PI + 90
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })

function spin({ x, y }: Point, angle: number): Point {
  const radians = (angle * Math.PI) / 180
  return {
    x: x * Math.cos(radians) - y * Math.sin(radians),
    y: x * Math.sin(radians) + y * Math.cos(radians),
  }
}

// The mark's turn `ms` into the throw: back, through to `aim`, and home.
function swing(ms: number, aim: number) {
  const turn = aim >= 0 ? 1 : -1
  const wind = -turn * SWING
  const peak = aim + turn * 8
  if (ms <= WIND_MS) return wind * (1 - (1 - ms / WIND_MS) ** 2)
  if (ms <= SWUNG_MS) return wind + (peak - wind) * smooth((ms - WIND_MS) / SWING_MS)
  return peak * (1 - smooth((ms - SWUNG_MS) / SETTLE_MS))
}

// The path's two control points. From behind the − it bends straight in; from the total's side it
// runs up an open lane and arches round, clear of the total.
function archCurve(start: Point, to: Point, inward: Point, boardCenter: Point) {
  const chord = minus(to, start)
  const dist = Math.hypot(chord.x, chord.y) || 1
  if (chord.x * inward.x + chord.y * inward.y >= 0) {
    const approach = Math.min(Math.max(dist * 0.38, 55), 130)
    const c2 = { x: to.x - inward.x * approach, y: to.y - inward.y * approach }
    return {
      c1: { x: start.x + (c2.x - start.x) * 0.55, y: start.y + (c2.y - start.y) * 0.55 },
      c2,
    }
  }
  const across = { x: -inward.y, y: inward.x }
  const beside = (point: Point) => (point.x - to.x) * across.x + (point.y - to.y) * across.y
  const lateral = beside(start)
  const side = Math.abs(lateral) > 20 ? Math.sign(lateral) : Math.sign(beside(boardCenter)) || 1
  const lane = side * Math.max(Math.abs(lateral), 75) * 0.85
  const approach = Math.min(Math.max(dist * 0.24, 85), 135)
  return {
    c1: {
      x: to.x + across.x * lane - inward.x * approach * 0.85,
      y: to.y + across.y * lane - inward.y * approach * 0.85,
    },
    c2: { x: to.x - inward.x * approach, y: to.y - inward.y * approach },
  }
}

type Curve = readonly [Point, Point, Point, Point]

function curveAt([p0, p1, p2, p3]: Curve, t: number): Point {
  const q = 1 - t
  const axis = (key: keyof Point) =>
    q ** 3 * p0[key] + 3 * q * q * t * p1[key] + 3 * q * t * t * p2[key] + t ** 3 * p3[key]
  return { x: axis("x"), y: axis("y") }
}

function headingAt([p0, p1, p2, p3]: Curve, t: number) {
  const q = 1 - t
  const axis = (key: keyof Point) =>
    q * q * (p1[key] - p0[key]) + 2 * q * t * (p2[key] - p1[key]) + t * t * (p3[key] - p2[key])
  return degrees({ x: axis("x"), y: axis("y") })
}

// The curve's length, and where along it a share of that length falls, so the sword keeps an even
// speed.
function measureCurve(curve: Curve) {
  const reached = [0]
  let last = curve[0]
  for (let i = 1; i <= ARC_SAMPLES; i++) {
    const next = curveAt(curve, i / ARC_SAMPLES)
    reached.push((reached[i - 1] ?? 0) + Math.hypot(next.x - last.x, next.y - last.y))
    last = next
  }
  const length = reached[ARC_SAMPLES] || 1
  return {
    length,
    at(share: number) {
      const goal = share * length
      const above = Math.max(
        1,
        reached.findIndex((distance) => distance >= goal),
      )
      const [from, to] = [reached[above - 1] ?? 0, reached[above] ?? length]
      return (above - 1 + (to > from ? (goal - from) / (to - from) : 0)) / ARC_SAMPLES
    },
  }
}

export interface Throw {
  board: HTMLElement
  // The attacker's mark button, with its inset sword.
  mark: HTMLElement
  // The defender's −.
  minus: HTMLElement
  color: string
  onLand: () => void
}

// Throws the sword and returns a function that calls it off.
export function throwSword({ board, mark, minus: sign, color, onLand }: Throw) {
  const [seat, target] = [mark, sign].map((el) => el.closest<HTMLElement>(".seat"))
  const [art, inset] = [mark.querySelector("svg"), mark.querySelector(".cmd-sword")]
  if (!seat || !target || !art || !inset) {
    onLand()
    return () => {}
  }
  // Points on screen, in the board's own layout and then in app points. A nearby phone draws its
  // board smaller.
  const on = board.getBoundingClientRect()
  const pt = board.offsetWidth / APP_WIDTH
  const unit = (on.width / board.offsetWidth) * pt
  const center = (el: Element): Point => {
    const box = el.getBoundingClientRect()
    return {
      x: (box.left + box.width / 2 - on.left) / unit,
      y: (box.top + box.height / 2 - on.top) / unit,
    }
  }
  const [sword, pivot, to] = [center(inset), center(art), center(sign)]
  const card = minus(center(target), to)
  const inward =
    Math.abs(card.x) >= Math.abs(card.y)
      ? { x: Math.sign(card.x) || 1, y: 0 }
      : { x: 0, y: Math.sign(card.y) || 1 }
  const into = degrees(inward)
  const boardCenter = { x: on.width / unit / 2, y: on.height / unit / 2 }

  const base = Number(seat.dataset.rotation)
  const planned = archCurve(sword, to, inward, boardCenter)
  const aim = wrap(degrees(minus(planned.c1, sword)) - base)
  const { length } = measureCurve([sword, planned.c1, planned.c2, to])
  const flightMs = Math.min(LONGEST_FLIGHT_MS, Math.max(360, 140 + length * 0.72))
  const landMs = Math.round(RELEASE_MS + flightMs)

  const arm = minus(sword, pivot)
  const held = (ms: number): Point => {
    const turned = spin(arm, swing(ms, aim))
    return { x: pivot.x + turned.x, y: pivot.y + turned.y }
  }
  const release = held(RELEASE_MS)
  const { c1, c2 } = archCurve(release, to, inward, boardCenter)
  const curve: Curve = [release, c1, c2, to]
  const path = measureCurve(curve)

  const box = inset.getBoundingClientRect()
  const start = Math.max(box.width, box.height) / unit / SWORD_ART / SWORD_SIZE
  const frames: Keyframe[] = []
  let [angle, speed] = [0, 0]
  for (let ms = 0; ms <= landMs; ms++) {
    const flown = Math.max(0, (ms - RELEASE_MS) / flightMs)
    const along = path.at(1 - (1 - Math.min(1, flown)) ** 1.15)
    const level = wrap(into - base - angle)
    let chase = swing(ms, aim) - angle
    if (ms >= RELEASE_MS) {
      chase = wrap(headingAt(curve, along) - base - angle)
      chase += (level - chase) * smooth((flown - 0.7) / 0.3)
    }
    speed += (SPRING * SPRING * chase - 2 * DAMPING * SPRING * speed) / 1000
    angle += speed / 1000
    angle += wrap(into - base - angle) * smooth((flown - 0.85) / 0.15)
    if (ms % FRAME_MS && ms !== landMs) continue
    const { x, y } = ms < RELEASE_MS ? held(ms) : curveAt(curve, along)
    const size = start + (1 - start) * Math.min(1, flown * 2)
    frames.push({
      offset: ms / landMs,
      transform: `translate(${x * pt}px, ${y * pt}px) rotate(${base + angle}deg) scale(${size})`,
      // It turns richer in flight, so it stands out on any seat.
      filter: `saturate(${1 + 0.6 * Math.min(1, flown * 3)})`,
    })
  }

  const blade = document.createElement("span")
  blade.className = "cmd-blade"
  blade.setAttribute("aria-hidden", "true")
  blade.innerHTML = swordSvg(color, accessibleForeground(color))
  board.append(blade)
  const swinging = art.animate(
    Array.from({ length: Math.ceil(MARK_MS / FRAME_MS) + 1 }, (_, frame) => ({
      transform: `rotate(${swing(Math.min(MARK_MS, frame * FRAME_MS), aim)}deg)`,
    })),
    MARK_MS,
  )
  const flying = blade.animate(frames, { duration: landMs, fill: "forwards" })
  flying.onfinish = () => {
    blade.remove()
    onLand()
  }
  return () => {
    flying.cancel()
    swinging.cancel()
    blade.remove()
  }
}
