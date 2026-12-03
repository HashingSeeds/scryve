import { Profiler } from "react"
import { StyleSheet } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
import { ConvexError } from "convex/values"

import { ThemeProvider } from "@/theme/context"

import { CardImage } from "./CardImage"

const mockFallbacks = jest.fn<Promise<string[]>, [unknown]>()
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: (_reference: unknown, args: unknown) => mockFallbacks(args) }),
}))

const style = { width: 36, height: 50 }
const previewStyle = { width: 180, height: 250 }
function cards(id: string, source?: string, preview = false) {
  return (
    <ThemeProvider initialContext="dark">
      <CardImage
        game="pokemon"
        cardId={id}
        source={source}
        style={style}
        accessibilityLabel="Dhelmise"
        testID="thumb"
        compact
      />
      {preview ? (
        <CardImage
          game="pokemon"
          cardId={id}
          source={source}
          style={previewStyle}
          accessibilityLabel="Dhelmise"
          testID="preview"
        />
      ) : null}
    </ThemeProvider>
  )
}
beforeEach(() => mockFallbacks.mockReset())

it("settles when more image-less cards are mounted than the cache holds", async () => {
  let commits = 0
  const unmatched = (count: number) => (
    <Profiler id="cards" onRender={() => (commits += 1)}>
      <ThemeProvider initialContext="dark">
        {Array.from({ length: count }, (_, index) => (
          <CardImage key={index} style={style} accessibilityLabel={`Unmatched ${index}`} compact />
        ))}
      </ThemeProvider>
    </Profiler>
  )
  const view = render(unmatched(200))
  await act(async () => {})
  view.rerender(unmatched(250))
  await act(async () => {})
  const settled = commits
  await act(async () => {})
  expect(commits).toBe(settled)
  expect(view.getAllByText("No image found")).toHaveLength(250)
  expect(mockFallbacks).not.toHaveBeenCalled()
})

it("shares a replacement between thumbnail and preview after an image error", async () => {
  mockFallbacks.mockResolvedValue(["broken", "working"])
  const view = render(cards("shared", "broken", true))
  expect(mockFallbacks).not.toHaveBeenCalled()
  fireEvent(view.getByTestId("thumb"), "error", { nativeEvent: { error: "404" } })
  await waitFor(() => expect(view.getByTestId("thumb").props.source).toEqual([{ uri: "working" }]))
  expect(view.getByTestId("preview").props.source).toEqual([{ uri: "working" }])
  expect(mockFallbacks).toHaveBeenCalledTimes(1)
  view.unmount()
  const reopened = render(cards("shared", "broken"))
  expect(reopened.getByTestId("thumb").props.source).toEqual([{ uri: "working" }])
  expect(mockFallbacks).toHaveBeenCalledTimes(1)
})

it("tries the next candidate and preserves image dimensions when all fail", async () => {
  mockFallbacks.mockResolvedValue(["also-broken", "last"])
  const view = render(cards("exhausted", "broken"))
  fireEvent(view.getByTestId("thumb"), "error", { nativeEvent: { error: "404" } })
  await waitFor(() =>
    expect(view.getByTestId("thumb").props.source).toEqual([{ uri: "also-broken" }]),
  )
  fireEvent(view.getByTestId("thumb"), "error", { nativeEvent: { error: "404" } })
  expect(view.getByTestId("thumb").props.source).toEqual([{ uri: "last" }])
  fireEvent(view.getByTestId("thumb"), "error", { nativeEvent: { error: "404" } })
  expect(view.getByText("No image found")).toBeTruthy()
  expect(view.getByTestId("thumb-placeholder")).toHaveStyle(style)
  expect(mockFallbacks).toHaveBeenCalledTimes(1)
})

it("looks up absent images and handles unavailable providers without changing cards", async () => {
  let finish: ((urls: string[]) => void) | undefined
  mockFallbacks.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const view = render(cards("old"))
  view.rerender(cards("new", "new-image"))
  await act(async () => finish?.(["old-image"]))
  expect(view.getByTestId("thumb").props.source).toEqual([{ uri: "new-image" }])
  mockFallbacks.mockRejectedValueOnce(new Error("offline"))
  fireEvent(view.getByTestId("thumb"), "error", { nativeEvent: { error: "404" } })
  await waitFor(() => expect(view.getByText("No image found")).toBeTruthy())
})

