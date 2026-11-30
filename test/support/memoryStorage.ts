import type { DurableStringStorage } from "@/features/sync/durableOutbox"

export class MemoryStorage implements DurableStringStorage {
  values = new Map<string, string>()

  getString(key: string) {
    return this.values.get(key)
  }

  getAllKeys() {
    return [...this.values.keys()]
  }

  set(key: string, value: string) {
    this.values.set(key, value)
  }

  remove(key: string) {
    this.values.delete(key)
  }
}

export function refuseWrites(storage: Pick<MemoryStorage, "set">, prefix: string) {
  const set = storage.set.bind(storage)
  return jest.spyOn(storage, "set").mockImplementation((key: string, value: string) => {
    if (key.startsWith(prefix)) throw new Error("quota")
    set(key, value)
  })
}
