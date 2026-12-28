import type { ScannedPrintingPayload, ScannedPrintingUpdate } from "@/features/decks/CardScanner"
import { localCardDb } from "@/storage/localDb"

import { resolveCardPrinting, unitRetailCents } from "./cardPricing"
import { addCollectionCard, getCollectionEntry, updateCollectionEntry } from "./collectionStore"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"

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

function scannedCopyCard(game: string, scan: ScannedCopy) {
  const catalogGame = localizedCatalogGame(game, scan.language)
  const resolved = resolveCardPrinting(
    catalogGame,
    { name: scan.name, printingId: scan.printingId, cardId: scan.cardId },
    { match: "keepStated" },
  )
  const printing = resolved.printing
  return {
    game,
    cardId: printing?.cardId ?? scan.cardId ?? `name:${resolved.nameKey}`,
    printingId: printing?.printingId ?? resolved.statedId ?? `scan:${resolved.nameKey}`,
    ...(resolved.guessed ? { printingUnconfirmed: true } : {}),
    name: printing?.name ?? scan.name,
    setCode: printing?.setCode ?? scan.setCode ?? "",
    collectorNumber: printing?.collectorNumber ?? scan.collectorNumber ?? "",
    finish: scan.finish,
    condition: scan.condition,
    language: scan.language,
    imageUrl: printing?.imageUrl ?? scan.imageUrl,
    smallImageUrl: printing?.smallImageUrl ?? scan.imageUrl,
  }
}

export function addScannedCopy(game: string, scan: ScannedCopy, binderId: string | undefined) {
  return addCollectionCard({ ...scannedCopyCard(game, scan), binderId }).id
}

export function scannedCopyCents(game: string, scan: ScannedCopy) {
  return unitRetailCents(game, scannedCopyCard(game, scan))
}

/** why: a scanned copy may have joined a stack of copies owned before, so an edit splits it off rather than changing them all. */
export function changeScannedCopy(
  game: string,
  entryId: string,
  update: ScannedPrintingUpdate,
): string | undefined {
  const current = getCollectionEntry(entryId)
  if (!current) return undefined
  const catalogGame = localizedCatalogGame(game, update.language ?? current.language)
  const printing = resolveCardPrinting(
    catalogGame,
    { name: update.name, printingId: update.printingId },
    { match: "statedOnly" },
  ).printing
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

export type RemovedScannedCopy = {
  game: string
  cardId: string
  printingId: string
  printingUnconfirmed?: boolean
  name: string
  setCode: string
  collectorNumber: string
  finish: string
  condition: string
  language: string
  binderId: string | undefined
  imageUrl?: string
  smallImageUrl?: string
}

export function removeScannedCopy(entryId: string): RemovedScannedCopy | undefined {
  const entry = getCollectionEntry(entryId)
  if (!entry) return undefined
  const snapshot: RemovedScannedCopy = {
    game: entry.game,
    cardId: entry.cardId,
    printingId: entry.printingId,
    printingUnconfirmed: entry.printingUnconfirmed,
    name: entry.name,
    setCode: entry.setCode,
    collectorNumber: entry.collectorNumber,
    finish: entry.finish,
    condition: entry.condition,
    language: entry.language,
    binderId: entry.binderId,
    imageUrl: entry.imageUrl,
    smallImageUrl: entry.smallImageUrl,
  }
  updateCollectionEntry(entry.id, { quantity: entry.quantity - 1 })
  return snapshot
}

export function restoreScannedCopy(snapshot: RemovedScannedCopy): string {
  return addCollectionCard({
    ...snapshot,
    quantity: 1,
  }).id
}