it("stops loading while offline without duplicating the still-running action", async () => {
  jest.useFakeTimers()
  try {
    let finish: ((urls: string[]) => void) | undefined
    mockFallbacks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const view = render(cards("offline"))
    expect(view.getByText("Loading…")).toBeTruthy()
    act(() => jest.advanceTimersByTime(15_000))
    expect(view.getByText("No image found")).toBeTruthy()
    view.unmount()
    act(() => jest.advanceTimersByTime(30_001))
    const reopened = render(cards("offline"))
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    await act(async () => finish?.(["recovered"]))
    expect(reopened.getByTestId("thumb").props.source).toEqual([{ uri: "recovered" }])
  } finally {
    jest.useRealTimers()
  }
})

it("limits a deck's missing-image lookups to two concurrent actions", async () => {
  const pending: Array<(result: string[] | Error) => void> = []
  let active = 0
  let peak = 0
  mockFallbacks.mockImplementation(() => {
    active += 1
    peak = Math.max(peak, active)
    return new Promise<string[]>((resolve, reject) => {
      pending.push((result) => {
        active -= 1
        if (result instanceof Error) reject(result)
        else resolve(result)
      })
    })
  })
  const view = render(
    <ThemeProvider initialContext="dark">
      {Array.from({ length: 8 }, (_, index) => (
        <CardImage
          key={index}
          game="pokemon"
          cardId={`burst-${index}`}
          style={style}
          accessibilityLabel={`Card ${index}`}
        />
      ))}
    </ThemeProvider>,
  )
  await act(async () => {})
  const initialPeak = peak
  for (let i = 0; i < 8; i++) {
    await act(async () => pending.shift()?.(i === 0 ? new Error("Provider unavailable") : []))
  }
  expect(mockFallbacks).toHaveBeenCalledTimes(8)
  expect(view.getAllByText("No image found")).toHaveLength(8)
  expect(initialPeak).toBeLessThanOrEqual(2)
  expect(peak).toBeLessThanOrEqual(2)
})

it("pauses other cards without calling the action while Scryfall is rate limited", async () => {
  jest.useFakeTimers()
  try {
    mockFallbacks.mockRejectedValue(
      new ConvexError({
        code: "scryfall_rate_limited",
        message: "Scryfall requests are paused. Try again shortly.",
        retryAfterMs: 30_000,
      }),
    )
    const paused = (id: string, testID: string) => (
      <CardImage game="mtg" cardId={id} style={style} accessibilityLabel={testID} testID={testID} />
    )
    const view = render(
      <ThemeProvider initialContext="dark">{paused("paused-first", "first")}</ThemeProvider>,
    )
    await act(async () => {})
    expect(view.getByText("No image found")).toBeTruthy()
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    view.rerender(
      <ThemeProvider initialContext="dark">
        {paused("paused-first", "first")}
        {paused("paused-second", "second")}
      </ThemeProvider>,
    )
    await act(async () => {})
    expect(view.getAllByText("No image found")).toHaveLength(2)
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    mockFallbacks.mockResolvedValue(["recovered"])
    await act(async () => {
      jest.advanceTimersByTime(30_000)
    })
    expect(mockFallbacks).toHaveBeenCalledTimes(3)
  } finally {
    jest.useRealTimers()
  }
})

it("retries a paused lookup after the Scryfall pause expires", async () => {
  jest.useFakeTimers()
  try {
    act(() => {
      jest.advanceTimersByTime(30_001)
    })
    mockFallbacks
      .mockRejectedValueOnce(
        new ConvexError({
          code: "scryfall_rate_limited",
          message: "Scryfall requests are paused. Try again shortly.",
          retryAfterMs: 30_000,
        }),
      )
      .mockResolvedValueOnce(["recovered"])
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardImage
          game="mtg"
          cardId="pause-retry"
          style={style}
          accessibilityLabel="Retry"
          testID="retry"
        />
      </ThemeProvider>,
    )
    await act(async () => {})
    expect(view.getByText("No image found")).toBeTruthy()
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    await act(async () => {
      jest.advanceTimersByTime(30_000)
    })
    expect(view.getByTestId("retry").props.source).toEqual([{ uri: "recovered" }])
    expect(mockFallbacks).toHaveBeenCalledTimes(2)
  } finally {
    jest.useRealTimers()
  }
})

