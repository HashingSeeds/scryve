import { useEffect, useId } from "react"
import { Alert, Modal, StyleSheet } from "react-native"
import * as Haptics from "expo-haptics"
import { useKeepAwake } from "expo-keep-awake"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"

import { DeckSyncRepository, type MineDeck } from "@/features/decks/decksSync"
import { clearGuestDecks, saveGuestDeck } from "@/features/decks/guestDeck"
import { keepSharedDeck } from "@/features/decks/sharedDecks"
import { applyLocalTableAction, createLocalGame } from "@/features/game/domain"
import { LOCAL_KEYS, LocalGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, LocalGameAccount } from "@/features/game/types"
import type { DeckChoice } from "@/features/stats/deckChoices"
import { ThemeProvider } from "@/theme/context"
import * as crashReporting from "@/utils/crashReporting"
import { save } from "@/utils/storage"

import { CurrentGameScreen } from "./CurrentGameScreen"
import type { Id } from "../../convex/_generated/dataModel"
import { MemoryStorage, refuseWrites } from "../../test/support/memoryStorage"

jest.mock("@/features/rules/rulesSource", () => ({ prefetchRules: jest.fn() }))

const mockAccountDecks: { current: DeckChoice[] } = { current: [] }
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({
  LocalDeckChoicesSource: ({
    ownerId,
    onChange,
  }: {
    ownerId: string
    onChange: (decks: DeckChoice[]) => void
  }) => {
    const { useEffect: useMockEffect } = jest.requireActual<typeof import("react")>("react")
    useMockEffect(() => {
      if (ownerId !== "still-loading") onChange(mockAccountDecks.current)
    }, [onChange, ownerId])
    return null
  },
}))

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}))

function game(playerCount = 2, system?: "pokemon") {
  return createLocalGame({
    players: Array.from({ length: playerCount }, (_, index) => ({
      name: ["Ada", "Grace", "Katherine", "Dorothy", "Evelyn", "Mary"][index],
      color: ["#41476E", "#39755C", "#7B5A91", "#A06A2B", "#B03A58", "#C76542"][index],
    })),
    startingLife: system === "pokemon" ? 6 : 2,
    system,
    now: 1,
  })
}

// why: the test renderer never fades a Modal out, and the summary sheet waits for the end dialog's fade on iOS.
function fadeOut(view: ReturnType<typeof render>) {
  for (const modal of view.UNSAFE_queryAllByType(Modal))
    if (modal.props.visible === false) act(() => modal.props.onDismiss?.())
}

function finishAndRematch(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("confirm-end-game-button"))
  fadeOut(view)
  fireEvent.press(view.getByTestId("rematch-button"))
}

function renderGame(
  initialGame = game(),
  repository = new LocalGameRepository(new MemoryStorage()),
) {
  return render(
    <ThemeProvider initialContext="light">
      <CurrentGameScreen initialGame={initialGame} repository={repository} />
    </ThemeProvider>,
  )
}

function turnsOff() {
  return new LocalGameRepository(new MemoryStorage())
}

function turnsOn() {
  const repository = new LocalGameRepository(new MemoryStorage())
  repository.saveTurnsEnabled(true)
  return repository
}

function firstPlayerBy(mode: "roll" | "pick", system?: string, repository = turnsOff()) {
  repository.saveFirstPlayerMode(system, mode)
  return repository
}

function layoutSeats(view: ReturnType<typeof render>, prefix = "life-card-seat") {
  for (const card of view.queryAllByTestId(new RegExp(`^${prefix}-\\d+$`)))
    fireEvent(card, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 400 } } })
}

