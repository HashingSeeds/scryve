import { useEffect, useMemo, useRef, useState } from "react"

import {
  CardScanner,
  type ScannedPrintingPayload,
  type ScannedPrintingUpdate,
} from "@/features/decks/CardScanner"
import { useCardNameIndex } from "@/features/decks/useCardNameIndex"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { translate } from "@/i18n/translate"
import { localCardDb } from "@/storage/localDb"
import { storage } from "@/utils/storage"

import { unitRetailCents } from "./cardPricing"
import { useCatalogSync } from "./catalogSync"
import { COLLECTION_GAMES, type CollectionSystem } from "./collectionGames"
import { listPlaces, placeActions } from "./collectionPlaces"
import { getCollectionEntry, listBinders, useCollectionRevision } from "./collectionStore"
import { collectionTotals } from "./collectionView"
import { useOtherStores } from "./otherStores"
import {
  addScannedCopy,
  changeScannedCopy,
  type RemovedScannedCopy,
  removeScannedCopy,
  restoreScannedCopy,
  type ScannedCopy,
  scannedCopyCents,
} from "./scannedCopies"
import {
  createScanSession,
  recordScannedItem,
  removeScannedItem,
  repriceScanSession,
  resetScanSession,
} from "./scanSession"
import { supportsCardScanning, type CollectionGame } from "./systemCapabilities"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"

const LAST_GAME_KEY = "scryve.collection.scanGame.v1"

export type ScanPlace = { binderId: string | undefined }

type ScanStart = {
  game: CollectionGame
  openGamePicker: boolean
  place: ScanPlace | undefined
}

type CheckedCopy = { copy: ScannedCopy; cents: number }

export function scanStart(system: CollectionSystem, place?: ScanPlace): ScanStart {
  const binder = place?.binderId
    ? listBinders().find((candidate) => candidate.id === place.binderId)
    : undefined
  const wanted = [binder?.game, system, storage.getString(LAST_GAME_KEY)]
    .map((wantedGame) => COLLECTION_GAMES.find((id) => id === wantedGame))
    .find((id) => supportsCardScanning(id))
  return { game: wanted ?? "mtg", openGamePicker: !wanted, place }
}

