import { View } from "react-native"
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { List } from "./List"

jest.unmock("@legendapp/list/react-native")

test("a scan log of thousands of cards mounts only a screenful of rows", async () => {
  const cards = Array.from({ length: 2000 }, (_, index) => index)
  render(
    <List
      testID="rows"
      data={cards}
      keyExtractor={(card) => `${card}`}
      estimatedItemSize={72}
      renderItem={({ item }) => <View testID={`row-${item}`} style={$row} />}
    />,
  )
  fireEvent(screen.getByTestId("rows"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
  })

  await waitFor(() => expect(screen.queryAllByTestId(/^row-\d+$/).length).toBeGreaterThan(0))
  expect(screen.queryAllByTestId(/^row-\d+$/).length).toBeLessThan(60)
})

const $row = { height: 72 }