describe("CurrentGameScreen", () => {
  it("renders changes immediately and allows negative life", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game()} repository={repository} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-seat-1--1"), "longPress")
    fireEvent.press(view.getByTestId("life-editor-step-1--5"))
    fireEvent.press(view.getByTestId("life-editor-close-seat-1"))
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("−3")
    expect(useKeepAwake).toHaveBeenCalledWith(undefined, {
      suppressDeactivateWarnings: true,
    })
  })

  it("stays awake while another board is still mounted", () => {
    const awake = new Set<string>()
    jest.mocked(useKeepAwake).mockImplementation(function useExpoKeepAwake(tag) {
      const id = useId()
      const held = tag ?? id
      useEffect(() => {
        awake.add(held)
        return () => void awake.delete(held)
      }, [held])
    })

    renderGame()
    renderGame().unmount()

    expect(awake.size).toBe(1)
  })

  it("keeps playing if haptics fail", () => {
    jest.mocked(Haptics.impactAsync).mockRejectedValueOnce(new Error("unavailable"))
    const repository = new LocalGameRepository(new MemoryStorage())
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game()} repository={repository} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("3")
  })

  it("suppresses haptics until the system motion preference is known", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game()} repository={repository} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    expect(Haptics.impactAsync).not.toHaveBeenCalled()
  })

  it("keeps the radial geometry and reveals the petals and the search", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={game()}
          repository={new LocalGameRepository(new MemoryStorage())}
          onDecks={jest.fn()}
          onHistory={jest.fn()}
          onSettings={jest.fn()}
          onSupport={jest.fn()}
          onAccount={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("game-menu-button")).toBeTruthy()
    expect(view.getByTestId("player-name-seat-2")).toHaveTextContent("Grace")
    expect(view.getByTestId("player-mark-seat-2", { includeHiddenElements: true })).toBeTruthy()

    fireEvent.press(view.getByTestId("game-menu-button"))

    expect(view.getByTestId("game-menu-backdrop")).toBeTruthy()
    expect(view.getByTestId("layout-button").props.accessibilityState.disabled).toBe(false)
    expect(view.getByTestId("history-button")).toHaveTextContent("Log")
    expect(view.getByTestId("setup-button")).toBeTruthy()
    expect(view.getByTestId("decks-button")).toBeTruthy()
    expect(view.getByTestId("end-game-button")).toBeTruthy()
    expect(view.getByTestId("board-search-tab-all")).toBeTruthy()
  })

  it("hides the seats from screen readers and touch while the menu is open", () => {
    const view = renderGame()
    fireEvent.press(view.getByTestId("game-menu-button"))

    expect(view.queryByTestId("life-seat-1-1")).toBeNull()
    expect(view.getByTestId("player-grid-frame", { includeHiddenElements: true })).toHaveProp(
      "pointerEvents",
      "none",
    )

    fireEvent.press(view.getByTestId("game-menu-backdrop"))
    expect(view.getByTestId("life-seat-1-1")).toBeTruthy()
  })

  it("lists the game's changes in Log and undoes the latest", () => {
    const view = renderGame()
    fireEvent.press(view.getByTestId("life-seat-1--1"))
    fireEvent.press(view.getByTestId("life-seat-2--1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("history-button"))

    const rows = () =>
      within(view.getByTestId("game-log-dialog"))
        .queryAllByTestId(/^game-log-row-/)
        .map((row) => row.props.accessibilityLabel)
    expect(rows()).toEqual(["Grace −1 to 1", "Ada −1 to 1"])

    fireEvent.press(view.getByTestId("game-log-undo"))
    expect(rows()).toEqual(["Ada −1 to 1"])
    expect(view.getByTestId("life-total-seat-2").props.children).toBe("2")

    fireEvent.press(view.getByTestId("game-log-undo"))
    expect(view.getByText("No changes yet")).toBeTruthy()
    expect(view.getByTestId("game-log-undo").props.accessibilityState.disabled).toBe(true)
  })

  it("goes back to a tapped row in the log after saying how many changes go", () => {
    const view = renderGame()
    fireEvent.press(view.getByTestId("life-seat-1--1"))
    fireEvent.press(view.getByTestId("life-seat-2--1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("history-button"))
    const oldest = () =>
      within(view.getByTestId("game-log-dialog"))
        .getAllByTestId(/^game-log-row-/)
        .at(-1)!

    fireEvent.press(oldest())
    expect(view.getByText("Undoes 2 changes.")).toBeTruthy()
    fireEvent.press(view.getByText("Cancel"))
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("1")

    fireEvent.press(oldest())
    fireEvent.press(view.getByTestId("game-log-go-back-confirm"))
    expect(view.queryByTestId("game-log-dialog")).toBeNull()
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("2")
    expect(view.getByTestId("life-total-seat-2").props.children).toBe("2")
  })

  it("leaves the board alone when setup turns first player off", () => {
    const view = renderGame(game(), turnsOff())
    layoutSeats(view)
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    expect(view.queryByTestId("dice-chip-1-claim")).toBeNull()
  })

  it("rolls for everyone from any seat when setup picks Roll, and its chip leaves on the first life change", () => {
    const rolls = [0.9, 0.1]
    jest.spyOn(Math, "random").mockImplementation(() => rolls.shift() ?? 0)
    const initial = game()
    const repository = firstPlayerBy("roll")
    const view = renderGame(initial, repository)
    layoutSeats(view)
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Roll for who goes first")

    fireEvent.press(view.getByTestId("dice-seat-2"))
    expect(view.queryByTestId("dice-seat-2")).toBeNull()
    expect(view.getByTestId("dice-chip-1-first")).toHaveTextContent("1st")
    expect(repository.loadActiveGame()?.firstPlayerId).toBe(initial.players[0].id)
    expect(view.queryByTestId("dice-chip-2-first")).toBeNull()

    fireEvent.press(view.getByTestId("life-seat-2-1"))
    expect(repository.loadActiveGame()?.firstPlayerId).toBe(initial.players[0].id)
    expect(view.queryByTestId("dice-chip-1-first")).toBeNull()
    expect(view.queryByTestId("dice-seat-1")).toBeNull()

    const inProgress = renderGame(
      { ...game(), players: game().players.map((p, i) => ({ ...p, life: i ? 2 : 1 })) },
      repository,
    )
    expect(inProgress.queryByTestId("dice-seat-1")).toBeNull()
  })

  it("marks the tapped seat first when setup picks We pick", () => {
    const initial = game()
    const repository = firstPlayerBy("pick")
    const view = renderGame(initial, repository)
    layoutSeats(view)
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Mark Ada as going first")
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/Grace.*Going first\?/)

    fireEvent.press(view.getByTestId("dice-seat-2"))
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    expect(view.getByTestId("dice-chip-2-first")).toHaveTextContent("1st")
    expect(repository.loadActiveGame()?.firstPlayerId).toBe(initial.players[1].id)
  })

  it("lets a player skip deciding first player on an offer or rematch choice, and keeps it dismissed", () => {
    const repository = firstPlayerBy("roll")
    const initial = game()
    repository.saveActiveGame(initial)
    const view = renderGame(initial, repository)
    layoutSeats(view)
    expect(view.getByTestId("first-player-skip-1")).toBeTruthy()

    fireEvent.press(view.getByTestId("first-player-skip-1"))
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    expect(view.queryByTestId("dice-seat-2")).toBeNull()
    expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
    expect(repository.loadActiveGame()?.firstPlayerOffered).toBe(true)
    view.unmount()

    const reopened = renderGame(repository.loadActiveGame()!, repository)
    layoutSeats(reopened)
    expect(reopened.queryByTestId("dice-seat-1")).toBeNull()
    reopened.unmount()

    const rematchGame = { ...game(), firstChooserSeat: 1 }
    repository.saveActiveGame(rematchGame)
    const rematch = renderGame(rematchGame, repository)
    layoutSeats(rematch)
    expect(rematch.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
    fireEvent.press(rematch.getByTestId("first-player-skip-2"))
    expect(rematch.queryByTestId("dice-seat-1")).toBeNull()
    expect(rematch.queryByTestId("dice-seat-2")).toBeNull()
    expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
    expect(repository.loadActiveGame()?.firstPlayerOffered).toBe(true)
  })

  it("starts turns on the picked seat when Turns is on", () => {
    const initial = game()
    const repository = firstPlayerBy("pick", undefined, turnsOn())
    const view = renderGame(initial, repository)
    layoutSeats(view)
    expect(view.queryByTestId("dice-chip-1-claim")).toBeNull()

    fireEvent.press(view.getByTestId("dice-seat-2"))
    expect(repository.loadActiveGame()?.turn).toMatchObject({ playerId: initial.players[1].id })
    expect(view.getByTestId("turn-chip-2")).toBeTruthy()
  })
  it("keeps the first-player offer through Pokémon setup and withdraws it once play has begun", () => {
    const context = { operationId: "operation-test-000-1", now: 2 }
    const mtg = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 20,
      system: "mtg",
      now: 1,
    })
    const withPoison = applyLocalTableAction(
      mtg,
      { kind: "counter.changed", playerId: mtg.players[0].id, counterId: "poison", delta: 1 },
      context,
    )
    expect(withPoison).not.toBe(mtg)
    expect(
      renderGame(withPoison, firstPlayerBy("roll", "mtg")).queryByTestId("dice-seat-1"),
    ).toBeNull()

    const pokemon = game(2, "pokemon")
    const placed = applyLocalTableAction(
      pokemon,
      {
        kind: "pokemon.placed",
        playerId: pokemon.players[0].id,
        pokemonId: "pokemon_1",
        slot: "active",
        card: { name: "Pikachu", hp: 60, prizes: 1 },
      },
      context,
    )
    expect(placed).not.toBe(pokemon)
    const view = renderGame(placed, firstPlayerBy("roll", "pokemon"))
    layoutSeats(view, "pokemon-card-seat")
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Flip for who goes first")
  })
  it("remembers a used offer and a rematch's loser across a reopen", () => {
    const repository = firstPlayerBy("roll")
    repository.saveActiveGame(game())
    const rolls = [0.9, 0.1]
    jest.spyOn(Math, "random").mockImplementation(() => rolls.shift() ?? 0)
    const open = () =>
      render(
        <ThemeProvider initialContext="light">
          <CurrentGameScreen initialGame={repository.loadActiveGame()!} repository={repository} />
        </ThemeProvider>,
      )
    const first = open()
    layoutSeats(first)
    fireEvent.press(first.getByTestId("dice-seat-1"))
    first.unmount()

    const reopened = open()
    layoutSeats(reopened)
    expect(reopened.queryByTestId("dice-seat-1")).toBeNull()
    fireEvent.press(reopened.getByTestId("life-seat-1-1"))
    fireEvent.press(reopened.getByTestId("game-menu-button"))
    fireEvent.press(reopened.getByTestId("end-game-button"))
    fireEvent.press(reopened.getByTestId("end-game-winner-0"))
    fireEvent.press(reopened.getByTestId("confirm-end-game-button"))
    reopened.unmount()

    const rematch = open()
    layoutSeats(rematch)
    expect(rematch.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
  })
  it("opens the plane from any seat's bag, even where the seam has no room for it", () => {
    const initial = createLocalGame({
      players: ["Ada", "Grace", "Katherine", "Dorothy"].map((name) => ({ name, color: "#41476E" })),
      startingLife: 20,
      system: "mtg",
      format: "constructed",
      modeSetup: { planechase: {} },
      now: 1,
    })
    const view = renderGame(initial, turnsOff())
    layoutSeats(view)
    fireEvent.press(view.getByTestId("seat-bag-seat-3"))
    fireEvent.press(view.getByTestId("bag-plane-seat-3"))
    expect(view.getByTestId("planar-walk")).toBeTruthy()
  })

  it("puts the planar die beside the active seat's turn chip", () => {
    const initial = createLocalGame({
      players: ["Ada", "Grace", "Katherine", "Dorothy"].map((name) => ({ name, color: "#41476E" })),
      startingLife: 20,
      system: "mtg",
      format: "constructed",
      modeSetup: { planechase: {} },
      now: 1,
    })
    const view = renderGame(initial, turnsOn())
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    const row = within(view.getByTestId("turn-corner-chip-seat-1"))
    expect(row.getByTestId("turn-chip-1")).toBeTruthy()
    expect(row.getByTestId(`planar-die-chip-${initial.players[0]!.id}`)).toBeTruthy()
    expect(view.queryByTestId(`planar-die-chip-${initial.players[1]!.id}`)).toBeNull()
  })

  it("lets a seat other than the archenemy roll the planar die with Turns off", () => {
    const initial = createLocalGame({
      players: ["Ada", "Grace", "Katherine"].map((name) => ({ name, color: "#41476E" })),
      startingLife: 20,
      system: "mtg",
      format: "constructed",
      modeSetup: { archenemy: { seat: 1 }, planechase: {} },
      now: 1,
    })
    const repository = turnsOff()
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("seat-bag-seat-3"))
    fireEvent.press(view.getByTestId("bag-plane-seat-3"))
    fireEvent.press(view.getByTestId("planar-dialog-die"))
    const rolled = repository
      .loadActiveGame()
      ?.table?.modes?.log?.find(({ kind }) => kind === "rolled")
    expect(rolled).toMatchObject({ playerId: initial.players[2]!.id })
  })

  it("rolls the planar die for the teammate whose bag opened the plane", () => {
    const created = createLocalGame({
      players: ["Ada", "Grace", "Katherine", "Dorothy"].map((name) => ({ name, color: "#41476E" })),
      startingLife: 30,
      system: "mtg",
      format: "constructed",
      modeSetup: { planechase: {} },
      teams: [
        [0, 1],
        [2, 3],
      ],
      now: 1,
    })
    const [, , katherine, dorothy] = created.players.map(({ id }) => id)
    const initial = {
      ...created,
      turn: {
        playerId: katherine!,
        number: 1,
        startedAt: 1,
        operationId: "turn-1",
        waiting: true as const,
      },
    }
    const repository = turnsOn()
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("seat-bag-seat-4"))
    fireEvent.press(view.getByTestId("bag-plane-seat-4"))
    fireEvent.press(view.getByTestId("planar-dialog-die"))
    const rolled = repository
      .loadActiveGame()
      ?.table?.modes?.log?.findLast((entry) => entry.kind === "rolled")
    expect(rolled).toMatchObject({ kind: "rolled", playerId: dorothy })
  })

  it("frames and chips every seat of a shared turn, and passes group to group", () => {
    const four = game(4)
    const [ada, grace, katherine, dorothy] = four.players.map(({ id }) => id)
    const initial = {
      ...four,
      turnGroups: [
        [ada, grace],
        [katherine, dorothy],
      ],
    }
    const repository = turnsOn()
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-2-claim"))
    expect(view.getByTestId("turn-chip-1")).toHaveTextContent(/^Turn 1/)
    expect(view.getByTestId("turn-chip-2")).toHaveTextContent(/^Turn 1/)

    fireEvent.press(view.getByTestId("turn-chip-2"))
    expect(repository.loadActiveGame()?.turn).toMatchObject({ playerId: katherine, number: 2 })
    expect(view.queryByTestId("turn-chip-1")).toBeNull()
    expect(view.getByTestId("turn-chip-3")).toBeTruthy()
    expect(view.getByTestId("turn-chip-4")).toBeTruthy()
    expect(view.getByTestId("turn-undo-pass-1")).toBeTruthy()
    expect(view.getByTestId("turn-undo-pass-2")).toBeTruthy()

    fireEvent.press(view.getByTestId("turn-undo-pass-2"))
    expect(repository.loadActiveGame()?.turn).toMatchObject({ playerId: ada, number: 1 })
    expect(view.queryByTestId("turn-undo-pass-1")).toBeNull()
  })

  it("starts a chess clock picked in setup on the first player, waiting until the table's first change", () => {
    const initial = game()
    const repository = turnsOn()
    repository.saveChessMinutes(20)
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    expect(view.getByTestId("turn-chip-1")).toHaveTextContent("Start")

    fireEvent.press(view.getByTestId("life-seat-2-1"))
    expect(repository.loadActiveGame()?.turn).toMatchObject({ playerId: initial.players[0].id })
    expect(repository.loadActiveGame()?.turn?.waiting).toBeUndefined()
    expect(repository.loadActiveGame()?.turn?.bank?.ms).toBe(20 * 60_000)
    expect(view.getByTestId("turn-chip-time")).toBeTruthy()

    fireEvent.press(view.getByTestId("turn-chip-pass-1"))
    expect(repository.loadActiveGame()?.turn?.playerId).toBe(initial.players[1].id)
    expect(view.getByTestId("turn-chip-2")).toBeTruthy()
  })

  it("gives turn one the bank the Game sheet picks, and nothing else moves it", () => {
    const initial = game()
    const repository = turnsOn()
    repository.saveChessMinutes(20)
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    fireEvent.press(view.getByTestId("life-seat-2-1"))
    const bank = () => repository.loadActiveGame()?.turn?.bank?.ms
    const pick = (choice: string) => {
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("setup-button"))
      fireEvent.press(view.getByTestId(choice))
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
    }

    pick("turns-chess-30")
    expect(bank()).toBe(30 * 60_000)
    const before = repository.loadActiveGame()
    pick("turns-chess-30")
    expect(repository.loadActiveGame()).toEqual(before)
    pick("turns-choice-turns")
    expect(bank()).toBeUndefined()

    act(() => repository.saveChessMinutes(10))
    expect(bank()).toBeUndefined()
    pick("turns-chess-30")
    fireEvent.press(view.getByTestId("turn-chip-pass-1"))
    pick("turns-chess-10")
    expect(bank()).toBe(30 * 60_000)
  })

  it("pauses from the clock side of the chess chip and lets another seat claim priority", () => {
    const initial = game()
    const repository = turnsOn()
    repository.saveChessMinutes(20)
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    fireEvent.press(view.getByTestId("turn-chip-1"))

    fireEvent.press(view.getByTestId("turn-chip-clock-1"))
    expect(repository.loadActiveGame()?.turn?.paused).toBe(true)
    expect(repository.loadActiveGame()?.turn?.playerId).toBe(initial.players[0].id)

    fireEvent.press(view.getByTestId("turn-chip-clock-1"))
    expect(repository.loadActiveGame()?.turn?.paused).toBeUndefined()

    fireEvent.press(view.getByTestId("priority-chip-2"))
    expect(repository.loadActiveGame()?.turn?.priorityPlayerId).toBe(initial.players[1].id)
    expect(repository.loadActiveGame()?.turn?.playerId).toBe(initial.players[0].id)

    fireEvent.press(view.getByTestId("priority-chip-2"))
    expect(repository.loadActiveGame()?.turn?.priorityPlayerId).toBeUndefined()
  })

  it("says Pass on the turn chip until this device has passed three times", () => {
    const repository = turnsOn()
    const view = renderGame(game(), repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    const passFrom = (seat: number) => {
      expect(view.getByTestId(`turn-chip-${seat}`)).toHaveTextContent(/Pass/)
      fireEvent.press(view.getByTestId(`turn-chip-${seat}`))
    }
    passFrom(1)
    passFrom(2)
    passFrom(1)
    expect(view.getByTestId("turn-chip-2")).not.toHaveTextContent(/Pass/)
    expect(repository.passLabelShown()).toBe(false)
  })

  it("moves the turn chip into the name row when the head corner is too short to hold it", () => {
    const view = renderGame(game(), turnsOn())
    for (const card of view.queryAllByTestId(/^life-card-seat-\d+$/))
      fireEvent(card, "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 400 } },
      })
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    expect(
      within(view.getByTestId("turn-corner-chip-seat-1")).getByTestId("turn-chip-1"),
    ).toBeTruthy()

    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 90, height: 400 } },
    })
    expect(view.queryByTestId("turn-corner-chip-seat-1")).toBeNull()
    expect(within(view.getByTestId("turn-row-chip-seat-1")).getByTestId("turn-chip-1")).toBeTruthy()
  })

  it("moves the turn chip into the name row when even its smallest size overflows the head corner", () => {
    const view = renderGame(game(), turnsOn())
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    const chipWidth = (width: number) =>
      fireEvent(view.getByTestId("turn-corner-chip-seat-1"), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 36 } },
      })
    chipWidth(1_000)
    chipWidth(900)
    expect(view.getByTestId("turn-corner-chip-seat-1")).toBeTruthy()

    chipWidth(800)
    expect(view.queryByTestId("turn-corner-chip-seat-1")).toBeNull()
    expect(within(view.getByTestId("turn-row-chip-seat-1")).getByTestId("turn-chip-1")).toBeTruthy()
  })

  it("steps the turn chip down to its number, then to just the pass, while its head corner leaves too little room", () => {
    const view = renderGame(game(), turnsOn())
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    const chipWidth = (width: number) =>
      fireEvent(view.getByTestId("turn-corner-chip-seat-1"), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 36 } },
      })

    chipWidth(60)
    expect(view.getByTestId("player-name-seat-1")).toBeTruthy()
    expect(view.getByTestId("turn-chip-time")).toHaveTextContent("Turn 1")

    chipWidth(1_000)
    expect(view.getByTestId("turn-chip-time")).toHaveTextContent(/^1$/)
    expect(view.getByTestId("turn-chip-1").props.accessibilityLabel).toMatch(/^Turn 1/)

    chipWidth(900)
    expect(view.queryByTestId("turn-chip-time")).toBeNull()
    expect(view.getByTestId("turn-chip-1").props.accessibilityLabel).toMatch(/^Turn 1/)
  })

  it("steps a chess clock chip down to whole minutes, and Start to its glyph, while its head corner leaves too little room", () => {
    const repository = turnsOn()
    repository.saveChessMinutes(20)
    const view = renderGame(game(), repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    const chipWidth = (width: number) =>
      fireEvent(view.getByTestId("turn-corner-chip-seat-1"), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 36 } },
      })
    chipWidth(1_000)
    expect(view.getByTestId("turn-chip-1")).not.toHaveTextContent("Start")

    fireEvent.press(view.getByTestId("life-seat-2-1"))
    chipWidth(900)
    expect(view.getByTestId("turn-chip-time")).toHaveTextContent(/^(19|20)m$/)
    expect(view.getByTestId("turn-chip-pass-1").props.accessibilityLabel).toMatch(/\d+:\d{2}/)

    const priorityWidth = (width: number) =>
      fireEvent(view.getByTestId("turn-corner-chip-seat-2"), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 36 } },
      })
    priorityWidth(1_000)
    priorityWidth(900)
    expect(view.getByTestId("priority-chip-time-2")).toHaveTextContent(/^(19|20)m$/)
    expect(view.getByTestId("priority-chip-2").props.accessibilityLabel).toMatch(/\d+:\d{2}/)
  })

  it("forgets who went first when the result is cleared before play", () => {
    const rolls = [0.9, 0.1]
    jest.spyOn(Math, "random").mockImplementation(() => rolls.shift() ?? 0)
    const initial = game()
    const repository = firstPlayerBy("roll")
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("dice-seat-1"))
    expect(repository.loadActiveGame()?.firstPlayerId).toBe(initial.players[0].id)
    fireEvent.press(view.getByTestId("dice-chip-1-first"))
    expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
  })
  it("flips a coin for Pokémon and lets the winner choose first or second", () => {
    jest.spyOn(Math, "random").mockReturnValue(0.5)
    const initial = game(2, "pokemon")
    const repository = firstPlayerBy("roll", "pokemon")
    const view = renderGame(initial, repository)
    layoutSeats(view, "pokemon-card-seat")
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Flip for who goes first")

    fireEvent.press(view.getByTestId("dice-seat-1"))
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Won the flip/)
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Waiting for the choice")

    expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
    fireEvent.press(view.getByTestId("dice-go-second"))
    expect(repository.loadActiveGame()?.firstPlayerId).toBe(initial.players[0].id)
    expect(view.getByTestId("dice-chip-1-first")).toHaveTextContent("1st")
    expect(view.queryByTestId("dice-seat-2")).toBeNull()
  })
  it("rolls off for first when Pokémon has more than two players", () => {
    const view = renderGame(game(3, "pokemon"), firstPlayerBy("roll", "pokemon"))
    layoutSeats(view, "pokemon-card-seat")
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Roll for who goes first")
  })
  it("hands a rematch's first choice to the player who lost", () => {
    const repository = turnsOff()
    const view = renderGame(game(), repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    act(() => repository.saveFirstPlayerMode(undefined, "roll"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    finishAndRematch(view)
    layoutSeats(view)

    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
    fireEvent.press(view.getByTestId("dice-go-first"))
    expect(view.getByTestId("dice-chip-2-first")).toHaveTextContent("1st")
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
  })

  it("withdraws the loser's choice when setup turns first player off", () => {
    const repository = turnsOff()
    const view = renderGame(game(), repository)
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    act(() => repository.saveFirstPlayerMode(undefined, "roll"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    finishAndRematch(view)
    layoutSeats(view)
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)

    act(() => repository.saveFirstPlayerMode(undefined, "off"))
    expect(view.queryByTestId("dice-seat-2")).toBeNull()
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
  })

  it("leaves a rematch alone when setup turns first player off", () => {
    const view = renderGame(game(), turnsOff())
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    finishAndRematch(view)
    layoutSeats(view)
    expect(view.queryByTestId("dice-seat-2")).toBeNull()
  })
  it("moves the menu to a shared four-card junction", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={game(6)}
          repository={new LocalGameRepository(new MemoryStorage())}
        />
      </ThemeProvider>,
    )

    const menuStyle = StyleSheet.flatten(view.getByTestId("game-menu-anchor").props.style)
    expect(menuStyle).toMatchObject({ left: "50%", top: `${(2 / 3) * 100}%` })
    expect(menuStyle.right).toBeUndefined()
    expect(view.getByTestId("player-grid-row-2")).toBeTruthy()

    fireEvent.press(view.getByTestId("game-menu-button"))
    expect(view.getByTestId("layout-button").props.accessibilityState.disabled).toBe(false)
    fireEvent.press(view.getByTestId("layout-button"))
    expect(view.getByTestId("layout-tabletop")).toBeTruthy()
  })

  it("scrolls the layout choices and seat map while Done stays reachable", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={game(5)}
          repository={new LocalGameRepository(new MemoryStorage())}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("layout-button"))
    const scroll = within(view.getByTestId("layout-picker-scroll"))
    expect(scroll.getByTestId("seat-arrangement")).toBeTruthy()
    expect(scroll.queryByText("Done")).toBeNull()
    expect(within(view.getByTestId("layout-picker-dialog")).getByText("Done")).toBeTruthy()
  })

  it("changes and persists the four-player layout from the radial menu", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game(4)} repository={repository} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-menu-button"))
    expect(view.getByTestId("layout-button")).toBeEnabled()
    fireEvent.press(view.getByTestId("layout-button"))
    fireEvent.press(view.getByTestId("layout-tabletop"))

    expect(view.getByTestId("player-grid-row-2")).toBeTruthy()
    await waitFor(() => expect(repository.loadActiveGame()?.layout).toBe("tabletop"))
  })

  it("keeps the finished game under its summary until Rematch starts the same table", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const view = renderGame(initial, repository)
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    expect(view.queryByTestId("finished-game-sheet")).toBeNull()
    fadeOut(view)

    expect(
      within(view.getByTestId("finished-game-sheet")).getByText("Ada won at 3 life"),
    ).toBeTruthy()
    expect(
      view.getByTestId("life-total-seat-1", { includeHiddenElements: true }).props.children,
    ).toBe("3")
    expect(repository.loadHistory().map(({ id }) => id)).toEqual([initial.id])
    const rematch = repository.loadActiveGame()
    expect(rematch?.id).not.toBe(initial.id)
    expect(rematch?.players.map(({ name, color }) => [name, color])).toEqual(
      initial.players.map(({ name, color }) => [name, color]),
    )

    fireEvent.press(view.getByTestId("finished-game-expand"))
    expect(view.getByTestId("finished-game-share")).toBeTruthy()
    expect(
      view.queryByTestId("life-total-seat-1", { includeHiddenElements: true })?.props.children,
    ).toBe("3")

    fireEvent.press(view.getByTestId("rematch-button"))
    expect(view.queryByTestId("finished-game-sheet")).toBeNull()
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("2")
    expect(repository.loadActiveGame()?.id).toBe(rematch?.id)
  })

  it("opens setup from the summary's New game once the sheet has left, and reopens it from the menu", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const onSetup = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game()} repository={repository} onSetup={onSetup} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("sheet-swipe-down"))
    expect(view.queryByTestId("finished-game-sheet")).toBeNull()

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByLabelText("Game summary"))
    fireEvent.press(view.getByTestId("new-game-button"))

    expect(onSetup).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId("finished-game-sheet")).toBeNull()
  })

  it("leaves a finished board behind a dismissed summary inert, with no Undo or Layout", () => {
    const view = renderGame()
    layoutSeats(view)
    expect(view.getByTestId("seat-name-seat-1")).toBeTruthy()
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("sheet-swipe-down"))
    layoutSeats(view)

    expect(view.queryByTestId("seat-name-seat-1")).toBeNull()
    expect(view.queryByTestId("life-seat-1-1")).toBeNull()
    fireEvent.press(view.getByTestId("game-menu-button"))
    expect(view.getByTestId("layout-button").props.accessibilityState.disabled).toBe(true)
    fireEvent.press(view.getByTestId("history-button"))
    expect(view.getByTestId("game-log-undo").props.accessibilityState.disabled).toBe(true)
  })

  it("takes the plane off a finished board, so the planar die and modes stay closed", () => {
    const planar = createLocalGame({
      players: ["Ada", "Grace"].map((name) => ({ name, color: "#41476E" })),
      startingLife: 2,
      system: "mtg",
      format: "constructed",
      modeSetup: { planechase: {} },
      now: 1,
    })
    const view = renderGame(planar)
    layoutSeats(view)
    expect(view.getByTestId("plane-plate")).toBeTruthy()
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("sheet-swipe-down"))

    expect(view.queryByTestId("plane-plate", { includeHiddenElements: true })).toBeNull()
  })

  it("says once that the rematch can't be saved, and Rematch still starts it", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
    const initial = game()
    repository.saveActiveGame(initial)
    const save = repository.saveActiveGame.bind(repository)
    jest.spyOn(repository, "saveActiveGame").mockImplementation((next) => {
      if (next.id !== initial.id) throw new Error("Storage is full")
      save(next)
    })
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={initial} repository={repository} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    finishAndRematch(view)

    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    expect(repository.loadHistory()).toHaveLength(1)
    expect(alert).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("2")
    alert.mockRestore()
  })

  it("still leaves the board and reports the crash when Discard cannot write history", async () => {
    const crash = jest.spyOn(crashReporting, "reportCrash").mockImplementation(() => undefined)
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const initial = game()
    repository.saveActiveGame(initial)
    const onGameDiscarded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={initial}
          repository={repository}
          onGameDiscarded={onGameDiscarded}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    const refuse = refuseWrites(storage, LOCAL_KEYS.historyIndex)
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))

    await waitFor(() => expect(onGameDiscarded).toHaveBeenCalledTimes(1))
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    expect(repository.loadActiveGame()).toBeNull()
    expect(crash).toHaveBeenCalledTimes(1)
    refuse.mockRestore()
    crash.mockRestore()
  })

  it("discards an untouched game without adding it to history", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const onGameDiscarded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={initial}
          repository={repository}
          onGameDiscarded={onGameDiscarded}
        />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("end-game-button")).toBeNull()
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(view.queryByTestId("layout-picker-dialog")).toBeNull()
    expect(view.getByTestId("end-game-dialog")).toBeTruthy()
    fireEvent.press(view.getByTestId("discard-game-button"))
    await waitFor(() => {
      expect(onGameDiscarded).toHaveBeenCalledTimes(1)
      expect(repository.loadActiveGame()).toBeNull()
      expect(repository.loadHistory()).toEqual([])
    })
  })

  it("closes the end prompt with Cancel and leaves the game as it was", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const view = renderGame(initial, repository)

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("cancel-end-game-button"))

    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    expect(repository.loadActiveGame()).toEqual(initial)
    expect(repository.loadHistory()).toEqual([])
  })

  it("files a discarded game in history, offers it back on the next board, and Undo restores it exactly", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const board = (initialGame: ReturnType<typeof game>) => (
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={initialGame}
          repository={repository}
          onGameDiscarded={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(board(game()))
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    const played = repository.loadActiveGame()

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadHistory()).toMatchObject([{ id: played?.id, status: "abandoned" }])

    view.rerender(board(game()))
    await waitFor(() => expect(view.getByTestId("game-discarded-toast")).toBeTruthy())
    fireEvent.press(view.getByTestId("game-discarded-undo-button"))

    expect(view.queryByTestId("game-discarded-toast")).toBeNull()
    expect(repository.loadActiveGame()).toEqual(played)
    expect(repository.recentlyDiscarded()).toBeUndefined()
    expect(repository.loadHistory()).toEqual([])
  })

  it("keeps Discard separate and enables Finish only after choosing a result", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={initial} repository={repository} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))

    expect(view.getByTestId("discard-game-button")).toBeTruthy()
    expect(view.getByTestId("confirm-end-game-button").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(view.getByTestId("end-game-winner-1"))
    expect(view.getByTestId("confirm-end-game-button").props.accessibilityState.disabled).toBe(
      false,
    )

    fireEvent.press(view.getByTestId("end-game-winner-1"))
    expect(view.getByTestId("confirm-end-game-button").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(view.getByTestId("end-game-result-draw"))
    expect(view.getByTestId("confirm-end-game-button").props.accessibilityState.disabled).toBe(
      false,
    )

    fireEvent.press(view.getByTestId("end-game-result-draw"))
    expect(view.getByTestId("confirm-end-game-button").props.accessibilityState.disabled).toBe(true)
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    expect(repository.loadHistory()).toEqual([])
  })

  it("offers a team as one winner choice and records every seat in it", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const four = game(4)
    const [ada, grace, katherine, dorothy] = four.players.map(({ id }) => id)
    const initial = {
      ...four,
      turnGroups: [
        [ada, grace],
        [katherine, dorothy],
      ],
    }
    repository.saveActiveGame(initial)
    const view = renderGame(initial, repository)

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    expect(view.queryByTestId("end-game-winner-1")).toBeNull()
    expect(view.queryByTestId("end-game-winner-3")).toBeNull()
    expect(view.getAllByTestId("team-marks")).toHaveLength(2)
    fireEvent.press(view.getByTestId("end-game-winner-2"))
    expect(view.getByLabelText("Katherine & Dorothy, 2 life, winner")).toBeTruthy()
    fireEvent.press(view.getByTestId("confirm-end-game-button"))

    await waitFor(() => {
      expect(repository.loadHistory()[0]).toMatchObject({
        result: { kind: "win", winnerPlayerIds: [katherine, dorothy] },
        turnGroups: initial.turnGroups,
      })
    })
  })

  it("records the winner the host picks before ending the game", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={initial} repository={repository} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-1"))
    expect(view.getByLabelText("Grace, 2 life, winner")).toBeTruthy()
    expect(view.getByLabelText("Ada, 2 life")).toBeTruthy()
    expect(view.getByTestId("end-game-winner-1").props.accessibilityState.selected).toBe(true)
    expect(view.getByTestId("end-game-winner-0").props.accessibilityState.selected).toBe(false)
    fireEvent.press(view.getByTestId("confirm-end-game-button"))

    await waitFor(() => {
      expect(repository.loadHistory()[0].result).toEqual({
        kind: "win",
        winnerPlayerIds: [initial.players[1].id],
      })
    })
  })

  it("says who wins once every other seat is out, until one comes back or it is closed while the standing stays put", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game(3)
    repository.saveActiveGame(initial)
    const view = renderGame(initial, repository)
    const knockOut = (seat: number) => {
      fireEvent.press(view.getByTestId(`life-seat-${seat}--1`))
      fireEvent.press(view.getByTestId(`life-seat-${seat}--1`))
    }

    knockOut(1)
    expect(view.queryByTestId("game-standing-toast")).toBeNull()
    knockOut(2)
    expect(within(view.getByTestId("game-standing-toast")).getByText("Katherine wins")).toBeTruthy()

    fireEvent.press(view.getByTestId("life-seat-2-1"))
    expect(view.queryByTestId("game-standing-toast")).toBeNull()
    fireEvent.press(view.getByTestId("life-seat-2--1"))
    fireEvent.press(view.getByTestId("game-standing-toast-close"))
    expect(view.queryByTestId("game-standing-toast")).toBeNull()
    fireEvent.press(view.getByTestId("life-seat-3--1"))
    expect(view.queryByTestId("game-standing-toast")).toBeNull()

    fireEvent.press(view.getByTestId("life-seat-2-1"))
    fireEvent.press(view.getByTestId("life-seat-2--1"))
    expect(within(view.getByTestId("game-standing-toast")).getByText("Katherine wins")).toBeTruthy()
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("life-seat-3--1"))
    expect(within(view.getByTestId("game-standing-toast")).getByText("Ada wins")).toBeTruthy()
    fireEvent.press(view.getByTestId("game-standing-end-button"))
    expect(view.getByTestId("end-game-winner-0").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("confirm-end-game-button"))

    await waitFor(() => {
      expect(repository.loadHistory()[0].result).toEqual({
        kind: "win",
        winnerPlayerIds: [initial.players[0].id],
      })
    })
    fadeOut(view)
    expect(view.getByTestId("finished-game-sheet")).toBeTruthy()
  })

  it("records a draw and drops any picked winner", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    repository.saveActiveGame(initial)
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={initial} repository={repository} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    expect(view.getByTestId("end-game-winner-0").props.accessibilityState.selected).toBe(false)
    fireEvent.press(view.getByTestId("confirm-end-game-button"))

    await waitFor(() => {
      expect(repository.loadHistory()[0].result).toEqual({ kind: "draw" })
    })
  })
  describe("commander damage", () => {
    function commanderGame(playerCount = 4) {
      return createLocalGame({
        players: Array.from({ length: playerCount }, (_, index) => ({
          name: ["Ada", "Grace", "Katherine", "Dorothy"][index],
          color: ["#41476E", "#39755C", "#7B5A91", "#A06A2B"][index],
        })),
        startingLife: 40,
        system: "mtg",
        format: "commander",
        now: 1,
      })
    }

    const renderGame = (initialGame = commanderGame()) => {
      const view = render(
        <ThemeProvider initialContext="light">
          <CurrentGameScreen
            initialGame={initialGame}
            repository={new LocalGameRepository(new MemoryStorage())}
          />
        </ThemeProvider>,
      )
      layoutSeats(view)
      return view
    }

    const life = (view: ReturnType<typeof renderGame>, seat: number) =>
      view.getByTestId(`life-total-seat-${seat}`, { includeHiddenElements: true }).props.children

    it("stays out of the way outside Commander", () => {
      const view = renderGame(
        createLocalGame({
          players: [
            { name: "Ada", color: "#41476E" },
            { name: "Grace", color: "#39755C" },
          ],
          startingLife: 20,
          system: "mtg",
          format: "standard",
          now: 1,
        }),
      )
      expect(view.queryByTestId("commander-mark-seat-1")).toBeNull()
    })

    it("deals commander damage by picking a defender from the mark's picker, moving life once", () => {
      const view = renderGame()
      fireEvent(view.getByTestId("player-grid"), "layout", {
        nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
      })
      fireEvent.press(view.getByTestId("commander-mark-seat-1"))
      fireEvent.press(view.getByTestId("commander-pick-defender-2"))
      for (let press = 0; press < 3; press += 1)
        fireEvent.press(view.getByTestId("life-seat-2-planted-primary"))

      expect(life(view, 2)).toBe("37")
      expect(view.getByLabelText("Seat 2, Grace, 3 from Ada")).toBeTruthy()
    })

    it("marks 21 from one commander as eliminated", () => {
      const view = renderGame()
      fireEvent(view.getByTestId("player-grid"), "layout", {
        nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
      })
      fireEvent.press(view.getByTestId("commander-mark-seat-1"))
      fireEvent.press(view.getByTestId("commander-pick-defender-2"))
      for (let press = 0; press < 21; press += 1)
        fireEvent.press(view.getByTestId("life-seat-2-planted-primary"))

      expect(
        view.getByTestId("life-eliminated-seat-2", { includeHiddenElements: true }),
      ).toBeTruthy()
      expect(view.queryByTestId("life-eliminated-seat-3")).toBeNull()
      expect(view.getByTestId("game-board")).toBeTruthy()
    })
  })
})

