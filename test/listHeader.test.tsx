import { View } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"

import { List } from "@/components/List"

jest.unmock("@legendapp/list/react-native")

const layout = (height: number) => ({
  nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
})

// why: opening a place in My cards swaps a tall list header for a short one.
it("draws the rows a shrinking header makes room for", () => {
  render(
    <List
      testID="list"
      data={Array.from({ length: 30 }, (_, index) => `${index}`)}
      keyExtractor={(item) => item}
      estimatedItemSize={60}
      drawDistance={0}
      ListHeaderComponent={<View testID="header" />}
      renderItem={({ item }) => <View testID={`row-${item}`} />}
    />,
  )
  fireEvent(screen.getByTestId("header"), "layout", layout(360))
  fireEvent(screen.getByTestId("list"), "layout", layout(600))
  expect(screen.getAllByTestId(/^row-/)).toHaveLength(5)

  fireEvent(screen.getByTestId("header"), "layout", layout(60))
  expect(screen.getAllByTestId(/^row-/)).toHaveLength(10)
})
