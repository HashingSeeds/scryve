import { useSyncExternalStore } from "react"

import { load, onStorageClear, save } from "@/utils/storage"

const KEY = "scryve.downloads.mobileData"

let allowed = load(KEY) === true
const listeners = new Set<() => void>()

function set(next: boolean) {
  allowed = next
  for (const listener of listeners) listener()
}

export function downloadOnMobileData(next: boolean) {
  save(KEY, next)
  set(next)
}

onStorageClear(() => set(false))

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useDownloadsOnMobileData = () => useSyncExternalStore(subscribe, () => allowed)