it.each([false, true])(
  "attributes stale-prompt completion without retaining it after cancellation: %s",
  (cancelPrompt) => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const archive = jest.spyOn(repository, "archiveGame")
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={game()} initialEndOpen repository={repository} />
      </ThemeProvider>,
    )
    expect(archive).not.toHaveBeenCalled()
    if (cancelPrompt) {
      fireEvent.press(view.getByTestId("end-game-backdrop"))
      expect(archive).not.toHaveBeenCalled()
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
    }
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    expect(archive).toHaveBeenCalledWith(
      expect.objectContaining({ status: "finished" }),
      cancelPrompt ? "game_menu" : "stale_game_prompt",
      undefined,
    )
  },
)

describe("CurrentGameScreen mulligans", () => {
  function deckGame(freeMulligans: "none" | "first" | "all" = "first") {
    return createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account: { ownerId: "owner", meSeat: 0, deckKey: "burn", freeMulligans },
      now: 1,
    })
  }

  it("asks the deck's seat to keep, counts free and paid mulligans, and records the kept hand", () => {
    const repository = turnsOff()
    const view = renderGame(deckGame(), repository)
    layoutSeats(view)
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?/)
    expect(view.queryByTestId("dice-seat-2")).toBeNull()

    fireEvent.press(view.getByTestId("mulligan-mulligan"))
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?Free, draw 7/)
    fireEvent.press(view.getByTestId("mulligan-mulligan"))
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 6\?Draw 7, bottom 1/)

    fireEvent.press(view.getByTestId("mulligan-keep"))
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    expect(repository.loadActiveGame()?.account).toMatchObject({
      freeMulligans: "first",
      mulligans: 2,
    })
  })

  it("stops asking about the hand once the game is finished before play", () => {
    const view = renderGame(deckGame(), turnsOff())
    layoutSeats(view)
    expect(view.getByTestId("mulligan-keep")).toBeTruthy()
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("sheet-swipe-down"))
    layoutSeats(view)

    expect(view.queryByTestId("mulligan-keep")).toBeNull()
  })

  it("offers Add details on the sheet when the deck was only named in setup", () => {
    const onDeckDetails = jest.fn()
    const initial = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account: {
        ownerId: "device_abc",
        meSeat: 0,
        deckKey: "placeholder-abc",
        deckName: "Borrowed Rowan",
      },
      now: 1,
    })
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={initial}
          repository={turnsOff()}
          onDeckDetails={onDeckDetails}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("add-deck-details"))
    expect(onDeckDetails).toHaveBeenCalledWith(initial.id)
  })

  it("explains the group's rule on the card and opens the full rule", () => {
    const onRules = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={deckGame("all")}
          repository={turnsOff()}
          onRules={onRules}
        />
      </ThemeProvider>,
    )
    layoutSeats(view)
    fireEvent.press(view.getByTestId("mulligan-help"))
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/Every mulligan free/)
    fireEvent.press(view.getByTestId("mulligan-rule"))
    expect(onRules).toHaveBeenCalledWith("mtg", "103.5")
    fireEvent.press(view.getByTestId("mulligan-close"))
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?/)
  })

  it("records nothing when skipped or when play begins first", () => {
    const skipped = turnsOff()
    const view = renderGame(deckGame(), skipped)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("mulligan-skip"))
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    expect(skipped.loadActiveGame()?.account?.mulligans).toBeUndefined()

    const played = turnsOff()
    const other = renderGame(deckGame(), played)
    layoutSeats(other)
    fireEvent.press(other.getByTestId("mulligan-mulligan"))
    fireEvent.press(other.getByTestId("life-seat-2-1"))
    expect(other.queryByTestId("dice-seat-1")).toBeNull()
    expect(played.loadActiveGame()?.account?.mulligans).toBeUndefined()
  })

  it("asks again when setup swaps the deck, swaps it back, or moves the seat", () => {
    const repository = turnsOff()
    const initial = deckGame()
    const view = renderGame(initial, repository)
    layoutSeats(view)
    fireEvent.press(view.getByTestId("mulligan-skip"))
    expect(view.queryByTestId("dice-seat-1")).toBeNull()
    const swapped = { ...initial, account: { ...initial.account!, deckKey: "ramp" }, updatedAt: 2 }
    view.rerender(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={swapped} repository={repository} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?/)
    view.rerender(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen initialGame={{ ...initial, updatedAt: 3 }} repository={repository} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?/)

    fireEvent.press(view.getByTestId("mulligan-skip"))
    const moved = { ...initial.account!, mePlayerId: initial.players[1].id }
    view.rerender(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={{ ...initial, account: moved, updatedAt: 4 }}
          repository={repository}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Keep 7\?/)
  })

  it("waits for the first player roll before asking", () => {
    const rolls = [0.9, 0.1]
    jest.spyOn(Math, "random").mockImplementation(() => rolls.shift() ?? 0)
    const repository = firstPlayerBy("roll", "mtg")
    const view = renderGame(deckGame(), repository)
    layoutSeats(view)
    expect(view.getByTestId("dice-seat-1").props.accessibilityLabel).toBe("Roll for who goes first")
    fireEvent.press(view.getByTestId("dice-seat-2"))
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent(/^Keep 7\?/)
  })
})