export function CollectionScanner({
  start,
  onGameChange,
  onClose,
}: {
  start: ScanStart
  onGameChange?: (game: CollectionGame) => void
  onClose: () => void
}) {
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const [game, setGame] = useState(start.game)
  const [asksGame, setAsksGame] = useState(start.openGamePicker)
  const [place, setPlace] = useState(start.place)
  const liveRevision = useCollectionRevision()
  const nameIndex = useCardNameIndex(game, deviceId, true)
  const sync = useCatalogSync(game, true)
  const jaCatalogGame = localizedCatalogGame(game, "ja")
  const jaSync = useCatalogSync(jaCatalogGame, false)
  const { choice: otherStores } = useOtherStores()
  const priceVersionKey =
    jaCatalogGame === game
      ? `${game}:${otherStores}:${sync.version}`
      : `${game}:${otherStores}:${sync.version}:${jaSync.version}`
  const lastPriceKey = useRef(priceVersionKey)

  const saved = useRef(createScanSession())
  const removedSaved = useRef(new Map<number, RemovedScannedCopy>())
  const checked = useRef(new Map<number, CheckedCopy>())
  const removedChecked = useRef(new Map<number, CheckedCopy>())
  const [totals, setTotals] = useState<{
    cents: number
    checked: number
    byBinder: ReadonlyMap<string | undefined, number>
  }>(() => ({ cents: 0, checked: 0, byBinder: new Map() }))
  const [savedNote, setSavedNote] = useState<string>()

  // why: another device can delete the place being scanned into; scans then go to Unsorted.
  const into = useMemo(() => {
    void liveRevision
    return listBinders().find(
      (binder) => binder.id === place?.binderId && (!binder.game || binder.game === game),
    )
  }, [liveRevision, place, game])

  const places = useMemo(() => {
    void liveRevision
    return listPlaces(game)
  }, [liveRevision, game])
  const placeIds = useMemo(() => new Set(places.map((binder) => binder.id)), [places])

  // why: counted once per scanning game from the list the view already read; re-listing after every scan slowed the scanner.
  const startingCounts = useMemo(() => {
    const counts = new Map<string | undefined, number>()
    const ids = new Set(listPlaces(game).map((binder) => binder.id))
    for (const { binderId, cards } of collectionTotals([game])) {
      // why: a card in a place another device deleted counts as Unsorted, as the collection shows it.
      const home = binderId && ids.has(binderId) ? binderId : undefined
      counts.set(home, (counts.get(home) ?? 0) + cards)
    }
    return counts
  }, [game])

  function syncTotals() {
    let cents = saved.current.totalCents
    for (const item of checked.current.values()) cents += item.cents
    setTotals({
      cents,
      checked: checked.current.size,
      byBinder: new Map(saved.current.countsByBinder),
    })
  }

  useEffect(() => {
    if (lastPriceKey.current === priceVersionKey) return
    lastPriceKey.current = priceVersionKey
    if (saved.current.items.size > 0) repriceScanSession(saved.current, game, getCollectionEntry)
    for (const item of checked.current.values()) item.cents = scannedCopyCents(game, item.copy)
    syncTotals()
  }, [game, priceVersionKey])

  function cardsIn(binderId: string | undefined) {
    const base = startingCounts.get(binderId) ?? 0
    if (binderId !== undefined) return base + (totals.byBinder.get(binderId) ?? 0)
    let added = totals.byBinder.get(undefined) ?? 0
    for (const [id, count] of totals.byBinder) {
      if (id !== undefined && !placeIds.has(id)) added += count
    }
    return base + added
  }

  function resetSession() {
    resetScanSession(saved.current)
    removedSaved.current.clear()
    checked.current.clear()
    removedChecked.current.clear()
    setSavedNote(undefined)
    syncTotals()
  }

  function recordSaved(scanId: number, entryId: string) {
    const entry = getCollectionEntry(entryId)
    recordScannedItem(saved.current, scanId, {
      entryId,
      binderId: entry?.binderId,
      cents: entry ? unitRetailCents(game, entry) : 0,
    })
  }

  function recordChecked(scanId: number, copy: ScannedCopy) {
    checked.current.set(scanId, { copy, cents: scannedCopyCents(game, copy) })
  }

  function scan(payload: ScannedPrintingPayload) {
    // why: a corrected card stays where the misread one went, even if the destination changed since.
    const replaced = payload.replacesId ?? -1
    const home = removedChecked.current.has(replaced)
      ? undefined
      : (removedSaved.current.get(replaced) ?? (place && { binderId: into?.id }))
    if (home) recordSaved(payload.id, addScannedCopy(game, payload, home.binderId))
    else recordChecked(payload.id, payload)
    storage.set(LAST_GAME_KEY, game)
    setSavedNote(undefined)
    syncTotals()
  }

  function update(scanId: number, change: ScannedPrintingUpdate) {
    const check = checked.current.get(scanId)
    if (check) {
      const { copy } = check
      recordChecked(scanId, {
        ...copy,
        ...change,
        cardId: change.name === copy.name ? copy.cardId : undefined,
        language: change.language ?? copy.language,
        imageUrl: change.imageUrl ?? copy.imageUrl,
      })
    } else {
      const existing = saved.current.items.get(scanId)
      const entryId = existing && changeScannedCopy(game, existing.entryId, change)
      if (!entryId) return false
      recordSaved(scanId, entryId)
    }
    syncTotals()
    return true
  }

  function remove(_name: string, scanId?: number) {
    if (scanId === undefined) return
    const check = checked.current.get(scanId)
    const existing = saved.current.items.get(scanId)
    if (check) {
      checked.current.delete(scanId)
      removedChecked.current.set(scanId, check)
    } else if (existing) {
      const snapshot = removeScannedCopy(existing.entryId)
      removeScannedItem(saved.current, scanId)
      if (snapshot) removedSaved.current.set(scanId, snapshot)
    }
    syncTotals()
  }

  function restore(scanId: number) {
    const check = removedChecked.current.get(scanId)
    const snapshot = removedSaved.current.get(scanId)
    if (check) {
      removedChecked.current.delete(scanId)
      recordChecked(scanId, check.copy)
    } else if (snapshot) {
      removedSaved.current.delete(scanId)
      recordSaved(scanId, restoreScannedCopy(snapshot))
    } else return false
    syncTotals()
    return true
  }

  const placeName = into?.name ?? translate("decks:collection.unsorted")

  function saveChecked() {
    const count = checked.current.size
    localCardDb.transaction(() => {
      for (const [scanId, { copy }] of checked.current) {
        recordSaved(scanId, addScannedCopy(game, copy, into?.id))
      }
    })
    checked.current.clear()
    setSavedNote(translate("decks:collection.savedChecked", { count, place: placeName }))
    syncTotals()
  }

  return (
    <CardScanner
      game={game}
      openGamePicker={asksGame}
      onGameChange={(next) => {
        resetSession()
        setGame(next)
        setAsksGame(false)
        onGameChange?.(next)
      }}
      nameIndex={nameIndex}
      singleton={false}
      copiesInDeck={() => 0}
      addCards={async (names) => names.map(() => ({}))}
      removeCard={remove}
      restoreCard={restore}
      onScanPrinting={scan}
      onUpdatePrinting={update}
      scanTokens
      canLookFor
      editsLanguage
      priceCheck={!place}
      sessionTotalCents={totals.cents}
      initialSetLock={into?.defaultSetCode}
      into={{
        title: place
          ? translate("decks:collection.scanInto", { place: placeName })
          : translate("decks:collection.priceCheckTitle"),
        label: place ? placeName : translate("decks:collection.notSaving"),
        options: [
          {
            id: "into-price-check",
            label: translate("decks:collection.priceCheck"),
            detail: translate("decks:collection.priceCheckDetail"),
            selected: !place,
            onPress: () => setPlace(undefined),
          },
          ...placeActions(places, cardsIn, "into", (binderId) => setPlace({ binderId })).map(
            (option) => ({
              ...option,
              selected: Boolean(place) && option.id === `into-${into?.id ?? "unsorted"}`,
            }),
          ),
        ],
        save: totals.checked
          ? {
              label: translate("decks:collection.saveChecked", {
                count: totals.checked,
                place: placeName,
              }),
              onPress: saveChecked,
            }
          : undefined,
        note: savedNote,
      }}
      onClose={onClose}
    />
  )
}
