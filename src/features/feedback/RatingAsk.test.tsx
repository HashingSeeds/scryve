import type { ReactElement } from "react"
import { Linking, StyleSheet } from "react-native"
import * as StoreReview from "expo-store-review"
import { act, fireEvent, render } from "@testing-library/react-native"

import { TESTIMONIALS, type Testimonial } from "@/content/testimonials"
import { openStoreReviewPage } from "@/features/updates/storePage"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"
import { canAskForRating, recordReviewCompletion } from "@/utils/storeReview"

import { RatingAskRow, RatingAskSheet } from "./RatingAsk"

jest.mock("expo-store-review", () => ({
  isAvailableAsync: jest.fn(async () => true),
  requestReview: jest.fn(async () => undefined),
}))
jest.mock("@/features/updates/storePage", () => ({ openStoreReviewPage: jest.fn() }))
jest.mock("@/content/testimonials", () => ({ TESTIMONIALS: [] }))

const quotes = TESTIMONIALS as Testimonial[]

function show(element: ReactElement) {
  return render(<ThemeProvider initialContext="dark">{element}</ThemeProvider>)
}

beforeEach(() => {
  storage.clearAll()
  jest.clearAllMocks()
  quotes.length = 0
  for (let index = 0; index < 3; index++) recordReviewCompletion(`local:${index}`)
})

it("opens the ask from the row, and not now hides the row and snoozes the ask", () => {
  const onOpen = jest.fn()
  const view = show(<RatingAskRow onOpen={onOpen} />)
  fireEvent.press(view.getByTestId("rating-ask-row"))
  expect(onOpen).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByTestId("rating-ask-dismiss"))
  expect(view.queryByTestId("rating-ask-row")).toBeNull()
  expect(canAskForRating()).toBe(false)
})

it("shows no row before the player is due an ask", () => {
  storage.clearAll()
  const view = show(<RatingAskRow onOpen={jest.fn()} />)
  expect(view.queryByTestId("rating-ask-row")).toBeNull()
})

it("only adds a top separator when separated is enabled", () => {
  const rootStyle = (view: ReturnType<typeof show>) => {
    const tree = view.toJSON()
    if (!tree || Array.isArray(tree)) throw new Error("expected a single root view")
    return StyleSheet.flatten(tree.props.style)
  }
  const plain = show(<RatingAskRow onOpen={jest.fn()} />)
  expect(rootStyle(plain)?.borderTopWidth).toBeUndefined()
  plain.unmount()

  const separated = show(<RatingAskRow separated onOpen={jest.fn()} />)
  expect(rootStyle(separated)?.borderTopWidth).toBe(1)
})

it("rates with the native prompt, or the store page when there is none", async () => {
  const onClose = jest.fn()
  const view = show(<RatingAskSheet visible onClose={onClose} />)
  await act(async () => fireEvent.press(view.getByTestId("rating-ask-rate")))
  expect(StoreReview.requestReview).toHaveBeenCalledTimes(1)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(canAskForRating()).toBe(false)

  jest.mocked(StoreReview.isAvailableAsync).mockResolvedValueOnce(false)
  await act(async () => fireEvent.press(view.getByTestId("rating-ask-rate")))
  expect(openStoreReviewPage).toHaveBeenCalledTimes(1)
})

it("sends feedback instead, which also ends the ask", () => {
  const onFeedback = jest.fn()
  const view = show(<RatingAskSheet visible onClose={jest.fn()} onFeedback={onFeedback} />)
  fireEvent.press(view.getByTestId("rating-ask-feedback"))
  expect(onFeedback).toHaveBeenCalledTimes(1)
  expect(canAskForRating()).toBe(false)
})

it("lists player quotes only when there are some, each linking to its post", () => {
  const empty = show(<RatingAskSheet visible onClose={jest.fn()} />)
  expect(empty.queryByText("What players are saying")).toBeNull()
  empty.unmount()

  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  quotes.push({
    name: "Ada",
    handle: "@ada",
    text: "Best life counter at my store.",
    isoDate: "2026-11-24",
    source: "Bluesky",
    url: "https://bsky.app/profile/ada/post/1",
  })
  const view = show(<RatingAskSheet visible onClose={jest.fn()} />)
  expect(view.getByText("What players are saying")).toBeTruthy()
  fireEvent.press(view.getByText("Best life counter at my store."))
  expect(openURL).toHaveBeenCalledWith("https://bsky.app/profile/ada/post/1")
})