describe("CurrentGameScreen seat panel", () => {
  const deck = (name: string, lastPlayedAt: number, system = "mtg"): DeckChoice => ({
    versionId: `v-${name}`,
    deckId: `d-${name}`,
    deckKey: `k-${name}`,
    name,
    system,
    format: "commander",
    lastPlayedAt,
  })
  const freshBoard = (ownerId?: string, meSeat?: number, board?: Partial<LocalGame>) => {
    const repository = new LocalGameRepository(new MemoryStorage())
    if (meSeat !== undefined) repository.saveMeSeat(meSeat)
    const initialGame = { ...game(), system: "mtg" as const, format: "commander", ...board }
    const onSetup = jest.fn()
    const onAddDeck = jest.fn()
    const screen = (owner?: string) => (
      <ThemeProvider initialContext="dark">
        <CurrentGameScreen
          initialGame={initialGame}
          fresh
          repository={repository}
          ownerId={owner}
          onSetup={onSetup}
          onAddDeck={onAddDeck}
        />
      </ThemeProvider>
    )
    const view = render(screen(ownerId))
    fireEvent(view.getByTestId("player-grid"), "layout", {
      nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
    })
    const switchOwner = (owner: string) => view.rerender(screen(owner))
    return { view, repository, initialGame, onSetup, onAddDeck, switchOwner }
  }

  it("offers a deck on the seat setup will make yours, before setup has run", () => {
    mockAccountDecks.current = []
    const deckRows = (ownerId?: string, meSeat?: number) => {
      const { view } = freshBoard(ownerId, meSeat)
      return [1, 2].map((seat) => {
        fireEvent.press(view.getByTestId(`seat-name-seat-${seat}`))
        const row = view.queryByTestId(`seat-panel-deck-${seat}`)
        fireEvent.press(view.getByTestId(`seat-panel-close-${seat}`))
        return !!row
      })
    }
    expect(deckRows("owner")).toEqual([true, false])
    expect(deckRows("owner", 1)).toEqual([false, true])
    expect(deckRows("owner", 3)).toEqual([false, false])
    expect(deckRows()).toEqual([true, false])
  })

  it("offers no deck row on a later game of a match, where setup has decks locked", () => {
    mockAccountDecks.current = [deck("Atraxa", 1)]
    const { view } = freshBoard("owner", undefined, {
      match: { id: "m1", bestOf: 3, gameNumber: 2, wins: [1, 0], draws: 0 },
    })
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    expect(view.queryByTestId("seat-panel-deck-1")).toBeNull()
  })

  it("leaves a board another account saved, and a later match game, without a deck row", () => {
    mockAccountDecks.current = [deck("Atraxa", 1)]
    const seatRow = (ownerId: string, board: Partial<LocalGame>) => {
      const players = game().players
      const { view } = freshBoard(ownerId, undefined, {
        ...board,
        players,
        account: { ownerId: "alice", mePlayerId: players[0].id },
      })
      fireEvent.press(view.getByTestId("seat-name-seat-1"))
      const row = view.queryByTestId("seat-panel-deck-1")
      if (row) fireEvent.press(row)
      return { list: !!view.queryByTestId("seat-panel-no-deck-1"), row: !!row }
    }
    expect(seatRow("alice", {})).toEqual({ list: true, row: true })
    expect(seatRow("bob", {}).list).toBe(false)
    expect(
      seatRow("alice", { match: { id: "m1", bestOf: 3, gameNumber: 2, wins: [1, 0], draws: 0 } }),
    ).toEqual({ list: false, row: false })
  })

  it("keeps a device-owned board's deck row after sign-in", () => {
    mockAccountDecks.current = []
    const players = game().players
    const { view } = freshBoard("user-b", undefined, {
      players,
      account: { ownerId: "device_abc", mePlayerId: players[0].id },
    })
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    expect(view.queryByTestId("seat-panel-deck-1")).not.toBeNull()
  })

  const attachedBoard = (board: Partial<LocalGame>, account: Partial<LocalGameAccount>) => {
    const players = game().players
    const onOpenDeck = jest.fn()
    const initialGame: LocalGame = {
      ...game(),
      system: "mtg",
      format: "commander",
      players,
      ...board,
      account: { ownerId: "owner", mePlayerId: players[0].id, ...account },
    }
    const repository = new LocalGameRepository(new MemoryStorage())
    const screen = (boardReturns: number) => (
      <ThemeProvider initialContext="dark">
        <CurrentGameScreen
          initialGame={initialGame}
          repository={repository}
          ownerId="owner"
          onSetup={jest.fn()}
          onOpenDeck={onOpenDeck}
          boardReturns={boardReturns}
        />
      </ThemeProvider>
    )
    const view = render(screen(0))
    fireEvent(view.getByTestId("player-grid"), "layout", {
      nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
    })
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    return { view, onOpenDeck, returnToBoard: () => view.rerender(screen(1)) }
  }

  it("opens a local match's deck mid-match, with no way to change it", () => {
    clearGuestDecks()
    const local = saveGuestDeck(
      { name: "Elves", format: "commander", game: "mtg", cards: [] },
      { deckKey: "elves" },
    )
    const { view, onOpenDeck } = attachedBoard(
      { match: { id: "m1", bestOf: 3, gameNumber: 2, wins: [1, 0], draws: 0 } },
      { deckKey: "elves" },
    )
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    expect(onOpenDeck).toHaveBeenCalledWith(expect.stringContaining(local.localId))
    expect(view.queryByTestId("seat-panel-deck-1-change")).toBeNull()
    clearGuestDecks()
  })

  it("rereads the attached deck when play returns to the board after a deck edit", () => {
    const shelf = new DeckSyncRepository(
      "owner",
      undefined,
      process.env.EXPO_PUBLIC_CONVEX_URL?.trim(),
    )
    const atraxa = (name: string) =>
      ({
        _id: "deck-1",
        name,
        format: "commander",
        game: "mtg",
        latestVersionId: "v1",
        versions: [{ _id: "v1", versionNumber: 1 }],
      }) as unknown as MineDeck
    shelf.saveShelf([atraxa("Atraxa")])
    const { view, returnToBoard } = attachedBoard({}, { deckVersionId: "v1" as Id<"deckVersions"> })
    expect(view.getByText("Atraxa")).toBeTruthy()
    shelf.saveShelf([atraxa("Atraxa, edited")])
    returnToBoard()
    expect(view.getByText("Atraxa, edited")).toBeTruthy()
    shelf.saveShelf([])
  })

  it("shows every matching shared deck inline past the first two", () => {
    mockAccountDecks.current = []
    const keys = ["b", "c", "d"].map((hex) => `shared-${hex.repeat(32)}`)
    keys.forEach((deckKey, index) =>
      keepSharedDeck(
        {
          deckKey,
          fingerprint: `v1:${"c".repeat(64)}`,
          name: `Borrowed ${index}`,
          game: "mtg",
          format: "commander",
          cards: [{ name: "Sol Ring", quantity: 1 }],
        },
        "abc".charAt(index).repeat(43),
      ),
    )
    const { view } = freshBoard("owner")
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    for (const deckKey of keys) {
      expect(view.getByTestId(`seat-panel-deck-1-${deckKey}`)).toBeTruthy()
    }
    save("decks.shared.v1", [])
  })

  it("swaps in another version of the attached deck", async () => {
    mockAccountDecks.current = [
      { ...deck("Atraxa", 1), versionId: "v-Atraxa-2", versionLabel: "v2" },
    ]
    const players = game().players
    const { view, repository } = freshBoard("owner", undefined, {
      players,
      account: {
        ownerId: "owner",
        mePlayerId: players[0].id,
        deckVersionId: "v-Atraxa",
        deckKey: "k-Atraxa",
        deckName: "Atraxa",
      },
    })
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    expect(view.getByTestId("seat-panel-deck-1-v-Atraxa")).toHaveProp("accessibilityState", {
      selected: true,
      disabled: false,
    })
    expect(view.getByTestId("seat-panel-deck-1-v-Atraxa-2")).toHaveProp("accessibilityState", {
      selected: false,
      disabled: false,
    })
    expect(view.getByText("Atraxa · v2")).toBeTruthy()
    fireEvent.press(view.getByTestId("seat-panel-deck-1-v-Atraxa-2"))
    await waitFor(() =>
      expect(repository.loadActiveGame()?.account?.deckVersionId).toBe("v-Atraxa-2"),
    )
  })

  it("never lists one account's decks for another after a sign-in change", () => {
    mockAccountDecks.current = [deck("Atraxa", 1)]
    const { view, switchOwner } = freshBoard("owner")
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    expect(view.getByTestId("seat-panel-deck-1-v-Atraxa")).toBeTruthy()
    switchOwner("still-loading")
    expect(view.queryByTestId("seat-panel-deck-1-v-Atraxa")).toBeNull()
  })

  it("lists recent decks in the panel, and picking one makes the seat yours on the board", async () => {
    mockAccountDecks.current = [
      deck("Atraxa", 1),
      deck("Bolas", 3),
      deck("Chulane", 2),
      deck("Pikachu", 9, "pokemon"),
    ]
    const { view, repository, initialGame, onSetup } = freshBoard("owner")
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    const shown = view
      .getAllByTestId(/^seat-panel-(no-deck-1|deck-1-.+)$/)
      .map((row) => row.props.testID)
    expect(shown).toEqual([
      "seat-panel-no-deck-1",
      "seat-panel-deck-1-v-Bolas",
      "seat-panel-deck-1-v-Chulane",
    ])
    expect(view.getByTestId("seat-panel-view-all-decks-1")).toBeTruthy()
    expect(view.queryByTestId("seat-panel-add-deck-1")).toBeNull()

    fireEvent.press(view.getByTestId("seat-panel-deck-1-v-Chulane"))
    fireEvent.press(view.getByTestId("seat-panel-no-deck-1"))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(repository.loadActiveGame()?.account).toBeUndefined()

    fireEvent.press(view.getByTestId("seat-panel-deck-1-v-Bolas"))
    await waitFor(() =>
      expect(repository.loadActiveGame()?.account).toMatchObject({
        ownerId: "owner",
        mePlayerId: initialGame.players[0].id,
        deckVersionId: "v-Bolas",
        deckKey: "k-Bolas",
        deckName: "Bolas",
      }),
    )
    expect(view.getByTestId("seat-panel-deck-1-v-Bolas")).toHaveProp("accessibilityState", {
      selected: true,
      disabled: false,
    })
    expect(onSetup).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("seat-panel-close-1"))
    fireEvent.press(view.getByTestId("mulligan-keep"))
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1-v-Bolas"))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(repository.loadActiveGame()?.account).toMatchObject({ mulligans: 0 })

    fireEvent.press(view.getByTestId("seat-panel-no-deck-1"))
    await waitFor(() =>
      expect(repository.loadActiveGame()?.account).toEqual({
        ownerId: "owner",
        mePlayerId: initialGame.players[0].id,
      }),
    )
  })

  it("asks about mulligans again when the seat switches decks", async () => {
    mockAccountDecks.current = [deck("Atraxa", 1), deck("Bolas", 2)]
    const { view, repository } = freshBoard("owner")
    const pick = async (name: string) => {
      fireEvent.press(view.getByTestId("seat-name-seat-1"))
      fireEvent.press(view.getByTestId("seat-panel-deck-1"))
      fireEvent.press(view.getByTestId(`seat-panel-deck-1-v-${name}`))
      await waitFor(() =>
        expect(repository.loadActiveGame()?.account?.deckVersionId).toBe(`v-${name}`),
      )
      fireEvent.press(view.getByTestId("seat-panel-close-1"))
    }
    await pick("Atraxa")
    fireEvent.press(view.getByTestId("mulligan-skip"))
    expect(view.queryByTestId("mulligan-keep")).toBeNull()
    await pick("Bolas")
    fireEvent.press(view.getByTestId("mulligan-keep"))
    await pick("Atraxa")
    expect(view.getByTestId("mulligan-keep")).toBeTruthy()

    fireEvent.press(view.getByTestId("mulligan-skip"))
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    fireEvent.press(view.getByTestId("seat-panel-no-deck-1"))
    await waitFor(() => expect(repository.loadActiveGame()?.account?.deckVersionId).toBeUndefined())
    fireEvent.press(view.getByTestId("seat-panel-close-1"))
    await pick("Atraxa")
    expect(view.getByTestId("mulligan-keep")).toBeTruthy()
  })

  it("offers Add deck only when no deck fits the game type", () => {
    mockAccountDecks.current = [deck("Pikachu", 9, "pokemon")]
    const { view, onAddDeck } = freshBoard("owner")
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    fireEvent.press(view.getByTestId("seat-panel-deck-1"))
    expect(view.queryByTestId("seat-panel-no-deck-1")).toBeNull()
    fireEvent.press(view.getByTestId("seat-panel-add-deck-1"))
    expect(onAddDeck).toHaveBeenCalledTimes(1)
  })
})
