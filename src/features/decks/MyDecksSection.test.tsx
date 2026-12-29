import { fireEvent, render } from "@testing-library/react-native"

import { saveGuestDeck } from "@/features/decks/guestDeck"
import { ThemeProvider } from "@/theme/context"

import { MyDecksSection } from "./MyDecksSection"

const section = (
  <ThemeProvider>
    <MyDecksSection system="all" onSelect={jest.fn()} onAddDeck={jest.fn()} />
  </ThemeProvider>
)

it("stays collapsed the next time it opens", async () => {
  saveGuestDeck({ name: "Elves", game: "mtg", format: "commander", cards: [] })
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
