import { accessibleForeground } from "@/utils/colorContrast"

import type { DemoGame, SeatPlacement } from "./board"
import { HINT_PRESS_MS, showTapHint } from "./hint"
import { croppedMarkSvg, markSvg, seatColor, seatShape, swordSvg } from "./marks"
import { createDemoScript } from "./script"

// Commander damage, ported from the app: CommanderStrip (each seat's map of the damage it has
// taken), CommanderMarks (the sword mark and its "Target player?" picker), and LifeControls (the
// planted sword that turns a seat's − into that commander's damage).

export const isCommander = (game: DemoGame) => game.setup.system === "mtg"

// The app lets an attack lapse when nobody touches it (ARM_IDLE_MS).
const ATTACK_IDLE_MS = 4500

const CLOSE =
  '<svg viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5"/></svg>'

type Rows = readonly (readonly SeatPlacement[])[]

// One square per seat, laid out like the table and read from the owner's side. A seat that hasn't
// dealt damage here shows its mark, faint.
export function stripHtml(game: DemoGame, rows: Rows, { seat: owner, rotation }: SeatPlacement) {
  const taken = game.hits(owner)
  const cell = ({ seat }: SeatPlacement) => {
    if (seat === owner)
      return `<span class="cmd-cell own">${markSvg(seatShape(seat), "#fff")}</span>`
    const total = taken[seat] ?? 0
    const ink = accessibleForeground(seatColor(seat))
    return `<span class="cmd-cell${total ? "" : " idle"}" style="--cell:${seatColor(seat)};--ink:${ink}">${total ? `<b>${total}</b>` : markSvg(seatShape(seat), ink)}</span>`
  }
  const from = taken
    .flatMap((total, seat) => (total ? `${total} from ${game.setup.names[seat]}` : []))
    .join(", ")
  return `<span class="cmd-strip" role="img" aria-label="Commander damage taken: ${from || "none"}" data-rotation="${rotation}" style="--rot:${rotation}deg">${rows
    .map((row) => `<span class="cmd-row">${row.map(cell).join("")}</span>`)
    .join("")}</span>`
}

export function markButtonHtml(seat: number, name: string) {
  return `<button class="cmd-mark" type="button" data-cmd="mark" data-seat="${seat}" aria-label="${name}, deal commander damage">${croppedMarkSvg(seatShape(seat), "#fff", seatColor(seat))}</button>`
}

// The picker maps the table too, with Cancel in the attacker's own seat.
function pickerHtml(game: DemoGame, rows: Rows, source: number) {
  const chip = ({ seat }: SeatPlacement) =>
    seat === source
      ? `<button class="cancel" type="button" data-cmd="cancel" aria-label="Cancel">${CLOSE}</button>`
      : `<button type="button" data-cmd="target" data-seat="${seat}" style="background:${seatColor(seat)}" aria-label="${game.setup.names[seat]}">${markSvg(seatShape(seat), accessibleForeground(seatColor(seat)), seatColor(seat))}</button>`
  return `<b>Target player?</b><div class="cmd-targets">${rows
    .map((row) => `<div>${row.map(chip).join("")}</div>`)
    .join("")}</div><small>Commander damage</small>`
}

