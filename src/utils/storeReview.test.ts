import { Platform } from "react-native"

import { storage } from "@/utils/storage"

import {
  answerRatingAsk,
  canAskForRating,
  claimSecondGameHelp,
  recordReviewCompletion,
} from "./storeReview"

const DAY = 24 * 60 * 60 * 1000
const originalPlatform = Platform.OS

beforeEach(() => storage.clearAll())
afterEach(() => {
  Platform.OS = originalPlatform
})

function completeGames(count: number) {
  for (let index = 0; index < count; index++) recordReviewCompletion(`local:${index}`)
}

it("shows help only for the second distinct completed game, once", () => {
  recordReviewCompletion("local:first")
  expect(claimSecondGameHelp("local:first")).toBe(false)
  recordReviewCompletion("local:second")
  expect(claimSecondGameHelp("local:first")).toBe(false)
  expect(claimSecondGameHelp("local:second")).toBe(true)
  expect(claimSecondGameHelp("local:second")).toBe(false)
})

it("asks after three distinct completed games", () => {
  recordReviewCompletion("local:0")
  recordReviewCompletion("local:0")
  completeGames(2)
  expect(canAskForRating()).toBe(false)
  recordReviewCompletion("connected:0")
  expect(canAskForRating()).toBe(true)
})

it.each(["rate", "feedback"] as const)("stops asking once the player chooses %s", (answer) => {
  completeGames(3)
  answerRatingAsk(answer)
  expect(canAskForRating()).toBe(false)
})

it("asks once more 30 days after the first not now, and never after the second", () => {
  completeGames(3)
  answerRatingAsk("later", 0)
  expect(canAskForRating(29 * DAY)).toBe(false)
  expect(canAskForRating(30 * DAY)).toBe(true)
  answerRatingAsk("later", 30 * DAY)
  expect(canAskForRating(365 * DAY)).toBe(false)
})

it("never asks on web, where there is no store to rate in", () => {
  completeGames(3)
  Platform.OS = "web"
  expect(canAskForRating()).toBe(false)
})

it("fails closed when review state cannot be read", () => {
  storage.set("scryve.review.completedGames.v1", "invalid json")
  expect(() => recordReviewCompletion("local:0")).not.toThrow()
  expect(canAskForRating()).toBe(false)
})
