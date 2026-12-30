import { Profiler } from "react"
import { StyleSheet } from "react-native"
import type { ImageStyle } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { setSharedOnline } from "@/features/connected/sharedOnline"
import { ThemeProvider } from "@/theme/context"

import { CardImage, resolveCardImageWidth } from "./CardImage"

const mockAction = jest.fn()

jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction }),
}))

jest.mock("expo-image", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react")
  const { View } = jest.requireActual<typeof import("react-native")>("react-native")
  return {
    Image: function MockExpoImage(props: Record<string, unknown>) {
      return createElement(View, props)
    },
  }
})

describe("resolveCardImageWidth", () => {
  it("resolves exact widths from numeric width or height + aspectRatio", () => {
    expect(resolveCardImageWidth({ width: 40, height: 56 })).toEqual({ exactWidth: 40 })
    expect(resolveCardImageWidth({ height: 68, aspectRatio: 488 / 680 })).toEqual({
      exactWidth: 48.8,
    })
  })

  it("derives initial widths from estimatedWidth, percentage widths, and maxWidth", () => {
    expect(resolveCardImageWidth({ width: "100%", aspectRatio: 488 / 680 }, 172, 390)).toEqual({
      initialWidth: 172,
    })
    expect(
      resolveCardImageWidth(
        { width: "70%", maxWidth: 300, aspectRatio: 488 / 680 },
        undefined,
        390,
      ),
    ).toEqual({
      initialWidth: 273,
    })
    expect(
      resolveCardImageWidth(
        { width: "100%", maxWidth: 420, aspectRatio: 488 / 680 },
        undefined,
        1024,
      ),
    ).toEqual({
      initialWidth: 420,
    })
  })
})

describe("CardImage", () => {
  beforeEach(() => {
    mockAction.mockReset()
  })

  it("paints rounded corners on frame 1 and avoids redundant onLayout re-renders", () => {
    let gridRenders = 0
    let rulesRenders = 0

    const view = render(
      <ThemeProvider initialContext="dark">
        <Profiler id="grid-tile" onRender={() => (gridRenders += 1)}>
          <CardImage
            game="mtg"
            cardId="corner-grid-card"
            source="https://cards.example/grid.jpg"
            accessibilityLabel="Grid Card"
            testID="grid-card"
            estimatedWidth={172}
            style={$gridStyle}
          />
        </Profiler>
        <Profiler id="rules-thumb" onRender={() => (rulesRenders += 1)}>
          <CardImage
            game="mtg"
            cardId="corner-rules-card"
            source="https://cards.example/rules.jpg"
            accessibilityLabel="Rules Card"
            testID="rules-card"
            style={$rulesStyle}
          />
        </Profiler>
      </ThemeProvider>,
    )

    const rulesImage = view.getByTestId("rules-card-frame")
    const rulesStyle = StyleSheet.flatten(rulesImage.props.style)
    expect(rulesStyle.borderRadius).toBeCloseTo(4.88, 2)
    expect(rulesStyle.overflow).toBe("hidden")
    expect(rulesImage.props.onLayout).toBeUndefined()
    expect(rulesRenders).toBe(1)

    const gridImage = view.getByTestId("grid-card-frame")
    const initialGridStyle = StyleSheet.flatten(gridImage.props.style)
    expect(initialGridStyle.borderRadius).toBeCloseTo(17.2, 2)
    expect(initialGridStyle.overflow).toBe("hidden")
    expect(gridRenders).toBe(1)

    fireEvent(gridImage, "layout", { nativeEvent: { layout: { width: 174, height: 242 } } })
    expect(gridRenders).toBe(1)

    fireEvent(gridImage, "layout", { nativeEvent: { layout: { width: 240, height: 334 } } })
    expect(gridRenders).toBe(2)
    const resizedStyle = StyleSheet.flatten(view.getByTestId("grid-card-frame").props.style)
    expect(resizedStyle.borderRadius).toBeCloseTo(24, 2)
  })
})