// One board's attack: the mark that opened the picker, then the sword planted on its target.
export function createCommander(board: HTMLElement, game: DemoGame, rows: () => Rows) {
  let attack: { source: number; target?: number } | undefined
  let idle: number | undefined

  const markOf = (seat: number) =>
    board.querySelector<HTMLElement>(`[data-cmd="mark"][data-seat="${seat}"]`)

  function openPicker(source: number, rotation: number) {
    const mark = markOf(source)
    if (!mark) return
    // Nearby play draws a board smaller, so distances on screen are scaled back to its layout.
    const [on, at] = [board.getBoundingClientRect(), mark.getBoundingClientRect()]
    const scale = on.width / board.offsetWidth
    const picker = document.createElement("div")
    picker.className = "cmd-picker"
    picker.setAttribute("role", "dialog")
    picker.setAttribute("aria-label", "Target player?")
    picker.dataset.rotation = String(rotation)
    picker.style.setProperty("--rot", `${rotation}deg`)
    picker.style.left = `${(at.left + at.width / 2 - on.left) / scale}px`
    picker.style.top = `${(at.top + at.height / 2 - on.top) / scale}px`
    picker.innerHTML = pickerHtml(game, rows(), source)
    board.append(picker)
  }

  function set(next: typeof attack) {
    attack = next
    window.clearTimeout(idle)
    board.querySelectorAll(".cmd-picker, .cmd-plant").forEach((el) => el.remove())
    board.querySelectorAll(".cmd-mark.thrown").forEach((el) => el.classList.remove("thrown"))
    if (!attack) return
    idle = window.setTimeout(() => set(undefined), ATTACK_IDLE_MS)
    const { source, target } = attack
    if (target === undefined) {
      const placement = rows()
        .flat()
        .find(({ seat }) => seat === source)
      return openPicker(source, placement?.rotation ?? 0)
    }
    markOf(source)?.classList.add("thrown")
    board
      .querySelector(`.seat[data-player="${target}"] .seat-in`)
      ?.insertAdjacentHTML(
        "beforeend",
        `<span class="cmd-plant" style="--attacker:${seatColor(source)}"><span class="cmd-pill"><b>−1</b>${swordSvg(seatColor(source))}</span><button type="button" data-cmd="done" aria-label="Done">${CLOSE}</button></span>`,
      )
  }

  return {
    // Handles a tap on the board. True when it belonged to the attack.
    click(tapped: Element, focus: boolean) {
      const control = tapped.closest<HTMLElement>("[data-cmd]")
      const seat = Number(control?.dataset.seat)
      if (!control) {
        // A tap outside the picker puts it away.
        if (attack && attack.target === undefined) set(undefined)
        else {
          const hit = tapped.closest<HTMLElement>(".hit.minus")
          if (!hit || !attack || Number(hit.dataset.seat) !== attack.target) return false
          game.strike(attack.source, attack.target)
          window.clearTimeout(idle)
          idle = window.setTimeout(() => set(undefined), ATTACK_IDLE_MS)
        }
        return true
      }
      const { source, target } = attack ?? {}
      let next: string | undefined
      if (control.dataset.cmd === "mark") {
        set(source === seat ? undefined : { source: seat })
        next = ".cmd-picker button"
      } else if (control.dataset.cmd === "target" && source !== undefined) {
        set({ source, target: seat })
        next = `.hit.minus[data-seat="${seat}"]`
      } else {
        set(undefined)
        next = `[data-cmd="mark"][data-seat="${source}"]`
        if (target !== undefined) next = `.hit.minus[data-seat="${target}"]`
      }
      if (focus) board.querySelector<HTMLElement>(next)?.focus({ preventScroll: true })
      return true
    },
    escape() {
      if (!attack) return false
      const { source } = attack
      set(undefined)
      markOf(source)?.focus({ preventScroll: true })
      return true
    },
    // Redraws the map of a seat that took damage.
    onChange(seat: number) {
      const strip = board.querySelector(`.seat[data-player="${seat}"] > .cmd-strip`)
      const placement = rows()
        .flat()
        .find((candidate) => candidate.seat === seat)
      if (strip && placement) strip.outerHTML = stripHtml(game, rows(), placement)
    },
    reset: () => set(undefined),
  }
}

const DEMO_START_MS = 700
const DEMO_TAP_MS = 420
const DEMO_PAUSE_MS = 1000

export interface CommanderDemoOptions {
  // The player who attacks, and the damage dealt to each opponent in turn.
  source: number
  damage: readonly (readonly [target: number, amount: number])[]
  reducedMotion: MediaQueryList
}

// Plays a commander attack by tapping the board's real controls. The visitor's own tap ends the run
// and leaves the board where it stands.
export function playCommanderDemo(
  board: HTMLElement,
  game: DemoGame,
  { source, damage, reducedMotion }: CommanderDemoOptions,
) {
  if (reducedMotion.matches) {
    for (const [target, amount] of damage)
      for (let hit = 0; hit < amount; hit++) game.strike(source, target)
    return
  }
  const script = createDemoScript(board)
  const seat = board.querySelector(`.seat[data-player="${source}"]`)
  let at = DEMO_START_MS
  // The hand presses `hand` as `control` is clicked under it.
  function tap(control: string, { presses = 1, hand = control } = {}) {
    script.later(at - HINT_PRESS_MS, () => {
      const target = board.querySelector(hand)
      if (target) showTapHint(target, { presses, every: DEMO_TAP_MS, seat })
    })
    for (let press = 0; press < presses; press++)
      script.later(at + press * DEMO_TAP_MS, () => {
        const el = board.querySelector<HTMLElement>(control)
        el?.classList.add("pressed")
        el?.click()
        script.later(DEMO_TAP_MS * 0.6, () => el?.classList.remove("pressed"))
      })
    at += presses * DEMO_TAP_MS + DEMO_PAUSE_MS
  }
  script.start()
  for (const [target, amount] of damage) {
    tap(`[data-cmd="mark"][data-seat="${source}"]`)
    tap(`[data-cmd="target"][data-seat="${target}"]`)
    tap(`.hit.minus[data-seat="${target}"]`, { presses: amount, hand: ".cmd-pill" })
    tap('[data-cmd="done"]')
  }
  script.later(at, () => script.end())
}
