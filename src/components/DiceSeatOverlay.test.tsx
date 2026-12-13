import { Dimensions, StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import * as reducedMotion from "@/utils/useReducedMotion"

import { DiceSeatOverlay } from "./DiceSeatOverlay"

describe("DiceSeatOverlay", () => {
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it("lands the die on the decided result at once when motion is turned off mid-tumble", () => {
    jest.useFakeTimers()
    const motion = jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(false)
    const dice = {
      view: { kind: "rolloff", die: "d20", value: 9, attempt: 1, status: "won" } as const,
      onPress: jest.fn(),
    }
    const seat = () => (
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={1}
          playerName="Ada"
          color="#41476E"
          foreground="#FFFFFF"
          contentRotation={0}
          dice={dice}
        />
      </ThemeProvider>
    )
    const view = render(seat())
    act(() => jest.advanceTimersByTime(100))
    expect(view.getByTestId("dice-seat-1")).not.toHaveTextContent("Goes first")
    expect(view.getByTestId("dice-seat-1")).not.toHaveTextContent("d209")

    motion.mockReturnValue(true)
    view.rerender(seat())
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent("d209Goes first")
    act(() => jest.runAllTimers())
    expect(view.getByTestId("dice-seat-1")).toHaveTextContent("d209Goes first")
  })

  it("exposes Go first and Go second as separate buttons with no accessible ancestor", () => {
    const onChoose = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={2}
          playerName="Grace"
          color="#39755C"
          foreground="#FFFFFF"
          contentRotation={180}
          dice={{ view: { kind: "choice", reason: "flip" }, onPress: jest.fn(), onChoose }}
        />
      </ThemeProvider>,
    )

    for (const order of ["first", "second"] as const) {
      const button = view.getByTestId(`dice-go-${order}`)
      expect(button.props.accessibilityRole).toBe("button")
      expect(button.props.accessibilityLabel).toBe(`Grace goes ${order}`)
      // why: iOS VoiceOver folds everything under an accessible element into one stop, so the choices need a clear path to the root.
      for (let node = button.parent; node; node = node.parent)
        if (node.props?.testID !== button.props.testID)
          expect(node.props?.accessible).not.toBe(true)
      fireEvent.press(button)
      expect(onChoose).toHaveBeenLastCalledWith(order)
    }
  })

  it.each([
    {
      name: "rollOffer",
      view: { kind: "rollOffer", tool: "d20" } as const,
      expectedText: "Roll for first",
      expectedLabel: "Roll for who goes first",
    },
    {
      name: "pickOffer",
      view: { kind: "pickOffer" } as const,
      expectedText: "AdaGoing first?",
      expectedLabel: "Mark Ada as going first",
    },
  ])(
    "exposes $name and Skip as separate buttons with no accessible ancestor",
    ({ view, expectedText, expectedLabel }) => {
      const onPress = jest.fn()
      const onSkip = jest.fn()
      const screen = render(
        <ThemeProvider initialContext="dark">
          <DiceSeatOverlay
            seatNumber={1}
            playerName="Ada"
            color="#41476E"
            foreground="#FFFFFF"
            contentRotation={90}
            dice={{ view, onPress, onSkip }}
          />
        </ThemeProvider>,
      )

      const primary = screen.getByTestId("dice-seat-1")
      expect(primary.props.accessibilityRole).toBe("button")
      expect(primary.props.accessibilityLabel).toBe(expectedLabel)
      expect(primary).toHaveTextContent(expectedText)

      const skip = screen.getByTestId("first-player-skip-1")
      expect(skip.props.accessibilityRole).toBe("button")
      expect(skip.props.accessibilityLabel).toBe("Skip deciding who goes first")
      for (const button of [primary, skip]) {
        for (let node = button.parent; node; node = node.parent)
          if (node.props?.testID !== button.props.testID)
            expect(node.props?.accessible).not.toBe(true)
      }

      fireEvent.press(skip)
      expect(onSkip).toHaveBeenCalledTimes(1)
      expect(onPress).not.toHaveBeenCalled()

      fireEvent.press(primary)
      expect(onPress).toHaveBeenCalledTimes(1)
    },
  )

  it("exposes Skip on choice without an accessible ancestor", () => {
    const onSkip = jest.fn()
    const screen = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={2}
          playerName="Grace"
          color="#39755C"
          foreground="#FFFFFF"
          contentRotation={180}
          dice={{
            view: { kind: "choice", reason: "loss" },
            onPress: jest.fn(),
            onChoose: jest.fn(),
            onSkip,
          }}
        />
      </ThemeProvider>,
    )

    const skip = screen.getByTestId("first-player-skip-2")
    expect(skip.props.accessibilityRole).toBe("button")
    for (let node = skip.parent; node; node = node.parent)
      if (node.props?.testID !== skip.props.testID) expect(node.props?.accessible).not.toBe(true)

    fireEvent.press(skip)
    expect(onSkip).toHaveBeenCalledTimes(1)
  })

  it("removes the full-seat offer backdrop from the web Tab order and keeps Skip text at full opacity", () => {
    const screen = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={1}
          playerName="Ada"
          color="#B85636"
          foreground="#FFFFFF"
          contentRotation={0}
          dice={{
            view: { kind: "rollOffer", tool: "d20" },
            onPress: jest.fn(),
            onSkip: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    expect(screen.queryByTestId("dice-seat-backdrop-1")).toBeNull()
    const backdrop = screen.getByTestId("dice-seat-backdrop-1", { includeHiddenElements: true })
    expect(backdrop.props.accessible).toBe(false)
    expect(backdrop.props.tabIndex).toBe(-1)
    expect(backdrop.props["aria-hidden"]).toBe(true)
    expect(backdrop.props.focusable).toBe(false)

    const skipText = screen.getByText("Skip")
    const flattened = Array.isArray(skipText.props.style)
      ? Object.assign({}, ...skipText.props.style.filter(Boolean))
      : (skipText.props.style ?? {})
    expect(flattened.color).toBe("#FFFFFF")
    expect(flattened.opacity).toBeUndefined()
  })

  it.each([
    { name: "short end seat", rotation: 0 as const, layout: { width: 375, height: 92 } },
    { name: "narrow rotated seat", rotation: 90 as const, layout: { width: 92, height: 375 } },
  ])(
    "drops the decorative floating die on a $name so Skip stays unclipped",
    ({ rotation, layout }) => {
      const onSkip = jest.fn()
      const screen = render(
        <ThemeProvider initialContext="dark">
          <DiceSeatOverlay
            seatNumber={1}
            playerName="Ada"
            color="#41476E"
            foreground="#FFFFFF"
            contentRotation={rotation}
            compact
            dice={{
              view: { kind: "rollOffer", tool: "d20" },
              onPress: jest.fn(),
              onSkip,
            }}
          />
        </ThemeProvider>,
      )

      expect(screen.getByTestId("dice-offer-floating-die")).toBeTruthy()
      fireEvent(screen.getByTestId("dice-seat-overlay-1"), "layout", {
        nativeEvent: { layout },
      })

      expect(screen.queryByTestId("dice-offer-floating-die")).toBeNull()
      expect(screen.getByTestId("dice-seat-1")).toHaveTextContent("Roll for first")
      fireEvent.press(screen.getByTestId("first-player-skip-1"))
      expect(onSkip).toHaveBeenCalledTimes(1)
    },
  )

  it("stacks choice buttons vertically on narrow rotated seats and preserves solid seat contrast", () => {
    const onChoose = jest.fn()
    const screen = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={3}
          playerName="Ada"
          color="#B85636"
          foreground="#FFFFFF"
          contentRotation={90}
          compact
          dice={{
            view: { kind: "choice", reason: "flip" },
            onPress: jest.fn(),
            onChoose,
            onSkip: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    fireEvent(screen.getByTestId("dice-seat-overlay-3"), "layout", {
      nativeEvent: { layout: { width: 187, height: 141 } },
    })

    const options = screen.getByTestId("dice-choice-options")
    expect(options.props.style).toMatchObject({ flexDirection: "column" })
    expect(screen.getByText("Go second").props.numberOfLines).toBeUndefined()

    const second = screen.getByTestId("dice-go-second")
    const rawSecondStyle =
      typeof second.props.style === "function"
        ? second.props.style({ pressed: false })
        : second.props.style
    const secondStyle = StyleSheet.flatten(rawSecondStyle)
    expect(secondStyle.backgroundColor).toBe("#B85636")
    expect(secondStyle.borderColor).toBe("#FFFFFF")

    const watermark = screen.getByTestId("dice-seat-watermark", { includeHiddenElements: true })
    expect(watermark.props.children.props.color).toBe("#000000")
  })

  it("keeps losing rolloff digits at full opacity over the darkened wash", () => {
    jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(true)
    const screen = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={1}
          playerName="Ada"
          color="#B85636"
          foreground="#FFFFFF"
          contentRotation={0}
          dice={{
            view: { kind: "rolloff", die: "d20", value: 4, attempt: 1, status: "lost" },
            onPress: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    const digit = screen.getByText("4")
    for (let node = digit; node; node = node.parent!) {
      const style = StyleSheet.flatten(node.props?.style)
      if (style && typeof style.opacity === "number") expect(style.opacity).toBe(1)
    }
  })

  it("wraps choice rows on mid-width seats and drops the headline at 120% font scale to keep Skip visible", () => {
    const mid = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={2}
          playerName="Grace"
          color="#41476E"
          foreground="#FFFFFF"
          contentRotation={90}
          compact
          dice={{
            view: { kind: "choice", reason: "flip" },
            onPress: jest.fn(),
            onChoose: jest.fn(),
            onSkip: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    fireEvent(mid.getByTestId("dice-seat-overlay-2"), "layout", {
      nativeEvent: { layout: { width: 187, height: 268 } },
    })
    expect(mid.getByTestId("dice-choice-options").props.style).toMatchObject({
      flexDirection: "row",
      flexWrap: "wrap",
    })
    expect(mid.getByText("Go second").props.numberOfLines).toBeUndefined()

    jest.spyOn(Dimensions, "get").mockReturnValue({
      width: 375,
      height: 812,
      scale: 3,
      fontScale: 1.2,
    })
    const scaled = render(
      <ThemeProvider initialContext="dark">
        <DiceSeatOverlay
          seatNumber={4}
          playerName="Ada"
          color="#41476E"
          foreground="#FFFFFF"
          contentRotation={90}
          compact
          dice={{
            view: { kind: "choice", reason: "flip" },
            onPress: jest.fn(),
            onChoose: jest.fn(),
            onSkip: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    expect(scaled.getByText("Goes first?")).toBeTruthy()
    fireEvent(scaled.getByTestId("dice-seat-overlay-4"), "layout", {
      nativeEvent: { layout: { width: 186, height: 141 } },
    })
    expect(scaled.queryByText("Goes first?")).toBeNull()
    expect(scaled.getByTestId("dice-choice-options").props.style).toMatchObject({
      flexDirection: "column",
    })
    expect(scaled.getByTestId("first-player-skip-4")).toBeTruthy()

    fireEvent(scaled.getByTestId("dice-seat-overlay-4"), "layout", {
      nativeEvent: { layout: { width: 144, height: 68 } },
    })
    expect(scaled.getByText("First").props.numberOfLines).toBeUndefined()
    expect(scaled.getByText("Second").props.numberOfLines).toBeUndefined()
    expect(scaled.getByTestId("dice-go-first").props.accessibilityLabel).toBe("Ada goes first")
    expect(scaled.getByTestId("first-player-skip-4")).toBeTruthy()
  })
})
