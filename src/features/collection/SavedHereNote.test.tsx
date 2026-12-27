import { Platform } from "react-native"
import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { COLLECTION_GAMES } from "./collectionGames"
import * as collectionView from "./collectionView"
import { SavedHereNote } from "./SavedHereNote"

async function note(entries: number) {
  const count = jest.spyOn(collectionView, "collectionEntryCount").mockReturnValue(entries)
  const { queryByText } = await render(
    <ThemeProvider>
      <SavedHereNote revision={0} />
    </ThemeProvider>,
  )
  expect(count).toHaveBeenLastCalledWith(COLLECTION_GAMES)
  return (text: RegExp) => queryByText(text) !== null
}

it("counts every game against the phone backup and the plan's limit", async () => {
  jest.replaceProperty(Platform, "OS", "android")
  const empty = await note(0)
  expect(empty(/saved on this device/)).toBe(false)

  const small = await note(10_000)
  expect(small(/too big/)).toBe(false)
  expect(small(/Pro syncs up to 100,000/)).toBe(true)

  const huge = await note(110_000)
  expect(huge(/too big for Google's phone backup, which fits about 15,000/)).toBe(true)
  expect(huge(/Vendor syncs up to 500,000/)).toBe(true)
})
