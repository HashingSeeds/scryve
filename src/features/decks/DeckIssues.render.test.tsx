import { fireEvent, render, within } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { DeckIssues } from "./DeckIssues"
import type { DeckIssue } from "../../../convex/lib/deckRules"

const sectionLabel = (id: string) => (id === "commander" ? "Commander" : "Main deck")

describe("DeckIssues component", () => {
  it("renders up to 3 ungrouped issues inline without a View all button", () => {
    const issues: DeckIssue[] = [
      { code: "size", sections: ["commander", "main"], count: 99, target: 100, exact: true },
      { code: "copies", name: "Soul Warden", count: 2, max: 1 },
    ]
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckIssues game="mtg" issues={issues} sectionLabel={sectionLabel} />
      </ThemeProvider>,
    )

    expect(view.getByText("Commander + Main deck: 99 of 100. Add 1.")).toBeTruthy()
    expect(view.getByText("Soul Warden has 2 copies. Remove 1 to get to 1.")).toBeTruthy()
    expect(view.queryByTestId("deck-issues-view-all")).toBeNull()
  })

  it("summarizes bulk issues inline and opens a grouped sheet with every card", () => {
    const issues: DeckIssue[] = [
      { code: "size", sections: ["commander"], count: 0, target: 1, exact: false },
      { code: "size", sections: ["commander", "main"], count: 60, target: 100, exact: true },
      { code: "copies", name: "Soul Warden", count: 2, max: 1 },
      { code: "copies", name: "Tidehollow Sculler", count: 3, max: 1 },
      { code: "copies", name: "Lingering Souls", count: 4, max: 1 },
    ]
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckIssues game="mtg" issues={issues} sectionLabel={sectionLabel} />
      </ThemeProvider>,
    )

    expect(view.getByText("Commander: 0, at least 1. Add 1.")).toBeTruthy()
    expect(view.getByText("Commander + Main deck: 60 of 100. Add 40.")).toBeTruthy()
    expect(view.getByText("3 cards exceed the 1-copy limit.")).toBeTruthy()
    expect(view.queryByText("Soul Warden")).toBeNull()

    fireEvent.press(view.getByTestId("deck-issues-view-all"))
    const sheet = view.getByTestId("deck-issues-sheet")
    expect(within(sheet).getByText("Deck issues")).toBeTruthy()
    expect(within(sheet).getByText("Too many copies")).toBeTruthy()
    expect(within(sheet).getByText("Soul Warden")).toBeTruthy()
    expect(within(sheet).getByText("2 → 1")).toBeTruthy()
    expect(within(sheet).getByText("Lingering Souls")).toBeTruthy()
    expect(within(sheet).getByText("4 → 1")).toBeTruthy()

    fireEvent.press(view.getByTestId("close-deck-issues"))
    expect(view.queryByTestId("deck-issues-sheet")).toBeNull()
  })
})
