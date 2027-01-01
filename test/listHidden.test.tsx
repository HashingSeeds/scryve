import { createRef } from "react"
import { View } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { List, type ListRef } from "@/components/List"

// why: LegendList measures rows in a layout effect, as it does on phones, only when this exists before it loads.
jest.mock("@legendapp/list/react-native", () => {
  Object.assign(globalThis, { nativeFabricUIManager: {} })
  return jest.requireActual("@legendapp/list/react-native")
})

it("leaves a long list as it was while its tab is hidden", () => {
  let size = { width: 400, height: 60 }
  jest
    .spyOn(View.prototype, "measure")
    .mockImplementation((done) => done(0, 0, size.width, size.height, 0, 0))
  const layOut = (testID: string, { width, height } = size) =>
    fireEvent(screen.getByTestId(testID), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width, height } },
    })
  const ref = createRef<ListRef>()
  const drawn = () => ({
    rows: screen.getAllByTestId(/^row-/).map((row) => row.props.testID),
    contentLength: ref.current?.getState().contentLength,
    scroll: ref.current?.getState().scroll,
  })

  render(
    <List
      ref={ref}
      testID="list"
      data={Array.from({ length: 100 }, (_, index) => `${index}`)}
      keyExtractor={(item) => item}
      estimatedItemSize={60}
      drawDistance={0}
      ListHeaderComponent={<View testID="header" />}
      renderItem={({ item }) => <View testID={`row-${item}`} />}
    />,
  )
  layOut("list", { width: 400, height: 800 })
  act(() => {
    fireEvent.scroll(screen.getByTestId("list"), {
      nativeEvent: {
        contentOffset: { x: 0, y: 600 },
        contentSize: { width: 400, height: 6060 },
        layoutMeasurement: { width: 400, height: 800 },
      },
    })
  })
  const shown = drawn()
  expect(shown).toMatchObject({ contentLength: 6060, scroll: 600 })
  expect(shown.rows).toContain("row-20")

  size = { width: 0, height: 0 }
  layOut("list")
  layOut("header")
  shown.rows.forEach((row) => layOut(row))
  expect(drawn()).toEqual(shown)

  size = { width: 400, height: 60 }
  layOut("list", { width: 400, height: 800 })
  layOut("header")
  shown.rows.forEach((row) => layOut(row))
  expect(drawn()).toEqual(shown)
})
