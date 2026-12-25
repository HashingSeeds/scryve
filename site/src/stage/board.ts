import {
  getPlayerContentRotation,
  getPlayerGridLayout,
  getPlayerGridMenuAnchor,
  getPlayerGridRowFlex,
  getPlayerGridRows,
} from "@/components/playerGridLayout"
import type { PlayerGridLayoutVariant } from "@/features/game/playerLayouts"
import { playSystemRules, playTableRules, type PlaySystemId } from "@/features/game/playSystems"

import {
  applyTableAction,
  EMPTY_TABLE,
  findPokemon,
  pokemonBoardOf,
  type TableAction,
} from "../../../convex/lib/table"
import { createBags } from "./bag"
import { createCommander, isCommander, markButtonHtml, stripHtml } from "./commander"
import { croppedMarkSvg, seatColor, seatShape } from "./marks"
import {
  createPokemonSeats,
  demoId,
  menuSpotAt,
  playerIdOf,
  sampleTable,
  seatOf,
  type MenuSpot,
  type PokemonTableEvent,
} from "./pokemon"
import { calculatorButtonHtml, createCalculators, hasCalculator } from "./yugioh"

// The game menu button, ported from the app's dark keystone shape
// (src/components/GameMenuButtonShape.tsx) and three-bar glyph (GameRadialMenu.tsx).
// Keep the geometry in sync with those files.
const PENTAGON_VIEWBOX = 100
const PENTAGON_RADIUS = 46
const PENTAGON_STROKE_WIDTH = 7
const PENTAGON_BORDER = "#000000"
const PENTAGON_FACE = { top: "#46434E", bottom: "#26242C" } as const
const PENTAGON_GLYPH = "#FFFFFF"

// The app's softened corners (buildSoftCorners): each corner is a quadratic curve that starts and
// ends `cornerRadius` along its two sides, so the pentagon is rounded, not pointy.
const PENTAGON_CORNER_RADIUS = 9
const FACE_CORNER_RADIUS = PENTAGON_CORNER_RADIUS * 0.9

function softPentagonPath(radius: number, cornerRadius: number): string {
  const center = PENTAGON_VIEWBOX / 2
  const tips = Array.from({ length: 5 }, (_, corner) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * corner) / 5
    return { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) }
  })
  const share = Math.min(cornerRadius / (2 * radius * Math.sin(Math.PI / 5)), 0.45)
  type Point = (typeof tips)[number]
  const towards = (from: Point, to: Point) => ({
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  })
  const point = ({ x, y }: Point) => `${x.toFixed(2)},${y.toFixed(2)}`
  const corners = tips.map((tip, corner) => {
    const enter = towards(tip, tips[(corner + 4) % 5] ?? tip)
    const exit = towards(tip, tips[(corner + 1) % 5] ?? tip)
    return `${corner === 0 ? "M" : "L"}${point(enter)} Q${point(tip)} ${point(exit)}`
  })
  return `${corners.join(" ")} Z`
}

const PENTAGON_PATH = softPentagonPath(PENTAGON_RADIUS, PENTAGON_CORNER_RADIUS)
const FACE_PATH = softPentagonPath(PENTAGON_RADIUS - PENTAGON_STROKE_WIDTH / 2, FACE_CORNER_RADIUS)

// The app's glyph keeps splash-ios-source.svg's bars (GameRadialMenu SPLASH_MENU_GLYPH), scaled
// from the splash pentagon's radius to this one.
const SPLASH_MENU_GLYPH = { pentagonRadius: 92, barWidth: 70, barHeight: 10, pitch: 26 } as const
const GLYPH_BARS = [-1, 0, 1]
  .map((row) => {
    const unit = (splash: number) => (splash * PENTAGON_RADIUS) / SPLASH_MENU_GLYPH.pentagonRadius
    const { barWidth, barHeight, pitch } = SPLASH_MENU_GLYPH
    const center = PENTAGON_VIEWBOX / 2
    return `<rect x="${center - unit(barWidth / 2)}" y="${center + unit(row * pitch - barHeight / 2)}" width="${unit(barWidth)}" height="${unit(barHeight)}" rx="${unit(barHeight / 2)}" fill="${PENTAGON_GLYPH}"/>`
  })
  .join("")

// Several boards share a page, so each pentagon's gradient gets its own id.
let pentagonCount = 0

