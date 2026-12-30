import type { ReactElement } from "react"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { AndroidBackupPrompt, SyncLimitNote } from "./CollectionBackup"
import { COLLECTION_GAMES } from "./collectionGames"
import * as collectionView from "./collectionView"

function show(entries: number, element: ReactElement) {
  const count = jest.spyOn(collectionView, "collectionEntryCount").mockReturnValue(entries)
  const screen = render(<ThemeProvider>{element}</ThemeProvider>)
  return { count, screen }
}

it("warns past the phone backup's limit until dismissed for good", async () => {
  const prompt = <AndroidBackupPrompt revision={0} onExport={jest.fn()} />
  const small = await show(15_000, prompt).screen
  expect(small.queryByTestId("collection-backup-prompt")).toBeNull()

  const { count, screen } = show(15_001, prompt)
  const big = await screen
  expect(count).toHaveBeenLastCalledWith(COLLECTION_GAMES)
  expect(big.getByText(/fits about 15,000 different cards/)).toBeTruthy()
  await fireEvent.press(big.getByTestId("collection-backup-dismiss"))
  expect(big.queryByTestId("collection-backup-prompt")).toBeNull()

  const later = await show(20_000, prompt).screen
  expect(later.queryByTestId("collection-backup-prompt")).toBeNull()
})

it("names the plan that fits the whole collection", async () => {
  const pro = await show(100_000, <SyncLimitNote />).screen
  expect(pro.getByText(/Pro syncs up to 100,000/)).toBeTruthy()
  const vendor = await show(100_001, <SyncLimitNote />).screen
  expect(vendor.getByText(/Vendor syncs up to 500,000/)).toBeTruthy()
})
