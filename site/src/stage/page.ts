import type { PlaySystemId } from "@/features/game/playSystems"

import { createDemoGame } from "./board"
import { playCommanderDemo } from "./commander"
import { showTapHint } from "./hint"
import { createPokemonDemo } from "./pokemon"
import { createScreens, demoTable, type Screen } from "./screens"
import { createDemoScript } from "./script"
import { createYugiohDemo } from "./yugioh"

// Sam, whose seat faces the reader, attacks Maya and then Devon.
const COMMANDER_DEMO = {
  source: 4,
  damage: [
    [0, 3],
    [1, 2],
  ],
} as const
const FIRST_HINT_MS = 900

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")

function setUpPhone(root: HTMLElement) {
  const system = root.dataset.system as PlaySystemId
  const phones = [...root.querySelectorAll<HTMLElement>(".screen")]
  const features = [...document.querySelectorAll<HTMLElement>("[data-demo]")]
  const copy = [...document.querySelectorAll<HTMLElement>("[data-copy]")]
  const select = document.querySelector<HTMLSelectElement>("[data-game-select]")
  const game = createDemoGame(demoTable(system))
  const nearby = createDemoGame(demoTable("mtg", 4))
  const mount = createScreens()

  function go(screen: Screen) {
    root.dataset.screen = screen
    // The second phone only joins for nearby play.
    phones
      .slice(0, screen === "nearby" ? 2 : 1)
      .forEach((phone, index) => mount(phone, index, screen, { game, nearby }))
    // My cards belongs to the Decks highlight.
    const demo = screen === "cards" ? "deck" : screen
    features.forEach((el) => el.setAttribute("aria-pressed", String(el.dataset.demo === demo)))
    copy.forEach((el) => el.toggleAttribute("data-on", el.dataset.copy === demo))
  }

  // Tabs, menus, and back buttons inside the phone.
  root.addEventListener("click", (event) => {
    const link = (event.target as Element).closest<HTMLElement>("[data-go]")
    if (!link) return
    go(link.dataset.go as Screen)
    // The tapped control is gone, so focus moves to the screen it opened, or the sheet over it.
    const phone = phones[0]!
    const sheet = phone.querySelector<HTMLElement>(".a-sheet button")
    ;(sheet ?? phone).focus({ preventScroll: true })
  })
  features.forEach((el) => el.addEventListener("click", () => go(el.dataset.demo as Screen)))
  select?.addEventListener("change", () => game.reset(demoTable(select.value as PlaySystemId)))
  go("board")
  return { board: phones[0]!.querySelector<HTMLElement>(".board-holder")!, game }
}

// A game's own page plays its scripted demo. Every other board gets one tap, to show it's live.
function playDemo(root: HTMLElement, { board, game }: ReturnType<typeof setUpPhone>) {
  if (root.dataset.play === "game") {
    const { system } = game.setup
    if (system === "mtg")
      return playCommanderDemo(board, game, { ...COMMANDER_DEMO, reducedMotion })
    if (system === "ygo") return createYugiohDemo(board, game, { reducedMotion }).start()
    if (system === "pokemon") return createPokemonDemo(board, game, { reducedMotion }).start()
  }
  if (reducedMotion.matches) return
  const script = createDemoScript(board)
  script.start()
  script.later(FIRST_HINT_MS, () => {
    const plus = board.querySelector('[data-glyph="0:1"]')
    if (plus) showTapHint(plus)
    script.end()
  })
}

const root = document.querySelector<HTMLElement>("[data-phone]")
if (root) playDemo(root, setUpPhone(root))