function pentagonSvg(): string {
  const gradient = `pentagon-fill-${pentagonCount++}`
  return `<svg viewBox="0 0 ${PENTAGON_VIEWBOX} ${PENTAGON_VIEWBOX}" aria-hidden="true"><defs><linearGradient id="${gradient}" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="${PENTAGON_FACE.top}"/><stop offset="1" stop-color="${PENTAGON_FACE.bottom}"/></linearGradient></defs><path d="${PENTAGON_PATH}" fill="url(#${gradient})" stroke="${PENTAGON_BORDER}" stroke-width="${PENTAGON_STROKE_WIDTH}" stroke-linejoin="round"/><path d="${FACE_PATH}" fill="none" stroke="${PENTAGON_BORDER}" stroke-opacity="0.22" stroke-width="1.4" stroke-linejoin="round"/>${GLYPH_BARS}</svg>`
}

// Matches the app (LifeCard DELTA_VISIBLE_MS): how long the running change shows in a glyph.
const DELTA_VISIBLE_MS = 1800
// The smallest a running change shrinks, and the gap it keeps from the total. The demo's seats run
// smaller than the app's, so its floor sits below the app's 12.
const DELTA_FONT_MIN_PX = 9
const DELTA_LIFE_GAP_PX = 4

// A running change keeps its glyph's spot, shrinking to the room between the total and the edge.
// Offsets ignore the seat's rotation, so this measures along the seat's own reading direction.
function fitDeltas(root: Element) {
  for (const glyph of root.querySelectorAll<HTMLElement>(".glyph")) {
    glyph.style.fontSize = ""
    const parent = glyph.parentElement
    const total = parent?.querySelector<HTMLElement>(".life, .pk-hp")
    if (!glyph.classList.contains("delta") || !parent || !total) continue
    const inset = glyph.classList.contains("plus")
      ? parent.clientWidth - glyph.offsetLeft - glyph.offsetWidth
      : glyph.offsetLeft
    const room = (parent.clientWidth - total.offsetWidth) / 2 - inset - DELTA_LIFE_GAP_PX
    if (glyph.offsetWidth <= room) continue
    const size = parseFloat(getComputedStyle(glyph).fontSize)
    glyph.style.fontSize = `${Math.max(DELTA_FONT_MIN_PX, (size * room) / glyph.offsetWidth)}px`
  }
}

type GameEvent =
  | { type: "change"; seat: number; delta: number }
  | ({ type: "table" } & PokemonTableEvent)
  | { type: "reset" }

export interface DemoGameSetup {
  system: PlaySystemId
  startingLife: number
  names: readonly string[]
  layout: PlayerGridLayoutVariant
  // Starting values per seat; seats beyond this list start at `startingLife`.
  values?: readonly number[]
}

export type DemoGame = ReturnType<typeof createDemoGame>

