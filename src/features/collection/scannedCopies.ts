import type { ScannedPrintingPayload, ScannedPrintingUpdate } from "@/features/decks/CardScanner"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"

import { normalizePrintingName } from "./catalogSync"
import { addCollectionCard, getCollectionEntry, updateCollectionEntry } from "./collectionStore"

export type ScannedCopy = Pick<
  ScannedPrintingPayload,
  | "name"
  | "cardId"
  | "printingId"
  | "setCode"
  | "collectorNumber"
  | "finish"
  | "condition"
  | "language"
  | "imageUrl"
>

export function addScannedCopy(game: string, scan: ScannedCopy, binderId: string | undefined) {
  const printing = scan.printingId
    ? catalogDb.getPrinting(game, scan.printingId)
    : catalogDb.findPrintingsByName(game, normalizePrintingName(scan.name))[0]
  return addCollectionCard({
    game,
    cardId: printing?.cardId ?? scan.cardId ?? `name:${normalizePrintingName(scan.name)}`,
    printingId:
      printing?.printingId ?? scan.printingId ?? `scan:${normalizePrintingName(scan.name)}`,
    name: printing?.name ?? scan.name,
    setCode: printing?.setCode ?? scan.setCode ?? "",
    collectorNumber: printing?.collectorNumber ?? scan.collectorNumber ?? "",
    finish: scan.finish,
    condition: scan.condition,
    language: scan.language,
    binderId,
    imageUrl: printing?.imageUrl ?? scan.imageUrl,
    smallImageUrl: printing?.smallImageUrl ?? scan.imageUrl,
  }).id
}

/** why: a scanned copy may have joined a stack of copies owned before, so an edit splits it off rather than changing them all. */
export function changeScannedCopy(
  game: string,
  entryId: string,
  update: ScannedPrintingUpdate,
): string | undefined {
  const current = getCollectionEntry(entryId)
  if (!current) return undefined
  const printing = catalogDb.getPrinting(game, update.printingId)
  const cardId = printing?.cardId ?? current.cardId
  const imageUrl = update.imageUrl ?? printing?.imageUrl ?? current.imageUrl
  const smallImageUrl = update.smallImageUrl ?? printing?.smallImageUrl ?? current.smallImageUrl
  let nextId: string | undefined
  localCardDb.transaction(() => {
    if (current.quantity > 1) {
      updateCollectionEntry(current.id, { quantity: current.quantity - 1 })
      nextId = addCollectionCard({
        game,
        cardId,
        printingId: update.printingId,
        name: printing?.name ?? update.name,
        setCode: update.setCode,
        collectorNumber: update.collectorNumber,
        finish: update.finish,
        condition: update.condition,
        language: update.language ?? current.language,
        quantity: 1,
        binderId: current.binderId,
        imageUrl,
        smallImageUrl,
      }).id
    } else {
      nextId = updateCollectionEntry(current.id, {
        cardId,
        printingId: update.printingId,
        setCode: update.setCode,
        collectorNumber: update.collectorNumber,
        finish: update.finish,
        condition: update.condition,
        ...(update.language ? { language: update.language } : {}),
        imageUrl,
        smallImageUrl,
      })?.id
    }
  })
  return nextId
}

export function removeScannedCopy(entryId: string) {
  const entry = getCollectionEntry(entryId)
  if (entry) updateCollectionEntry(entry.id, { quantity: entry.quantity - 1 })
}
