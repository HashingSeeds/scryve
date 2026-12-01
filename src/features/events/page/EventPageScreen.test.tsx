import { act, fireEvent, render, screen } from "@testing-library/react-native"

import type { CloudAccess } from "@/features/auth/CloudScreen"
import { ThemeProvider } from "@/theme/context"

import { EventPageScreen, type EventPageSettings } from "./EventPageScreen"
import type { StartsAtFieldProps } from "./startsAt"

let startsAtField: StartsAtFieldProps
// why: the native date pickers have no test renderer; the test drives the field through its props.
jest.mock("./StartsAtField", () => ({
  StartsAtField: (props: StartsAtFieldProps) => {
    startsAtField = props
    return null
  },
}))

const access = { ready: true, loading: false, signedIn: true } as CloudAccess
const saved: EventPageSettings = {
  name: "Friday Night Magic",
  slug: "abc123defg",
  startsAt: Date.UTC(2026, 11, 5, 0, 30),
  venue: "Dragon's Lair",
  about: "",
  coverUrl: null,
}

function renderPage(settings: EventPageSettings | null, onSave = jest.fn(() => Promise.resolve())) {
  const onBack = jest.fn()
  render(
    <ThemeProvider initialContext="dark">
      <EventPageScreen
        access={access}
        settings={settings}
        linkFor={(slug) => `https://scryve.sow.care/events/${slug}`}
        onBack={onBack}
        onSave={onSave}
        onChooseCover={jest.fn(() => Promise.resolve())}
        onRemoveCover={jest.fn(() => Promise.resolve())}
      />
    </ThemeProvider>,
  )
  return { onBack, onSave }
}

describe("EventPageScreen", () => {
  it("says a deleted event is gone and offers a way back", () => {
    const { onBack } = renderPage(null)
    expect(screen.getByText("This event no longer exists")).toBeTruthy()
    fireEvent.press(screen.getByText("Back"))
    expect(onBack).toHaveBeenCalled()
  })

  it("keeps the saved time zone when the start time didn't change", () => {
    const { onSave } = renderPage(saved)
    act(() => startsAtField.onChange(new Date(saved.startsAt!)))
    fireEvent.changeText(screen.getByTestId("event-venue-input"), "Main St")
    fireEvent.press(screen.getByTestId("save-event-page-button"))
    expect(onSave).toHaveBeenCalledWith({ startsAt: saved.startsAt, venue: "Main St", about: "" })
  })

  it("sends the organizer's time zone with a new start time", () => {
    const { onSave } = renderPage(saved)
    act(() => startsAtField.onChange(new Date(saved.startsAt! + 3_600_000)))
    fireEvent.press(screen.getByTestId("save-event-page-button"))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        startsAt: saved.startsAt! + 3_600_000,
        timeZone: expect.any(String),
      }),
    )
  })
})