// A local, in-memory game. Several boards can mount the same game and stay in sync.
export function createDemoGame(initial: DemoGameSetup) {
  const listeners = new Set<(event: GameEvent) => void>()
  const history: { seat: number; delta: number }[] = []
  let setup = initial
  let life = startingValues(setup)
  // Commander damage: `dealt[target][source]`.
  let dealt: number[][] = []
  let table = startingTable(setup)

  function startingValues(next: DemoGameSetup) {
    return next.names.map((_, seat) => next.values?.[seat] ?? next.startingLife)
  }
  function startingTable(next: DemoGameSetup) {
    return next.system === "pokemon" ? sampleTable(next.names.length) : EMPTY_TABLE
  }

  function emit(event: GameEvent) {
    listeners.forEach((listener) => listener(event))
  }
  // Changes a total by any amount, floored at zero.
  function adjust(seat: number, delta: number) {
    const current = life[seat] ?? 0
    const next = Math.max(0, current + delta)
    if (next === current) return
    life = life.map((value, index) => (index === seat ? next : value))
    history.push({ seat, delta: next - current })
    emit({ type: "change", seat, delta: next - current })
  }

  return {
    get setup() {
      return setup
    },
    get life(): readonly number[] {
      return life
    },
    get table() {
      return table
    },
    subscribe(listener: (event: GameEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    change(seat: number, direction: 1 | -1) {
      adjust(seat, direction * playSystemRules(setup.system).counter.tapStep)
    },
    adjust,
    // The commander damage a seat has taken from each player.
    hits(seat: number): readonly number[] {
      return dealt[seat] ?? []
    },
    strike(source: number, target: number) {
      if (!life[target]) return
      const taken = (dealt[target] ??= setup.names.map(() => 0))
      taken[source] = (taken[source] ?? 0) + 1
      adjust(target, -1)
    },
    // A seat's changes since the game last reset, oldest first, for the calculator's trail.
    lifeChanges(seat: number) {
      return history.flatMap((change) => (change.seat === seat ? change.delta : []))
    },
    // Runs a table action through the app's reducer, so Pokémon damage, knockouts, and the
    // prizes they take work as they do in the app. False when the table rejects the action.
    act(action: TableAction) {
      const seat = seatOf(action.playerId)
      const damaged = action.kind === "pokemon.damaged" ? action.pokemonId : undefined
      const before = findPokemon(pokemonBoardOf(table, action.playerId), damaged ?? "")?.pokemon
      const operationId = demoId("operation")
      const change = applyTableAction(table, action, {
        rules: playTableRules(setup.system),
        operationId,
        lifeOf: (playerId) => life[seatOf(playerId)],
      })
      if (!change || change.table === table) return false
      table = change.table
      const board = pokemonBoardOf(table, action.playerId)
      const knockout =
        board.lastKnockout?.operationId === operationId ? board.lastKnockout : undefined
      const after = findPokemon(board, damaged ?? "")?.pokemon
      emit({
        type: "table",
        seat,
        ...(before && after
          ? { damage: { pokemonId: after.id, delta: after.damage - before.damage } }
          : {}),
        ...(knockout ? { knockout } : {}),
      })
      for (const { playerId, delta } of change.life) {
        const taker = seatOf(playerId)
        life = life.map((value, index) => (index === taker ? Math.max(0, value + delta) : value))
        emit({ type: "change", seat: taker, delta })
      }
      return true
    },
    reset(next: Partial<DemoGameSetup> = {}) {
      setup = { ...setup, ...next }
      life = startingValues(setup)
      dealt = []
      table = startingTable(setup)
      history.length = 0
      emit({ type: "reset" })
    },
  }
}

export type SeatPlacement = { seat: number; rotation: number; rowLength: number; menu?: MenuSpot }

// Seats follow the app's portrait grid exactly.
function phoneRows(game: DemoGame) {
  const count = game.setup.names.length
  const layout = getPlayerGridLayout({
    playerCount: count,
    width: 390,
    height: 844,
    layoutVariant: game.setup.layout,
  })
  const rows = getPlayerGridRows(count, layout)
  return {
    compact: layout.compact,
    menu: getPlayerGridMenuAnchor(count, layout),
    rows: rows.map((row, rowIndex) => ({
      flex: getPlayerGridRowFlex(row, layout),
      seats: row.map((seat, columnIndex): SeatPlacement | null =>
        seat === null
          ? null
          : {
              seat,
              rotation: getPlayerContentRotation({
                playerCount: count,
                layout,
                row,
                rowIndex,
                columnIndex,
                slot: seat,
              }),
              rowLength: row.length,
              menu: menuSpotAt(rows, layout, rowIndex, columnIndex),
            },
      ),
    })),
  }
}

// The board's seats row by row, empty cells dropped (the app's strip centers each row).
function seatRows(game: DemoGame): SeatPlacement[][] {
  return phoneRows(game).rows.map((row) => row.seats.flatMap((placement) => placement ?? []))
}

function seatName(game: DemoGame, seat: number) {
  return game.setup.names[seat] ?? `Player ${seat + 1}`
}

function seatInnerHtml(game: DemoGame, seat: number, bag: { button: string; roll: string }) {
  const value = game.life[seat] ?? 0
  const name = seatName(game, seat)
  // A Commander seat stacks its sword mark over its life, so its foot holds only the name.
  const mark = croppedMarkSvg(seatShape(seat), "#fff")
  const controls = `<button class="hit minus" data-seat="${seat}" data-dir="-1" aria-label="${name}, minus"></button><button class="hit plus" data-seat="${seat}" data-dir="1" aria-label="${name}, plus"></button>`
  return `<span class="glyph minus" data-glyph="${seat}:-1">−</span>
      <span class="center"><span class="life" data-life="${seat}" data-digits="${String(value).length}">${value}</span></span>
      <span class="glyph plus" data-glyph="${seat}:1">+</span>
      <span class="who">${isCommander(game) ? "" : mark}<span>${name}</span>${bag.roll}</span>
      ${controls}${isCommander(game) ? markButtonHtml(seat, name) : ""}${bag.button}`
}

type Calculators = ReturnType<typeof createCalculators>

// A board's markup, from the game and what each seat has open.
function createBoardView(
  game: DemoGame,
  pokemon: ReturnType<typeof createPokemonSeats>,
  bags: ReturnType<typeof createBags>,
  calculatorHtml: Calculators["html"],
) {
  const isPokemon = () => game.setup.system === "pokemon"

  function pokemonHtml(placement: SeatPlacement) {
    const name = seatName(game, placement.seat)
    return pokemon.html({
      ...placement,
      name,
      mark: croppedMarkSvg(seatShape(placement.seat), "#fff"),
      bag: bags.buttonHtml(placement.seat, name),
      roll: bags.chipHtml(placement.seat),
    })
  }

  function seatHtml(placement: SeatPlacement) {
    const { seat, rotation } = placement
    const name = seatName(game, seat)
    const inner = isPokemon()
      ? pokemonHtml(placement)
      : seatInnerHtml(game, seat, {
          button: bags.buttonHtml(seat, name),
          roll: bags.chipHtml(seat),
        })
    const calculator =
      !isPokemon() && hasCalculator(game.setup.system)
        ? calculatorHtml({ ...placement, name, color: seatColor(seat) })
        : ""
    return `<div class="seat${isPokemon() ? " pk-seat" : isCommander(game) ? " cmd-seat" : ""}" data-player="${seat}" data-rotation="${rotation}" style="--seat:${seatColor(seat)}">
    <div class="seat-in">${inner}${calculator}${bags.sheetHtml(seat, name)}</div>
    ${isCommander(game) ? stripHtml(game, seatRows(game), placement) : ""}
  </div>`
  }

  function boardHtml() {
    const { rows, menu } = phoneRows(game)
    return (
      rows
        .map(
          (row) =>
            `<div class="board-row" style="flex:${row.flex}">${row.seats
              .map((placement) =>
                placement ? seatHtml(placement) : '<div class="seat empty"></div>',
              )
              .join("")}</div>`,
        )
        .join("") +
      `<span class="pentagon" style="left:${menu.x * 100}%;top:${menu.y * 100}%" aria-hidden="true">${pentagonSvg()}</span>`
    )
  }

  return { pokemonHtml, boardHtml }
}

// The board as it first appears. The build puts it in the page, so the phone is never empty while
// the script loads.
export function firstBoard(game: DemoGame) {
  const { boardHtml } = createBoardView(
    game,
    createPokemonSeats(game, () => {}),
    createBags(() => game.setup.system),
    ({ seat, name }) => calculatorButtonHtml(seat, name),
  )
  const { menu, compact } = phoneRows(game)
  return { html: boardHtml(), menu, compact }
}

export function mountBoard(el: HTMLElement, game: DemoGame) {
  const recent = new Map<number, { total: number; timer: number }>()
  const placements = new Map<number, SeatPlacement>()
  const pokemon = createPokemonSeats(game, (seat) => renderSeat(seat))
  const calculators = createCalculators(el, game)
  const commander = createCommander(el, game, () => seatRows(game))
  const bags = createBags(() => game.setup.system)
  const { pokemonHtml, boardHtml } = createBoardView(game, pokemon, bags, calculators.html)
  const isPokemon = () => game.setup.system === "pokemon"

  function render() {
    placements.clear()
    seatRows(game)
      .flat()
      .forEach((placement) => placements.set(placement.seat, placement))
    el.classList.toggle("compact", phoneRows(game).compact)
    el.innerHTML = boardHtml()
  }

  // Redraws one Pokémon seat, keeping keyboard focus on the same control.
  function renderSeat(seat: number) {
    const placement = placements.get(seat)
    const inner = el.querySelector<HTMLElement>(`.seat[data-player="${seat}"] .seat-in`)
    if (!placement || !inner || !isPokemon()) return
    const focused = inner.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset
      : undefined
    inner.innerHTML = pokemonHtml(placement) + bags.sheetHtml(seat, seatName(game, seat))
    fitDeltas(inner)
    coverWithBag(inner, seat)
    const control = focused?.pk
      ? `[data-pk="${focused.pk}"]${focused.id ? `[data-id="${focused.id}"]` : ""}${focused.dir ? `[data-dir="${focused.dir}"]` : ""}`
      : focused?.bag
        ? `[data-bag="${focused.bag}"]${focused.tool ? `[data-tool="${focused.tool}"]` : ""}`
        : undefined
    if (control) inner.querySelector<HTMLElement>(control)?.focus({ preventScroll: true })
  }

  // Like the calculator, an open bag takes the seat's controls out of reach until it closes.
  function coverWithBag(inner: HTMLElement, seat: number) {
    for (const child of inner.children)
      if (!child.classList.contains("bag-sheet")) child.toggleAttribute("inert", bags.isOpen(seat))
  }

  // Like the app's LifeControls: the running change replaces the glyph on its side.
  function showGlyphs(seat: number, total: number) {
    for (const direction of [-1, 1] as const) {
      const glyph = el.querySelector<HTMLElement>(`[data-glyph="${seat}:${direction}"]`)
      if (!glyph) continue
      const showing = direction * total > 0
      glyph.textContent = showing
        ? `${total > 0 ? "+" : "−"}${Math.abs(total)}`
        : direction > 0
          ? "+"
          : "−"
      glyph.classList.toggle("delta", showing)
    }
    const inner = el.querySelector(`.seat[data-player="${seat}"] .seat-in`)
    if (inner) fitDeltas(inner)
  }

  function showChange(seat: number, delta: number) {
    if (isPokemon()) return renderSeat(seat)
    calculators.onChange(seat)
    commander.onChange(seat)
    const life = el.querySelector<HTMLElement>(`[data-life="${seat}"]`)
    if (!life) return
    const value = String(game.life[seat] ?? 0)
    life.textContent = value
    life.dataset.digits = String(value.length)
    const pending = recent.get(seat)
    if (pending) window.clearTimeout(pending.timer)
    const total = (pending?.total ?? 0) + delta
    showGlyphs(seat, total)
    recent.set(seat, {
      total,
      timer: window.setTimeout(() => {
        recent.delete(seat)
        showGlyphs(seat, 0)
      }, DELTA_VISIBLE_MS),
    })
  }

  // Redraws a seat's bag, its sheet, and its last roll, then puts focus where the app does: into
  // the sheet when it opens, back on the pouch when it closes.
  function renderBag(seat: number, focusSheet: boolean) {
    const inner = el.querySelector<HTMLElement>(`.seat[data-player="${seat}"] .seat-in`)
    if (!inner) return
    if (isPokemon()) renderSeat(seat)
    else {
      inner.querySelector(".bag-sheet")?.remove()
      inner.insertAdjacentHTML("beforeend", bags.sheetHtml(seat, seatName(game, seat)))
      const who = inner.querySelector(".who")
      who?.querySelector(".roll-chip")?.remove()
      who?.insertAdjacentHTML("beforeend", bags.chipHtml(seat))
      inner.querySelector(".bag")?.setAttribute("aria-expanded", String(bags.isOpen(seat)))
      coverWithBag(inner, seat)
    }
    const focus = focusSheet && bags.isOpen(seat) ? ".bag-sheet button" : ".bag"
    inner.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
  }

  el.addEventListener("click", (event) => {
    const target = event.target as Element
    const bag = target.closest<HTMLElement>("[data-bag]")
    if (bag) return renderBag(bags.click(bag), bag.dataset.bag !== "roll")
    const control = target.closest<HTMLElement>("[data-pk]")
    if (control) return pokemon.click(control)
    const calculator = target.closest<HTMLElement>("[data-calc]")
    if (calculator) return calculators.click(calculator, event.isTrusted && event.detail === 0)
    if (commander.click(target, event.isTrusted)) return
    const hit = target.closest<HTMLElement>(".hit")
    if (!hit) return
    game.change(Number(hit.dataset.seat), hit.dataset.dir === "1" ? 1 : -1)
  })
  // Escape closes a calculator or a bag before the page's own Escape handling sees it.
  el.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !(event.target instanceof Element)) return
    const close = event.target.closest(".bag-sheet")?.querySelector<HTMLElement>(".bag-close")
    if (close) {
      event.stopPropagation()
      return renderBag(bags.click(close), false)
    }
    if (calculators.escape(event.target) || commander.escape()) event.stopPropagation()
  })
  game.subscribe((event) => {
    if (event.type === "change") return showChange(event.seat, event.delta)
    if (event.type === "table") return pokemon.onTable(event)
    recent.forEach(({ timer }) => window.clearTimeout(timer))
    recent.clear()
    pokemon.reset()
    bags.reset()
    calculators.reset()
    commander.reset()
    render()
  })
  render()
}
