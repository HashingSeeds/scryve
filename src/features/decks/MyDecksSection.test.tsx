import { act, fireEvent, render } from "@testing-library/react-native"

import type { PlaceMenu } from "@/features/collection/collectionPlaces"
import { clearGuestDecks, loadGuestDecks, saveGuestDeck } from "@/features/decks/guestDeck"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { MyDecksSection } from "./MyDecksSection"

const onSelect = jest.fn()
const onMenu = jest.fn<void, [PlaceMenu]>()
const section = (
  <ThemeProvider>
    <MyDecksSection
      system="all"
      onSelect={onSelect}
      onAddDeck={jest.fn()}
      onToggle={jest.fn()}
      onMenu={onMenu}
    />
  </ThemeProvider>
)

beforeEach(() => {
  clear()
  clearGuestDecks()
  saveGuestDeck({ name: "Elves", game: "mtg", format: "commander", cards: [] })
})

it("stays collapsed the next time it opens", async () => {
  const first = await render(section)
  expect(first.queryByText("Elves")).not.toBeNull()
  await fireEvent.press(first.getByTestId("my-cards-decks-toggle"))
  expect(first.queryByText("Elves")).toBeNull()
  await first.unmount()

  const again = await render(section)
  expect(again.queryByText("Elves")).toBeNull()
  await fireEvent.press(again.getByTestId("my-cards-decks-toggle"))
  expect(again.queryByText("Elves")).not.toBeNull()
})

it("a long press offers Built, and removing the deck deletes it from this device", async () => {
  const { getByText, queryByText } = await render(section)
  await fireEvent(getByText("Elves"), "longPress", { nativeEvent: { pageX: 40, pageY: 90 } })
  const menu = onMenu.mock.lastCall![0]
  expect(menu.actions.map(({ id }) => id)).toEqual(["built"])
  menu.actions[0].onPress()
  expect(onSelect).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Elves", openAction: "built" }),
  )

  await act(async () => menu.item.remove())
  expect(loadGuestDecks()).toEqual([])
  expect(queryByText("Elves")).toBeNull()
})
