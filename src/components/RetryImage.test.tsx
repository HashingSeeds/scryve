import { act, fireEvent, render } from "@testing-library/react-native"

import { setSharedOnline } from "@/features/connected/sharedOnline"

import { RetryImage } from "./RetryImage"

jest.mock("expo-image", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react")
  const { View } = jest.requireActual<typeof import("react-native")>("react-native")
  return { Image: (props: Record<string, unknown>) => createElement(View, props) }
})

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms))

beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  act(() => setSharedOnline(true))
  jest.useRealTimers()
})

it("loads again after reconnecting, even when the failure arrives late, then keeps trying less often", async () => {
  setSharedOnline(false)
  const view = render(<RetryImage testID="image" source="https://cards.example/art.jpg" />)
  act(() => setSharedOnline(true))
  fireEvent(view.getByTestId("image"), "error")
  expect(view.queryByTestId("image")).toBeNull()
  await wait(2_000)
  fireEvent(view.getByTestId("image"), "error")
  await wait(3_900)
  expect(view.queryByTestId("image")).toBeNull()
  await wait(100)
  expect(view.getByTestId("image")).toBeTruthy()
})