it("drops rate-limited lookups once their cards leave the screen", async () => {
  jest.useFakeTimers()
  try {
    act(() => {
      jest.advanceTimersByTime(60_001)
    })
    mockFallbacks.mockRejectedValueOnce(
      new ConvexError({ code: "rate_limited", message: "Slow down.", retryAfterMs: 1_000 }),
    )
    const view = render(cards("left-behind"))
    await act(async () => {})
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    view.unmount()
    await act(async () => {
      jest.advanceTimersByTime(5_000)
    })
    expect(mockFallbacks).toHaveBeenCalledTimes(1)
    mockFallbacks.mockResolvedValue(["back"])
    const reopened = render(
      <>
        {cards("left-behind")}
        {cards("next-deck")}
      </>,
    )
    await act(async () => {})
    expect(mockFallbacks).toHaveBeenCalledTimes(3)
    expect(reopened.getAllByTestId("thumb")[0].props.source).toEqual([{ uri: "back" }])
  } finally {
    jest.useRealTimers()
  }
})

it("spaces a deck's lookups by the server's retry hint after a rate limit", async () => {
  jest.useFakeTimers()
  try {
    act(() => {
      jest.advanceTimersByTime(60_001)
    })
    const started: number[] = []
    mockFallbacks.mockImplementation((args) => {
      started.push(Date.now())
      if (started.length === 2)
        return Promise.reject(
          new ConvexError({ code: "rate_limited", message: "Slow down.", retryAfterMs: 1_000 }),
        )
      return Promise.resolve([`image-${(args as { cardId: string }).cardId}`])
    })
    const view = render(
      <ThemeProvider initialContext="dark">
        {Array.from({ length: 4 }, (_, index) => (
          <CardImage
            key={index}
            game="mtg"
            cardId={`deck-${index}`}
            style={style}
            accessibilityLabel={`Card ${index}`}
            testID={`deck-${index}`}
          />
        ))}
      </ThemeProvider>,
    )
    await act(async () => {})
    expect(started).toHaveLength(2)
    await act(async () => {
      jest.advanceTimersByTime(999)
    })
    expect(started).toHaveLength(2)
    for (let step = 0; step < 5; step += 1)
      await act(async () => {
        jest.advanceTimersByTime(1_000)
      })
    expect(started).toHaveLength(5)
    expect(started.slice(2).map((at, index) => at - started[index + 1])).toEqual([
      1_000, 2_000, 2_000,
    ])
    for (let index = 0; index < 4; index += 1)
      expect(view.getByTestId(`deck-${index}`).props.source).toEqual([
        { uri: `image-deck-${index}` },
      ])
  } finally {
    jest.useRealTimers()
  }
})

it("rounds corners in proportion to width so baked-in white corners stay hidden", () => {
  const view = render(cards("corners", "art", true))
  const radius = (testID: string) =>
    StyleSheet.flatten(view.getByTestId(testID).props.style).borderRadius
  expect(radius("thumb")).toBeCloseTo(3.6)
  expect(radius("preview")).toBeCloseTo(18)
})

it("scales placeholder thumbnails with contain so they do not render smaller over full art", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardImage
        game="mtg"
        cardId="sol-ring"
        source="https://cards.scryfall.io/normal/front/sol-ring.jpg"
        placeholder="https://cards.scryfall.io/small/front/sol-ring.jpg"
        style={previewStyle}
        accessibilityLabel="Sol Ring"
        testID="detail-card"
      />
    </ThemeProvider>,
  )
  expect(view.getByTestId("detail-card").props.placeholderContentFit).toBe("contain")
})
