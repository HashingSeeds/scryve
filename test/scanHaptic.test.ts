import { Vibration } from "react-native"
import * as Haptics from "expo-haptics"

import { scanHaptic } from "../modules/card-text-reader"

describe("scanHaptic", () => {
  it("gives a match the long buzz", () => {
    const vibrate = jest.spyOn(Vibration, "vibrate").mockImplementation(() => undefined)
    scanHaptic("match")
    expect(vibrate.mock.calls).toEqual([[400]])
    vibrate.mockRestore()
  })

  it("never plays a multi-pulse pattern, which reads as several cards", () => {
    const vibrate = jest.spyOn(Vibration, "vibrate").mockImplementation(() => undefined)

    scanHaptic("added")
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1)
    expect(vibrate).not.toHaveBeenCalled()

    scanHaptic("rejected")
    expect(vibrate.mock.calls).toEqual([[expect.any(Number)]])
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1)
    expect(Haptics.notificationAsync).not.toHaveBeenCalled()
  })
})
