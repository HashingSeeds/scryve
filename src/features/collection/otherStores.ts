import { useMMKVString } from "react-native-mmkv"

import { storage } from "@/utils/storage"

const OTHER_STORES_KEY = "collection.otherStorePrices"

/** why: what a price from a store other than TCGplayer does, for every game: counts in totals, shows beside the store's name, or stays hidden. */
export const OTHER_STORES_CHOICES = ["count", "show", "hide"] as const
export type OtherStoresChoice = (typeof OTHER_STORES_CHOICES)[number]

const parseChoice = (saved: string | undefined) =>
  OTHER_STORES_CHOICES.find((choice) => choice === saved)

export const otherStoresChoice = () => parseChoice(storage.getString(OTHER_STORES_KEY)) ?? "show"
export const countsOtherStores = () => otherStoresChoice() === "count"

/** why: `asked` is false until the player picks, so My Cards asks only then. */
export function useOtherStores() {
  const [saved, save] = useMMKVString(OTHER_STORES_KEY, storage)
  const chosen = parseChoice(saved)
  const choose = (choice: OtherStoresChoice) => save(choice)
  return { choice: chosen ?? "show", asked: chosen !== undefined, choose }
}
