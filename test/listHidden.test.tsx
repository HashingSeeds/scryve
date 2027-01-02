import { createRef } from "react"
import { View } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"

import { List, type ListRef } from "@/components/List"

jest.unmock("@legendapp/list/react-native")

it("leaves a long list as it was when a row re-renders in a hidden tab", () => {
  let size = { width: 400, height: 60 }
  const measure = jest
    .spyOn(View.prototype, "measure")
    .mockImplementation((done) => done(0, 0, size.width, size.height, 0, 0))
  const ref = createRef<ListRef>()
  const rows = Array.from({ length: 100 }, (_, index) => ({ id: `${index}`, label: "loading" }))
  const list = (label: string, extraData?: string) => (
    <List
      ref={ref}
      testID="list"
      data={rows.with(20, { id: "20", label })}
      extraData={extraData}
      keyExtractor={(item) => item.id}
      estimatedItemSize={60}
      drawDistance={0}
      renderItem={({ item }) => <View testID={`row-${item.id}`} accessibilityLabel={item.label} />}
    />
  )
  const drawn = () => ({
    rows: screen.getAllByTestId(/^row-/).map((row) => row.props.testID),
    contentLength: ref.current?.getState().contentLength,
    scroll: ref.current?.getState().scroll,
  })

  render(list("loading"))
  fireEvent(screen.getByTestId("list"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
  })
  fireEvent.scroll(screen.getByTestId("list"), {
    nativeEvent: {
      contentOffset: { x: 0, y: 600 },
      contentSize: { width: 400, height: 6000 },
      layoutMeasurement: { width: 400, height: 800 },
    },
  })
  const shown = drawn()
  expect(shown).toMatchObject({ contentLength: 6000, scroll: 600 })
  expect(shown.rows).toContain("row-20")

  size = { width: 0, height: 0 }
  measure.mockClear()
  screen.rerender(list("loaded"))
  expect(screen.getByTestId("row-20").props.accessibilityLabel).toBe("loaded")
  expect(drawn()).toEqual(shown)
  screen.rerender(list("loaded", "changed"))
  expect(measure).toHaveBeenCalled()
  expect(drawn()).toEqual(shown)

  size = { width: 400, height: 60 }
  screen.rerender(list("shown"))
  expect(drawn()).toEqual(shown)
})
