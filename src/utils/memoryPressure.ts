import { AppState, Platform } from "react-native"
import { Image } from "expo-image"

export const IMAGE_MEMORY_CACHE_MAX_BYTES = 64 * 1024 * 1024
export const IMAGE_MEMORY_CACHE_MAX_COUNT = 120

const cleaners = new Set<() => void>()
let listenersInstalled = false
let imageCacheConfigured = false

export function triggerMemoryPressureCleanup() {
  for (const cleaner of cleaners) {
    try {
      cleaner()
    } catch {}
  }
}

function installListeners() {
  if (listenersInstalled || Platform.OS === "web") return
  listenersInstalled = true
  if (typeof AppState.addEventListener !== "function") return
  AppState.addEventListener("memoryWarning", triggerMemoryPressureCleanup)
  AppState.addEventListener("change", (state) => {
    if (state === "background") triggerMemoryPressureCleanup()
  })
}

export function registerMemoryPressureCleaner(cleaner: () => void) {
  cleaners.add(cleaner)
  installListeners()
  return () => {
    cleaners.delete(cleaner)
  }
}

export function configureImageMemoryCache() {
  if (imageCacheConfigured || Platform.OS === "web") return
  imageCacheConfigured = true
  // why: SDImageCache defaults to maxMemoryCost = 0 (unbounded) on iOS, letting decoded card art push 4 GB phones into Jetsam. Image.configureCache is iOS-only in expo-image; calling it on Android throws because the native module has no configureCache method.
  if (Platform.OS === "ios" && typeof Image.configureCache === "function") {
    Image.configureCache({
      maxMemoryCost: IMAGE_MEMORY_CACHE_MAX_BYTES,
      maxMemoryCount: IMAGE_MEMORY_CACHE_MAX_COUNT,
    })
  }
  registerMemoryPressureCleaner(() => {
    if (typeof Image.clearMemoryCache === "function") {
      void Image.clearMemoryCache().catch(() => {})
    }
  })
}
