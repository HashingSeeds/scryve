import { createRef, type ReactNode } from "react"
import { Platform, View } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { List, type ListRef } from "@/components/List"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import type { DeckCard } from "@/features/decks/deckCards"
import { ImportBuild } from "@/features/decks/ImportBuild"
import type { SaveDestinationState } from "@/features/decks/SaveDestination"
import { GameLogDialog } from "@/features/game/GameLogDialog"
import type {
  ActorId,
  DeviceId,
  GameEvent,
  GameId,
  GamePlayer,
  OperationId,
  PlayerId,
  TurnLogEntry,
} from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

const capturedLegendListProps: Record<string, unknown>[] = []

jest.mock("@legendapp/list/react-native", () => {
  const { LegendList: FlatListStub } = jest.requireActual<
    typeof import("./support/legendListAsFlatList")
  >("./support/legendListAsFlatList")
  return {
    LegendList: (props: Parameters<typeof FlatListStub>[0]) => {
      capturedLegendListProps.push(props as unknown as Record<string, unknown>)
      return FlatListStub(props)
    },
  }
})

jest.mock("@/components/CardImage", () => ({
  CardImage: () => null,
}))

jest.mock("convex/react", () => ({
  useConvex: () => ({
    query: jest.fn(async () => []),
    action: jest.fn(async () => undefined),
  }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
  useMutation: () => jest.fn(),
  useQuery: () => undefined,
}))

function themed(node: ReactNode) {
  return <ThemeProvider initialContext="light">{node}</ThemeProvider>
}

describe("List", () => {
  const originalOS = Platform.OS

  beforeEach(() => {
    capturedLegendListProps.length = 0
    Platform.OS = originalOS
  })

  afterAll(() => {
    Platform.OS = originalOS
  })

  it("enables item recycling, defaults keyboardShouldPersistTaps, and forwards ref on native", () => {
    Platform.OS = "ios"
    const listRef = createRef<ListRef>()

    render(
      <List
        ref={listRef}
        testID="sample-list"
        data={["a", "b"]}
        keyExtractor={(item) => item}
        estimatedItemSize={48}
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        renderItem={({ item }) => <View testID={`row-${item}`} />}
      />,
    )

    expect(capturedLegendListProps).toHaveLength(1)
    const forwarded = capturedLegendListProps[0]
    expect(forwarded.recycleItems).toBe(true)
    expect(forwarded.keyboardShouldPersistTaps).toBe("handled")
    expect(forwarded.keyboardDismissMode).toBe("on-drag")
    expect(forwarded.automaticallyAdjustKeyboardInsets).toBe(true)
    expect(forwarded.testID).toBe("sample-list")
    expect(listRef.current).toBeTruthy()
    expect(typeof listRef.current?.scrollToOffset).toBe("function")
  })

  it("strips native-only props on web while keeping recycleItems and cross-platform props", () => {
    Platform.OS = "web"
    const getItemType = (item: string) => item[0] ?? "row"

    render(
      <List
        testID="web-list"
        data={["alpha", "beta"]}
        extraData="rev-1"
        keyExtractor={(item) => item}
        getItemType={getItemType}
        estimatedItemSize={56}
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="always"
        onContentSizeChange={() => undefined}
        renderItem={({ item }) => <View testID={`row-${item}`} />}
      />,
    )

    expect(capturedLegendListProps).toHaveLength(1)
    const forwarded = capturedLegendListProps[0]
    expect(forwarded.recycleItems).toBe(true)
    expect(forwarded.estimatedItemSize).toBe(56)
    expect(forwarded.extraData).toBe("rev-1")
    expect(forwarded.getItemType).toBe(getItemType)
    expect(forwarded).not.toHaveProperty("automaticallyAdjustContentInsets")
    expect(forwarded).not.toHaveProperty("automaticallyAdjustKeyboardInsets")
    expect(forwarded).not.toHaveProperty("contentInsetAdjustmentBehavior")
    expect(forwarded).not.toHaveProperty("keyboardDismissMode")
    expect(forwarded).not.toHaveProperty("keyboardShouldPersistTaps")
    expect(forwarded).not.toHaveProperty("onContentSizeChange")
    expect(forwarded).not.toHaveProperty("testID")
  })
})

describe("migrated lists", () => {
  beforeEach(() => {
    capturedLegendListProps.length = 0
  })

  it("renders mixed turn and life rows in GameLogDialog and forwards rollbackFloor as extraData", () => {
    const p1 = "p1" as PlayerId
    const p2 = "p2" as PlayerId
    const players: Pick<GamePlayer, "id" | "name" | "life" | "color" | "shape">[] = [
      { id: p1, name: "Alice", life: 37, color: "#cc4444", shape: "circle" },
      { id: p2, name: "Bob", life: 40, color: "#3366cc", shape: "square" },
    ]
    const events: GameEvent[] = [
      {
        type: "life.changed",
        operationId: "e1" as OperationId,
        gameId: "g1" as GameId,
        actorId: "a1" as ActorId,
        deviceId: "d1" as DeviceId,
        clientCreatedAt: 1_000,
        playerId: p1,
        delta: -3,
      },
    ]
    const turns: TurnLogEntry[] = [
      { operationId: "t1", playerId: p1, number: 1, at: 500 },
      { operationId: "t2", playerId: p2, number: 2, at: 1_500 },
    ]
    const positions: Record<string, number> = { t1: 1, e1: 2, t2: 3 }
    const onGoBack = jest.fn()

    const { getByTestId, getByText, rerender } = render(
      themed(
        <GameLogDialog
          players={players}
          events={events}
          turns={turns}
          canUndo
          positionOf={(id) => positions[id]}
          rollbackFloor={0}
          onUndo={jest.fn()}
          onGoBack={onGoBack}
          onClose={jest.fn()}
        />,
      ),
    )

    expect(getByText("Alice")).toBeTruthy()
    expect(getByTestId("game-log-turn-1")).toBeTruthy()
    expect(getByTestId("game-log-turn-2")).toBeTruthy()
    expect(capturedLegendListProps[0]?.extraData).toBe(0)
    expect(typeof capturedLegendListProps[0]?.getItemType).toBe("function")

    rerender(
      themed(
        <GameLogDialog
          players={players}
          events={events}
          turns={turns}
          canUndo
          positionOf={(id) => positions[id]}
          rollbackFloor={2}
          onUndo={jest.fn()}
          onGoBack={onGoBack}
          onClose={jest.fn()}
        />,
      ),
    )

    expect(capturedLegendListProps.at(-1)?.extraData).toBe(2)
  })

  it("uses web-safe horizontal margins and padding in sheetStyles", () => {
    const scrollStyle = $sheetScroll({
      spacing: { lg: 24 },
    } as Parameters<typeof $sheetScroll>[0])
    expect(scrollStyle).toMatchObject({ marginLeft: -24, marginRight: -24 })
    expect("marginHorizontal" in scrollStyle).toBe(false)

    const contentStyle = $sheetScrollContent({
      spacing: { lg: 24 },
    } as Parameters<typeof $sheetScrollContent>[0])
    expect(contentStyle).toMatchObject({ paddingLeft: 24, paddingRight: 24 })
    expect("paddingHorizontal" in contentStyle).toBe(false)
  })

  it("renders flattened section headers and indexed card testIDs in ImportBuild", () => {
    const cards: DeckCard[] = [
      { name: "Sol Ring", board: "main", quantity: 1, scryfallId: "sol-ring" },
      { name: "Arcane Signet", board: "main", quantity: 1, scryfallId: "arcane-signet" },
      { name: "Negate", board: "sideboard", quantity: 2, scryfallId: "negate" },
    ]
    const onFocus = jest.fn()
    const destination: SaveDestinationState = {
      access: undefined,
      value: "device",
      accountOpen: false,
      online: false,
      room: undefined,
      choose: jest.fn(),
    }

    const { getByTestId, getByText } = render(
      themed(
        <ImportBuild
          name="Test Deck"
          onNameChange={jest.fn()}
          game="mtg"
          format="commander"
          cards={cards}
          editable
          problems={[]}
          onApplyGuess={async () => undefined}
          onRemoveProblem={jest.fn()}
          onReplaceProblem={() => undefined}
          onRemoveAllProblems={jest.fn()}
          commanderWarnings={[]}
          destination={destination}
          saveTx="common:save"
          saveDisabled={false}
          saving={false}
          onSave={jest.fn()}
          onBack={jest.fn()}
          onFocus={onFocus}
          onAdd={() => undefined}
          onRemove={jest.fn()}
        />,
      ),
    )

    expect(getByText("Sol Ring")).toBeTruthy()
    expect(getByText("Arcane Signet")).toBeTruthy()
    expect(getByText("Negate")).toBeTruthy()
    expect(getByTestId("import-card-main-0")).toBeTruthy()
    expect(getByTestId("import-card-main-1")).toBeTruthy()
    expect(getByTestId("import-card-sideboard-0")).toBeTruthy()

    fireEvent.press(getByTestId("import-card-sideboard-0"))
    expect(onFocus).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Negate", board: "sideboard" }),
      expect.any(String),
    )

    const listProps = capturedLegendListProps.find((entry) => entry.testID === "import-build")
    expect(listProps?.recycleItems).toBe(true)
    expect(typeof listProps?.getItemType).toBe("function")
  })
})
