import { Platform } from "react-native"
import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import * as collectionView from "./collectionView"
import { SavedHereNote } from "./SavedHereNote"

const place = (game: string, entries: number) => ({
  game,
  binderId: undefined,
  entries,
  cards: entries,
  unconfirmedCards: 0,
  retailCents: 0,
  buylistCents: 0,
})

async function note(...entries: number[]) {
  jest
    .spyOn(collectionView, "collectionTotals")
    .mockReturnValue(entries.map((count, index) => place(index === 0 ? "mtg" : "pokemon", count)))
  const { queryByText } = await render(
    <ThemeProvider>
      <SavedHereNote revision={0} />
    </ThemeProvider>,
  )
  return (text: RegExp) => queryByText(text) !== null
}

it("counts every game against the phone backup and the plan's limit", async () => {
  jest.replaceProperty(Platform, "OS", "android")
  const empty = await note(0)
  expect(empty(/saved on this device/)).toBe(false)

  const small = await note(10_000)
  expect(small(/too big/)).toBe(false)
  expect(small(/Pro syncs up to 100,000/)).toBe(true)

  const twoGames = await note(80_000, 30_000)
  expect(twoGames(/too big for Google's phone backup, which fits about 15,000/)).toBe(true)
  expect(twoGames(/Vendor syncs up to 500,000/)).toBe(true)
})
