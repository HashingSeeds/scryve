import type { PlaySystemId } from "@/features/game/playSystems"

import type { Demo } from "../content"
import { createDemoGame, firstBoard, mountBoard, type DemoGame } from "./board"
import { demoCards } from "./deck-demo"
import { demoStartingLife, gameExtras } from "./systems"

// The phone's screens, drawn at the app's own point sizes on a 390 point wide screen (styles/phone.css
// scales them to the phone). Each mirrors one app screen; when that screen changes, change it here:
//   scan: src/features/decks/CardScanner.tsx and ScanControls.tsx
//   trade: src/features/collection/TradeCalculatorModal.tsx
//   pull: src/screens/PullListScreen.tsx
//   cards, deck, history, event: the app's My cards, deck, History, and event screens

// "cards" is reachable from the phone only; every other screen belongs to a highlight.
export type Screen = Demo | "cards"

export interface PhoneContext {
  game: DemoGame
  nearby: DemoGame
}

const stroke = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
// Copied from src/components/Icon.tsx.
export const ICONS = {
  board: stroke(
    '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 3.5v17M3.5 12h17"/>',
  ),
  cards: stroke(
    '<rect x="3.5" y="4.5" width="11" height="15" rx="2"/><circle cx="16" cy="12" r="3.5"/><path d="m18.5 14.5 2.5 2.5"/>',
  ),
  search: stroke('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  history: stroke('<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4M12 7.5V12l3 2"/>'),
  events: stroke(
    '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4m8-4v4"/>',
  ),
  nearby: stroke(
    '<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  ),
  camera: stroke(
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  ),
  list: stroke(
    '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.3" fill="currentColor"/><circle cx="4.5" cy="12" r="1.3" fill="currentColor"/><circle cx="4.5" cy="18" r="1.3" fill="currentColor"/>',
  ),
  trade: stroke('<path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/>'),
  flash: stroke('<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>'),
  settings: stroke(
    '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="6.5"/><path d="M12 2.8v2.7m0 13v2.7M2.8 12h2.7m13 0h2.7M5.5 5.5l1.9 1.9m9.2 9.2 1.9 1.9m-13 0 1.9-1.9m9.2-9.2 1.9-1.9"/>',
  ),
  panes: stroke(
    '<rect x="3.5" y="3.5" width="7" height="17" rx="2"/><rect x="13.5" y="3.5" width="7" height="7.5" rx="2"/><rect x="13.5" y="13" width="7" height="7.5" rx="2"/>',
  ),
  flag: stroke('<path d="M6 21V4M6 5h11l-2.5 4L17 13H6"/>'),
  sliders: stroke(
    '<path d="M4 5h16M4 12h16M4 19h16"/><circle cx="9" cy="5" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="8" cy="19" r="2" fill="currentColor"/>',
  ),
  more: stroke(
    '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  ),
  back: stroke('<path d="m15 18-6-6 6-6"/>'),
  forward: stroke('<path d="m9 18 6-6-6-6"/>'),
  down: stroke('<path d="m6 9 6 6 6-6"/>'),
  check: stroke('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
} as const

export const DEMO_ICONS: Record<Demo, string> = {
  board: ICONS.board,
  nearby: ICONS.nearby,
  scan: ICONS.camera,
  deck: ICONS.cards,
  pull: ICONS.list,
  history: ICONS.history,
  event: ICONS.events,
  trade: ICONS.trade,
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
const total = (cards: readonly { cents: number }[]) => cards.reduce((sum, c) => sum + c.cents, 0)
const [commander, ...mainDeck] = demoCards
const card = (index: number) => demoCards[index % demoCards.length] ?? commander

const header = ({
  back,
  title = "",
  action = "",
}: {
  back?: [Screen, string]
  title?: string
  action?: string
}) =>
  `<div class="a-head"><span>${back ? `<button type="button" data-go="${back[0]}">${ICONS.back}${back[1]}</button>` : ""}</span><b>${title}</b><span>${action}</span></div>`

const TABS = [
  ["cards", ICONS.cards, "My cards"],
  ["scan", ICONS.search, "Search"],
  ["history", ICONS.history, "History"],
  ["event", ICONS.events, "Events"],
] as const satisfies readonly (readonly [Screen, string, string])[]
const tabBar = (current: Screen) =>
  `<div class="a-tabs">${TABS.map(([screen, icon, label]) => `<button type="button" data-go="${screen}"${screen === current ? ' aria-current="page"' : ""}>${icon}${label}</button>`).join("")}</div>`

// ---------- the board and its menu (src/components/GameRadialMenu.tsx) ----------

const MENU = [
  { label: "Layout", icon: ICONS.panes, color: "#c76542" },
  { label: "My cards", icon: ICONS.cards, color: "#a9b4c2", go: "cards" },
  { label: "Game", icon: ICONS.sliders, color: "#d6a85f" },
  { label: "Log", icon: ICONS.list, color: "#d98cb9" },
  { label: "Finish", icon: ICONS.flag, color: "#a33a52" },
] as const

const NAMES = ["Maya", "Devon", "Priya", "Jonas", "Sam", "Alex", "Rosa", "Theo", "Nia", "Kai"]

export function demoTable(system: PlaySystemId, seats = gameExtras(system).seats ?? 2) {
  return {
    system,
    startingLife: demoStartingLife(system),
    names: NAMES.slice(0, seats),
    values: (gameExtras(system).values ?? []).slice(0, seats),
    layout: "auto" as const,
  }
}

const boardScreenHtml = (board = "", compact = false) =>
  `<div class="board-holder board${compact ? " compact" : ""}">${board}</div><button class="menu-button" type="button" aria-label="Game options" aria-expanded="false"></button><div class="menu" hidden><div class="menu-fan">${MENU.map(
    (item, side) =>
      `<button type="button" style="--side:${side};--color:${item.color}"${"go" in item ? ` data-go="${item.go}"` : " disabled"}>${item.icon}${item.label}</button>`,
  ).join("")}</div></div>`

// The board screen as it first appears, for the build to put in the page.
export function firstScreen(system: PlaySystemId) {
  const { html, menu, compact } = firstBoard(createDemoGame(demoTable(system)))
  return `<div class="board-screen" style="--menu-x:${menu.x * 100}%;--menu-y:${menu.y * 100}%">${boardScreenHtml(html, compact)}</div>`
}

function board(el: HTMLElement, { game }: PhoneContext) {
  el.innerHTML = boardScreenHtml()
  const holder = el.querySelector<HTMLElement>(".board-holder")!
  const button = el.querySelector<HTMLElement>(".menu-button")!
  const menu = el.querySelector<HTMLElement>(".menu")!
  mountBoard(holder, game)
  // The board redraws when the game changes, and its pentagon moves with the seats.
  const place = () => {
    const spot = holder.querySelector<HTMLElement>(".pentagon")?.style
    if (!spot) return
    el.style.setProperty("--menu-x", spot.left)
    el.style.setProperty("--menu-y", spot.top)
  }
  const show = (open: boolean) => {
    menu.hidden = !open
    button.setAttribute("aria-expanded", String(open))
  }
  place()
  button.addEventListener("click", () => show(menu.hidden === true))
  // A tap outside the pills, or on the one that leads away, closes it.
  menu.addEventListener("click", () => show(false))
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape") show(false)
  })
  game.subscribe((event) => {
    if (event.type !== "reset") return
    show(false)
    place()
  })
}

// ---------- every other screen ----------

// What a visitor did on each screen, kept while they look at the others.
export function createScreens() {
  const scanned: number[] = []
  const pulled = new Set([1])
  const trade = { side: "give" as "give" | "receive", give: [5, 1], receive: [2, 3] }
  const results = new Map([
    [1, "2-1"],
    [3, "2-0"],
    [5, "2-0"],
  ])
  let version = 0
  let editing: number | undefined
  // Games won by each player, then drawn games.
  let games: readonly number[] = [0, 0, 0]
  let searching = false
  let committed = false
  // Opens on the versions, since they're what the Decks highlight is about.
  let versionsOpen = true

  function scan() {
    const last = scanned.at(-1)
    const shown = last === undefined ? undefined : card(last)
    const next = card(scanned.length + 1)
    const sum = total(scanned.map(card))
    const readout = shown
      ? `<img src="${shown.image}" alt=""/><div class="s-right"><div class="s-name"><b>${shown.name}</b><b>${money(shown.cents)}</b></div><small>#${shown.number}</small><span class="s-into">${ICONS.forward}Trade binder</span><div class="s-bar"><span>Nonfoil${ICONS.down}</span><span>${shown.set}${ICONS.down}</span></div></div>`
      : `<p>No cards scanned in this session yet.<span>Trade binder${ICONS.down}</span></p>`
    return `<div class="a-head"><span></span><b>Magic${ICONS.down}</b><span><button type="button" data-go="cards">Done</button></span></div>
      <button class="s-camera" type="button" data-scan aria-label="${shown ? `Added ${shown.name}, ${money(shown.cents)}. ${scanned.length} scanned, ${money(sum)}. ` : ""}Scan ${next.name}">
        <span class="s-card">${shown ? `<img src="${shown.image}" alt=""/>` : `<img src="${next.image}" alt=""/>`}</span>
        <span class="s-readout">${readout}</span>
        <span class="s-frame"><em class="${shown ? "added" : ""}">${shown ? `${ICONS.check}Added. Tap for another.` : "Hold a card inside the frame"}</em></span>
        <span class="s-rail"><span class="s-log">${ICONS.list}${shown ? `${scanned.length} · ${money(sum)}` : "Log"}</span><i></i>${ICONS.flash}<b>1×</b>${ICONS.settings}</span>
      </button>`
  }

  const cardRow = (item: (typeof demoCards)[number], owned: boolean) =>
    `<div class="a-row deck-card"><img src="${item.thumbnail}" alt="" width="40" height="56"/><span><b>${item.name}</b><small>${item.type}</small><small class="strong">${money(item.cents)}<em>${owned ? "" : "Missing"}</em></small></span></div>`

  const VERSIONS = [
    ["Current", "6-1"],
    ["Proliferate package", "5-3-1"],
    ["Budget swap", "3-5"],
  ] as const
  // Sample mana curve: [spells, lands and rocks] as bar heights.
  const CURVE = [2, 11, 17, 24, 11, 28, 30, 15]

  function deck() {
    const [, record] = VERSIONS[version] ?? VERSIONS[0]
    return `${header({ back: ["cards", "My cards"], action: `<button type="button" data-versions aria-label="Deck details">${ICONS.more}</button>` })}<div class="a-page"${versionsOpen ? " inert" : ""}>
      <h3>Atraxa Counters</h3><p class="a-meta">Magic · Commander · 100/100 · <b>${record}</b></p>
      <div class="a-buttons"><button class="primary" type="button" data-go="board">Play</button><span>Buy 38</span><span>Hand</span></div>
      <div class="d-curve">${CURVE.map((height) => `<i style="height:${height}px"></i>`).join("")}<span>Avg <b>3.1</b></span><span>Lands <b>37</b></span><span>Ramp <b>12</b></span></div>
      <div class="a-label"><span>Commander</span><span>1</span></div>${cardRow(commander, true)}
      <div class="a-label"><span>Artifacts</span><span>9</span></div>${mainDeck
        .filter(({ type }) => type === "Artifact")
        .slice(0, version === 0 ? 3 : 2)
        .map((item, index) => cardRow(item, index < 1))
        .join("")}</div>
      ${versionsOpen ? `<div class="a-sheet" data-close><div role="dialog" aria-label="Versions"><h4>Versions</h4>${VERSIONS.map(([label, wins], index) => `<button class="a-row version" type="button" data-version="${index}" aria-pressed="${index === version}"><b>${label}</b><span>${wins}<small>100 cards</small></span></button>`).join("")}<span class="a-outline">New version</span></div></div>` : ""}`
  }

  function cards() {
    const row = (name: string, count: string, value: string) =>
      `<div class="a-row place"><b>${name}</b><span>${count}</span><span>${value}</span>${ICONS.forward}</div>`
    return `${header({ back: ["board", "Play"], title: `All${ICONS.down}` })}<div class="a-page">
      <div class="a-views"><span aria-current="true">Places</span><span>To buy</span></div>
      ${row("All cards", "1,284", "$2,310.45")}${row("Unsorted", "36", "$41.20")}
      <div class="a-label"><span>Decks</span><span>1</span></div>
      <button class="a-row deck-link" type="button" data-go="deck"><img src="${commander.thumbnail}" alt="" width="32" height="45"/><span><b>Atraxa Counters</b><small>Magic · Commander · 100 cards</small></span>${ICONS.forward}</button>
      <div class="a-label"><span>Binders</span></div>
      ${row("Trade binder", String(212 + scanned.length), money(48635 + total(scanned.map(card))))}${row("Rares", "148", "$905.10")}
    </div>${tabBar("cards")}`
  }

  const HISTORY = [
    ["Saturday", [["W", "Maya · Devon", "Connected · 3:40 PM · Won by Maya · Big Fire", 2]]],
    [
      "Thursday",
      [
        ["W", "Maya · Devon · Priya · Jonas", "Local · 8:52 PM · Won by Maya · Atraxa Counters", 4],
        [
          "L",
          "Maya · Devon · Priya · Jonas",
          "Local · 7:31 PM · Won by Jonas · Atraxa Counters",
          4,
        ],
      ],
    ],
    [
      "Tuesday",
      [
        ["W", "Maya · Sam", "Local · 7:44 PM · Won by Maya · Night Shift", 2],
        ["W", "Maya · Alex", "Local · 7:02 PM · Won by Maya · Night Shift", 2],
        ["L", "Maya · Rosa", "Manual · Won by Rosa · Night Shift", 2],
      ],
    ],
  ] as const
  const DOTS = ["#b85636", "#41476e", "#39755c", "#94632d"]
  let filter: "All" | "Local" | "Connected" | "Manual" = "All"

  function history() {
    const shown = HISTORY.map(
      ([day, rows]) =>
        [day, rows.filter((row) => filter === "All" || row[2].startsWith(filter))] as const,
    ).filter(([, rows]) => rows.length)
    const played = shown.flatMap(([, rows]) => rows)
    const wins = played.filter(([result]) => result === "W").length
    return `${header({ back: ["board", "Play"], action: "<b>Add</b>" })}<div class="a-page">
      <h2>History</h2><p class="a-meta">${played.length} games · ${wins}W · ${played.length - wins}L · 0D</p>
      <div class="h-filters">${(["All", "Local", "Connected", "Manual"] as const).map((name) => `<button type="button" data-filter="${name}" aria-pressed="${name === filter}">${name}</button>`).join("")}</div>
      ${shown
        .map(
          ([day, rows]) =>
            `<div class="h-day">${day}</div>${rows
              .map(
                ([result, players, detail, seats]) =>
                  `<div class="a-row h-game"><i data-result="${result}">${result}</i><span><b>${players}</b><small>${detail}</small></span><em>${DOTS.slice(
                    0,
                    seats,
                  )
                    .map((color) => `<i style="background:${color}"></i>`)
                    .join("")}</em></div>`,
              )
              .join("")}`,
        )
        .join("")}
    </div>${tabBar("history")}`
  }

  function pull() {
    const row = (index: number) => {
      const item = card(index)
      const done = pulled.has(index)
      return `<button class="a-row p-card" type="button" data-pull="${index}" role="checkbox" aria-checked="${done}"><i>${done ? ICONS.check : ""}</i><img src="${item.thumbnail}" alt="" width="32" height="45"/><span><b>${item.name}</b><small>${item.set} · #${item.number}</small></span><em>1×</em></button>`
    }
    const all = demoCards.map((_, index) => index)
    const left = all.filter((index) => !pulled.has(index))
    const section = (title: string, rows: number[]) =>
      rows.length
        ? `<div class="a-label"><span>${title}</span><span>${rows.length}</span></div>${rows.map(row).join("")}`
        : ""
    return `${header({ back: ["cards", "My cards"] })}<div class="a-page">
      <h2>Atraxa Counters</h2><p class="a-meta big">Magic · ${left.length ? `${pulled.size} of ${all.length} pulled · ${left.length} left` : "All pulled"}</p>
      <div class="a-field">Search cards on this list${ICONS.camera}</div>
      ${section("Remaining", left)}${section(
        "Pulled",
        all.filter((index) => pulled.has(index)),
      )}
    </div>${pulled.size ? `<div class="a-bottom"><span class="a-primary">Add ${pulled.size} found to collection</span></div>` : ""}`
  }

  const TABLES = [
    ["Maya", "Devon"],
    ["Priya", "Jonas"],
    ["Sam", "Alex"],
    ["Rosa", "Theo"],
    ["Nia", "Kai"],
    ["Lena", "Omar"],
  ] as const

  function event() {
    const open = TABLES.length - results.size
    const players = editing === undefined ? undefined : TABLES[editing - 1]
    const counter = (index: number, name: string) =>
      `<div class="e-count"><button type="button" data-count="${index}:-1" aria-label="${name}, minus">−</button><span><strong>${games[index]}</strong>${name}</span><button type="button" data-count="${index}:1" aria-label="${name}, plus">+</button></div>`
    return `${header({ back: ["cards", "Back"], title: "Friday Showdown" })}<div class="a-page"${players ? " inert" : ""}>
      <p class="a-meta small">Modern · Swiss · Best of 3 · Round 3 of 4</p><div class="e-clock">31:42</div>
      <div class="a-buttons"><span>−1 min</span><span>+1 min</span><span>Pause</span></div>
      <div class="a-views"><span aria-current="true">Round</span><span>Players <small>12</small></span><span>Standings</span></div>
      <div class="a-label"><span>Tables</span><span>${results.size}/${TABLES.length}</span></div>
      ${TABLES.map(([a, b], index) => `<button class="a-row e-table" type="button" data-table="${index + 1}"><span>${index + 1}</span><b>${a} vs ${b}</b><em>${results.get(index + 1) ?? "<small>Open</small>"}</em></button>`).join("")}
    </div><div class="a-bottom"${players ? " inert" : ""}>${open ? "<small>Enter every result first</small>" : ""}<span class="a-primary${open ? " off" : ""}">Start round 4</span></div>
    ${players ? `<div class="a-sheet" data-close><div role="dialog" aria-label="Table ${editing} result"><h4>Table ${editing} result</h4>${counter(0, players[0])}${counter(1, players[1])}${counter(2, "Drawn games")}<button class="a-primary" type="button" data-save${games[0] === 2 && games[1] === 2 ? " disabled" : ""}>Save</button></div></div>` : ""}`
  }

  function tradeScreen() {
    const [give, receive] = [total(trade.give.map(card)), total(trade.receive.map(card))]
    const delta = receive - give
    const verdict =
      delta === 0
        ? "Even trade"
        : delta > 0
          ? `You gain ${money(delta)}`
          : `You give ${money(-delta)} more`
    const active = trade[trade.side]
    const rows = demoCards.flatMap((item, index) => {
      const quantity = active.filter((entry) => entry === index).length
      return quantity
        ? `<div class="t-card"><span><b>${item.name}</b><small>${item.set} · #${item.number} · ${money(item.cents * quantity)}</small></span><button type="button" data-less="${index}" aria-label="Remove one ${item.name}">−</button><b>${quantity}</b><button type="button" data-more="${index}" aria-label="Add one ${item.name}">+</button></div>`
        : []
    })
    const results = demoCards.map(
      (item, index) =>
        `<button class="t-result" type="button" data-more="${index}"><span>${item.name} · ${item.set} · #${item.number}</span><small>${money(item.cents)}</small></button>`,
    )
    const any = trade.give.length + trade.receive.length > 0
    return `${header({ back: ["cards", "Back"], title: "Trade calculator", action: '<button type="button" data-clear>Clear</button>' })}<div class="a-page">
      <div class="t-totals"><span>You give<b>${money(give)}</b></span><span>You receive<b>${money(receive)}</b></span></div>
      <p class="t-verdict" data-behind="${delta < 0}">${verdict}</p>${committed ? '<p class="t-saved">Trade saved to your collection.</p>' : ""}
      <div class="t-sides">${(["give", "receive"] as const).map((side) => `<button type="button" data-side="${side}" aria-pressed="${side === trade.side}">You ${side}</button>`).join("")}</div>
      <div class="t-add"><button class="a-field" type="button" data-search aria-expanded="${searching}">Card name to add…</button><button class="a-outline" type="button" data-go="scan">Scan ${trade.side}</button></div>
      ${searching ? results.join("") : rows.join("")}
    </div>${any && !searching ? '<div class="a-bottom"><button class="a-primary" type="button" data-commit>Commit trade</button></div>' : ""}`
  }

  const screens: Record<Exclude<Screen, "board" | "nearby">, () => string> = {
    scan,
    cards,
    deck,
    history,
    pull,
    event,
    trade: tradeScreen,
  }

  // Applies a tap on one of a screen's own controls. False when the tap wasn't on one.
  function tap(target: Element) {
    const el = target.closest<HTMLElement>(
      "[data-scan],[data-version],[data-filter],[data-pull],[data-table],[data-count],[data-save],[data-side],[data-more],[data-less],[data-clear],[data-search],[data-commit],[data-versions]",
    )
    if (!el) {
      if (!target.matches("[data-close]")) return false
      if (editing === undefined) versionsOpen = false
      editing = undefined
      return true
    }
    committed = false
    const { version: v, filter: f, pull: p, table, count, side, more, less } = el.dataset
    if ("scan" in el.dataset) scanned.push(scanned.length + 1)
    else if (v) version = Number(v)
    else if (f) filter = f as typeof filter
    else if (p) {
      if (!pulled.delete(Number(p))) pulled.add(Number(p))
    } else if (table) {
      editing = Number(table)
      const [a = 0, b = 0, drawn = 0] = (results.get(editing) ?? "").split("-").map(Number)
      games = [a, b, drawn]
    } else if (count) {
      const [index, step] = count.split(":").map(Number)
      games = games.map((value, at) =>
        at === index ? Math.min(at === 2 ? 3 : 2, Math.max(0, value + (step ?? 0))) : value,
      )
    } else if ("save" in el.dataset && editing !== undefined) {
      const [a = 0, b = 0, drawn = 0] = games
      results.set(editing, [a, b, ...(drawn ? [drawn] : [])].join("-"))
      editing = undefined
    } else if (side) trade.side = side === "give" ? "give" : "receive"
    else if ("search" in el.dataset) searching = !searching
    else if ("versions" in el.dataset) versionsOpen = !versionsOpen
    else if (more) {
      trade[trade.side].push(Number(more))
      searching = false
    } else if (less) {
      const items = trade[trade.side]
      items.splice(items.lastIndexOf(Number(less)), 1)
    } else if ("clear" in el.dataset || "commit" in el.dataset) {
      trade.give = []
      trade.receive = []
      committed = "commit" in el.dataset
    }
    return true
  }

  // Finds the same control after a redraw, so keyboard focus stays where it was.
  function focusKey(el: Element | null) {
    if (!(el instanceof HTMLElement)) return
    const [name, value] = Object.entries(el.dataset)[0] ?? []
    return name && `[data-${name}="${value ?? ""}"]`
  }

  // A board follows its game for as long as the page lives, so each phone keeps the one it drew.
  const boards = new Map<string, HTMLElement>()
  function boardScreen(screen: "board" | "nearby", phone: number, context: PhoneContext) {
    const key = `${screen}:${phone}`
    const drawn = boards.get(key)
    if (drawn) return drawn
    const el = document.createElement("div")
    el.className = "board-screen"
    boards.set(key, el)
    if (screen === "board") board(el, context)
    else {
      el.innerHTML = '<div class="board-holder board"></div>'
      mountBoard(el.querySelector<HTMLElement>(".board-holder")!, context.nearby)
    }
    return el
  }

  // Draws `screen` into the phone at this index.
  return function mount(el: HTMLElement, phone: number, screen: Screen, context: PhoneContext) {
    if (screen === "board" || screen === "nearby")
      return el.replaceChildren(boardScreen(screen, phone, context))
    editing = undefined
    const html = screens[screen]
    el.innerHTML = `<div class="app" data-screen="${screen}">${html()}</div>`
    const app = el.querySelector<HTMLElement>(".app")!
    // The control that opened the sheet, for focus to return to.
    let opener: string | undefined = "[data-versions]"
    app.addEventListener("click", (event) => {
      const before = focusKey(document.activeElement)
      const wasOpen = app.querySelector(".a-sheet")
      if (!tap(event.target as Element)) return
      const scroll = app.querySelector(".a-page")?.scrollTop ?? 0
      app.innerHTML = html()
      app.querySelector(".a-page")?.scrollTo(0, scroll)
      const isOpen = app.querySelector(".a-sheet")
      if (isOpen && !wasOpen) opener = before
      const focus = isOpen && !wasOpen ? ".a-sheet button" : isOpen || !wasOpen ? before : opener
      const target = focus ? app.querySelector<HTMLElement>(focus) : undefined
      // A control that left with its row hands focus to the screen.
      ;(target ?? el).focus({ preventScroll: true })
    })
    app.addEventListener("keydown", (event) => {
      if (event.key === "Escape") app.querySelector<HTMLElement>(".a-sheet")?.click()
    })
  }
}
