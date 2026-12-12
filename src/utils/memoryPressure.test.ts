import { AppState } from "react-native"
import { Image } from "expo-image"

import {
  configureImageMemoryCache,
  IMAGE_MEMORY_CACHE_MAX_BYTES,
  IMAGE_MEMORY_CACHE_MAX_COUNT,
  registerMemoryPressureCleaner,
  triggerMemoryPressureCleanup,
} from "./memoryPressure"

describe("memoryPressure", () => {
  it("configures bounded expo-image memory cache and runs cleaners on memory warning and background", () => {
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const addListenerSpy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation((type, listener) => {
        listeners.set(String(type), listener as (...args: unknown[]) => void)
        return { remove: jest.fn() }
      })
    const configureMock = jest.fn()
    const clearMock = jest.fn(() => Promise.resolve(true))
    const imageRecord = Image as unknown as Record<string, unknown>
    const prevConfigure = imageRecord.configureCache
    const prevClear = imageRecord.clearMemoryCache
    imageRecord.configureCache = configureMock
    imageRecord.clearMemoryCache = clearMock

    const customCleaner = jest.fn()
    const unregister = registerMemoryPressureCleaner(customCleaner)

    try {
      configureImageMemoryCache()
      expect(configureMock).toHaveBeenCalledWith({
        maxMemoryCost: IMAGE_MEMORY_CACHE_MAX_BYTES,
        maxMemoryCount: IMAGE_MEMORY_CACHE_MAX_COUNT,
      })

      triggerMemoryPressureCleanup()
      expect(customCleaner).toHaveBeenCalledTimes(1)
      expect(clearMock).toHaveBeenCalledTimes(1)

      listeners.get("memoryWarning")?.()
      expect(customCleaner).toHaveBeenCalledTimes(2)
      expect(clearMock).toHaveBeenCalledTimes(2)

      listeners.get("change")?.("active")
      expect(customCleaner).toHaveBeenCalledTimes(2)

      listeners.get("change")?.("background")
      expect(customCleaner).toHaveBeenCalledTimes(3)
      expect(clearMock).toHaveBeenCalledTimes(3)
    } finally {
      unregister()
      addListenerSpy.mockRestore()
      imageRecord.configureCache = prevConfigure
      imageRecord.clearMemoryCache = prevClear
    }
  })

  it("skips iOS-only configureCache on Android while still clearing memory cache on pressure", () => {
    const configureMock = jest.fn(() => {
      throw new TypeError("undefined is not a function")
    })
    const clearMock = jest.fn(() => Promise.resolve(true))

    jest.isolateModules(() => {
      const freshRn = require("react-native") as typeof import("react-native")
      const freshImage = (require("expo-image") as typeof import("expo-image"))
        .Image as unknown as Record<string, unknown>
      const originalOs = freshRn.Platform.OS
      const prevConfigure = freshImage.configureCache
      const prevClear = freshImage.clearMemoryCache

      Object.defineProperty(freshRn.Platform, "OS", { value: "android", configurable: true })
      freshImage.configureCache = configureMock
      freshImage.clearMemoryCache = clearMock

      try {
        const fresh = require("./memoryPressure") as typeof import("./memoryPressure")
        expect(() => fresh.configureImageMemoryCache()).not.toThrow()
        expect(configureMock).not.toHaveBeenCalled()
        fresh.triggerMemoryPressureCleanup()
        expect(clearMock).toHaveBeenCalledTimes(1)
      } finally {
        Object.defineProperty(freshRn.Platform, "OS", { value: originalOs, configurable: true })
        freshImage.configureCache = prevConfigure
        freshImage.clearMemoryCache = prevClear
      }
    })
  })
})
