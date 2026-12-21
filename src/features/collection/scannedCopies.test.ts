import { localCardDb } from "@/storage/localDb"

import { getCollectionEntry, listCollectionEntries } from "./collectionStore"
import {
  addScannedCopy,
  changeScannedCopy,
  removeScannedCopy,
  restoreScannedCopy,
} from "./scannedCopies"

describe("scannedCopies remove and restore", () => {
  beforeEach(() => {
    localCardDb.clearAll()
  })

  it("removes only one copy from a merged stack and restores it to its original binder", () => {
    const scan = {
      name: "Sol Ring",
      cardId: "card-sol",
      printingId: "cmm-sol",
      setCode: "cmm",
      collectorNumber: "100",
      finish: "nonfoil" as const,
      condition: "NM" as const,
      language: "en",
    }

    const firstId = addScannedCopy("mtg", scan, "binder-a")
    const secondId = addScannedCopy("mtg", scan, "binder-a")
    expect(secondId).toBe(firstId)
    expect(getCollectionEntry(firstId)?.quantity).toBe(2)

    const removed = removeScannedCopy(firstId)
    expect(removed).toBeDefined()
    expect(removed?.binderId).toBe("binder-a")
    expect(getCollectionEntry(firstId)?.quantity).toBe(1)

    const restoredId = restoreScannedCopy(removed!)
    expect(restoredId).toBe(firstId)
    expect(getCollectionEntry(firstId)?.quantity).toBe(2)
    expect(getCollectionEntry(firstId)?.binderId).toBe("binder-a")
  })

  it("preserves changed printing and finish when removing and restoring", () => {
    const entryId = addScannedCopy(
      "mtg",
      {
        name: "Sol Ring",
        cardId: "card-sol",
        printingId: "cmm-sol",
        setCode: "cmm",
        collectorNumber: "100",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      },
      undefined,
    )

    const updatedId = changeScannedCopy("mtg", entryId, {
      name: "Sol Ring",
      printingId: "fdn-sol",
      setCode: "fdn",
      collectorNumber: "250",
      finish: "foil",
      condition: "LP",
      language: "en",
    })
    expect(updatedId).toBeDefined()

    const removed = removeScannedCopy(updatedId!)
    expect(removed).toMatchObject({
      printingId: "fdn-sol",
      setCode: "fdn",
      collectorNumber: "250",
      finish: "foil",
      condition: "LP",
      binderId: undefined,
    })
    expect(listCollectionEntries({ game: "mtg" })).toHaveLength(0)

    const restoredId = restoreScannedCopy(removed!)
    expect(getCollectionEntry(restoredId)).toMatchObject({
      printingId: "fdn-sol",
      setCode: "fdn",
      collectorNumber: "250",
      finish: "foil",
      condition: "LP",
      quantity: 1,
    })
    expect(getCollectionEntry(restoredId)?.binderId).toBeUndefined()
  })
})