describe("CardImage without a connection", () => {
  const source = "https://cards.example/large.jpg"
  const small = "https://cards.example/small.jpg"
  const show = (props: Partial<React.ComponentProps<typeof CardImage>> = {}) =>
    render(
      <ThemeProvider initialContext="dark">
        <CardImage
          game="mtg"
          source={source}
          accessibilityLabel="Elf"
          testID="card"
          style={$rulesStyle}
          {...props}
        />
      </ThemeProvider>,
    )
  const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))

  beforeEach(() => {
    jest.useFakeTimers()
    mockAction.mockReset()
    setSharedOnline(true)
  })
  afterEach(() => {
    act(() => setSharedOnline(true))
    jest.useRealTimers()
  })

  it("loads the card's own image when the connection returns, without asking for others", async () => {
    setSharedOnline(false)
    const view = show({ cardId: "offline-card" })
    fireEvent(view.getByTestId("card"), "error")
    await wait(20_000)
    expect(view.queryByTestId("card")).toBeNull()
    expect(view.getByLabelText("Elf: Image unavailable offline")).toBeTruthy()

    act(() => setSharedOnline(true))
    expect(view.getByLabelText("Elf: Loading image")).toBeTruthy()
    await wait(2_000)
    expect(view.getByTestId("card").props.source).toBe(source)
    expect(mockAction).not.toHaveBeenCalled()
  })

  it("keeps the small image when the large one fails", async () => {
    setSharedOnline(false)
    const view = show({ placeholder: small })
    fireEvent(view.getByTestId("card"), "error")
    fireEvent(view.getByTestId("card"), "load")
    expect(view.getByTestId("card").props).toMatchObject({
      source: small,
      accessibilityLabel: "Elf",
    })
    expect(view.queryByText("Image unavailable offline")).toBeNull()

    act(() => setSharedOnline(true))
    await wait(2_000)
    expect(view.getByTestId("card").props).toMatchObject({ source, placeholder: small })
  })

  it("shows the message when the small image isn't saved either", async () => {
    setSharedOnline(false)
    const view = show({ placeholder: small })
    fireEvent(view.getByTestId("card"), "error")
    fireEvent(view.getByTestId("card"), "error")
    expect(view.queryByTestId("card")).toBeNull()
    expect(view.getByText("Image unavailable offline")).toBeTruthy()

    act(() => setSharedOnline(true))
    await wait(2_000)
    expect(view.getByTestId("card").props.source).toBe(source)
  })

  it("asks for another image only after its own fails twice online", async () => {
    mockAction.mockResolvedValue([])
    const view = show({ cardId: "gone-card", placeholder: small })
    fireEvent(view.getByTestId("card"), "error")
    fireEvent(view.getByTestId("card"), "load")
    await wait(2_000)
    expect(mockAction).not.toHaveBeenCalled()
    fireEvent(view.getByTestId("card"), "error")
    await wait(0)
    expect(mockAction).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("card").props.source).toBe(small)
  })

  it("keeps retrying a card with no other image until its host is back", async () => {
    const view = show({ source: "https://cards.example/outage.jpg" })
    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    fireEvent(view.getByTestId("card"), "error")
    expect(view.queryByTestId("card")).toBeNull()
    await wait(4_000)
    fireEvent(view.getByTestId("card"), "error")
    await wait(4_000)
    expect(view.queryByTestId("card")).toBeNull()
    await wait(4_000)
    fireEvent(view.getByTestId("card"), "load")
    expect(view.getByLabelText("Elf")).toBeTruthy()
    await wait(60_000)
    expect(view.getByTestId("card").props.source).toBe("https://cards.example/outage.jpg")

    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    fireEvent(view.getByTestId("card"), "error")
    expect(view.queryByTestId("card")).toBeNull()
    await wait(4_000)
    expect(view.getByTestId("card")).toBeTruthy()
  })

  it("retries a looked-up image through a ten-minute outage, then keeps it", async () => {
    const lookedUp = "https://cards.example/looked-up.jpg"
    mockAction.mockResolvedValue([lookedUp])
    const view = show({ source: undefined, cardId: "lookup-outage" })
    await wait(60_000)
    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    fireEvent(view.getByTestId("card"), "error")
    mockAction.mockRejectedValue(new Error("lookup down"))
    await wait(4_000)
    for (let minute = 0; minute < 10; minute += 1) {
      fireEvent(view.getByTestId("card"), "error")
      expect(view.queryByTestId("card")).toBeNull()
      await wait(60_000)
    }
    fireEvent(view.getByTestId("card"), "load")
    await wait(60_000)
    expect(view.getByTestId("card").props.source).toBe(lookedUp)
    expect(mockAction).toHaveBeenCalledTimes(1)
  })

  it("falls back from our copy to Scryfall, then tries both again", async () => {
    const scryfall = "https://cards.scryfall.io/normal/front/a/b/ab.jpg?1"
    const copy = "https://mtg-images.scryve.sow.care/grid/front/a/b/ab-1.webp"
    const view = show({ source: scryfall })
    expect(view.getByTestId("card").props.source).toBe(copy)
    fireEvent(view.getByTestId("card"), "error")
    expect(view.getByTestId("card").props.source).toBe(scryfall)
    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    expect(view.getByTestId("card").props.source).toBe(copy)
    fireEvent(view.getByTestId("card"), "load")
    expect(view.getByLabelText("Elf")).toBeTruthy()
  })

  it("loads a saved URL in a size Scryfall removed", () => {
    const view = show({ source: "https://cards.scryfall.io/small/front/a/b/ab.jpg" })
    expect(view.getByTestId("card").props.source).toBe(
      "https://cards.scryfall.io/thumb/front/a/b/ab.webp",
    )
  })

  it("doesn't count a failure from before the connection returned", async () => {
    setSharedOnline(false)
    const view = show({ cardId: "flaky-card" })
    fireEvent(view.getByTestId("card"), "error")
    act(() => setSharedOnline(true))
    await wait(2_000)
    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    expect(view.getByTestId("card").props.source).toBe(source)
    expect(mockAction).not.toHaveBeenCalled()
  })

  it("ignores a lookup that finishes while offline", async () => {
    let answer = (_urls: string[]) => {}
    mockAction.mockReturnValue(new Promise<string[]>((resolve) => (answer = resolve)))
    const view = show({ cardId: "dropped-card" })
    fireEvent(view.getByTestId("card"), "error")
    await wait(2_000)
    fireEvent(view.getByTestId("card"), "error")
    act(() => setSharedOnline(false))
    await act(async () => answer(["https://cards.example/other-printing.jpg"]))
    act(() => setSharedOnline(true))
    expect(view.getByTestId("card").props.source).toBe(source)
  })

  it("doesn't start a waiting lookup while offline", async () => {
    await wait(60_000)
    const answers: ((urls: string[]) => void)[] = []
    mockAction.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    for (const cardId of ["queue-1", "queue-2", "queue-3"]) show({ source: undefined, cardId })
    expect(mockAction).toHaveBeenCalledTimes(2)
    act(() => setSharedOnline(false))
    await act(async () => answers.forEach((answer) => answer([])))
    expect(mockAction).toHaveBeenCalledTimes(2)
  })

  it("shows the loading shape only when an image is slow", async () => {
    const view = show()
    await wait(200)
    fireEvent(view.getByTestId("card"), "load")
    await wait(1_000)
    expect(view.getByLabelText("Elf")).toBeTruthy()
    expect(view.queryByTestId("image-fill")).toBeNull()

    const slow = show({ source: "https://cards.example/slow.jpg", testID: "slow" })
    await wait(299)
    expect(slow.queryByTestId("image-fill")).toBeNull()
    await wait(1)
    expect(slow.getByTestId("image-fill")).toBeTruthy()
    expect(slow.getByLabelText("Elf: Loading image")).toBeTruthy()
    fireEvent(slow.getByTestId("slow"), "load")
    expect(slow.queryByLabelText("Elf: Loading image")).toBeNull()

    mockAction.mockReturnValue(new Promise(() => {}))
    const looking = show({ source: undefined, cardId: "no-source" })
    await wait(299)
    expect(looking.queryByTestId("image-fill")).toBeNull()
    await wait(1)
    expect(looking.getByTestId("image-fill")).toBeTruthy()
    expect(looking.getByLabelText("Elf: Loading image")).toBeTruthy()
  })
})

const $gridStyle: ImageStyle = { width: "100%", aspectRatio: 488 / 680 }
const $rulesStyle: ImageStyle = { height: 68, aspectRatio: 488 / 680 }
