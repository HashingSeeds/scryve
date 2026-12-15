import type {
  CatalogDb,
  CatalogPrice,
  CatalogPrinting,
  CatalogStoreCondition,
} from "./catalogDbTypes"

// why: web keeps catalog printings and daily prices in memory (repopulated via HTTP ETag cache) instead of localStorage or COOP/COEP-gated SQLite WASM.
const metaMap = new Map<string, string>()
const printingsByKey = new Map<string, CatalogPrinting>()
const printingsBySetNum = new Map<string, CatalogPrinting>()
const printingsBySetNormNum = new Map<string, CatalogPrinting>()
const printingsBySetPlainNum = new Map<string, CatalogPrinting>()
const printingsBySetNumAll = new Map<string, CatalogPrinting[]>()
const printingsBySetNormNumAll = new Map<string, CatalogPrinting[]>()
const printingsByRatio = new Map<string, CatalogPrinting[]>()
const printingsByName = new Map<string, CatalogPrinting[]>()
const printingsByCardId = new Map<string, CatalogPrinting[]>()
const printingsBySet = new Map<string, CatalogPrinting[]>()
const pricesByPrinting = new Map<string, CatalogPrice[]>()
const storeConditionsByPrinting = new Map<string, CatalogStoreCondition[]>()

function normalizeCollectorNumber(value: string) {
  const numerator = value.trim().toLowerCase().split("/")[0] ?? ""
  return numerator.replace(/^0+/, "") || "0"
}

function normalizeCollectorNumberPlain(value: string) {
  return normalizeCollectorNumber(value).replace("★", "") || "0"
}

function collectorRatioKey(game: string, collectorNumber: string): string | undefined {
  const parts = collectorNumber.trim().toLowerCase().split("/")
  if (parts.length !== 2) return undefined
  const num = parts[0].replace(/^0+/, "") || "0"
  const den = parts[1].replace(/^0+/, "") || "0"
  return `${game}\u0000${num}/${den}`
}

function printingKey(game: string, printingId: string) {
  return `${game}\u0000${printingId}`
}

function setNumKey(game: string, setCode: string, collectorNumber: string) {
  return `${game}\u0000${setCode.toLowerCase()}\u0000${collectorNumber.toLowerCase()}`
}

function groupKey(game: string, value: string) {
  return `${game}\u0000${value}`
}

export const catalogDb: CatalogDb = {
  getMeta(key) {
    return metaMap.get(key)
  },

  setMeta(key, value) {
    metaMap.set(key, value)
  },

  replacePrintings(game, rows, version) {
    for (const [key, entry] of printingsByKey) {
      if (entry.game === game) printingsByKey.delete(key)
    }
    for (const [key, entry] of printingsBySetNum) {
      if (entry.game === game) printingsBySetNum.delete(key)
    }
    for (const [key, entry] of printingsBySetNormNum) {
      if (entry.game === game) printingsBySetNormNum.delete(key)
    }
    for (const [key, entry] of printingsBySetPlainNum) {
      if (entry.game === game) printingsBySetPlainNum.delete(key)
    }
    for (const key of printingsBySetNumAll.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsBySetNumAll.delete(key)
    }
    for (const key of printingsBySetNormNumAll.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsBySetNormNumAll.delete(key)
    }
    for (const key of printingsByRatio.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsByRatio.delete(key)
    }
    for (const key of printingsByName.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsByName.delete(key)
    }
    for (const key of printingsByCardId.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsByCardId.delete(key)
    }
    for (const key of printingsBySet.keys()) {
      if (key.startsWith(`${game}\u0000`)) printingsBySet.delete(key)
    }
    for (const row of rows) {
      const normalized: CatalogPrinting = {
        ...row,
        setCode: row.setCode.toLowerCase(),
        collectorNumber: row.collectorNumber.toLowerCase(),
      }
      printingsByKey.set(printingKey(game, normalized.printingId), normalized)
      const exactKey = setNumKey(game, normalized.setCode, normalized.collectorNumber)
      printingsBySetNum.set(exactKey, normalized)
      const exactAll = printingsBySetNumAll.get(exactKey) ?? []
      exactAll.push(normalized)
      printingsBySetNumAll.set(exactKey, exactAll)
      const normKey = setNumKey(
        game,
        normalized.setCode,
        normalizeCollectorNumber(normalized.collectorNumber),
      )
      if (!printingsBySetNormNum.has(normKey)) {
        printingsBySetNormNum.set(normKey, normalized)
      }
      const plainKey = setNumKey(
        game,
        normalized.setCode,
        normalizeCollectorNumberPlain(normalized.collectorNumber),
      )
      if (!printingsBySetPlainNum.has(plainKey)) {
        printingsBySetPlainNum.set(plainKey, normalized)
      }
      const normAll = printingsBySetNormNumAll.get(normKey) ?? []
      normAll.push(normalized)
      printingsBySetNormNumAll.set(normKey, normAll)
      const ratioKey = collectorRatioKey(game, normalized.collectorNumber)
      if (ratioKey) {
        const byRatio = printingsByRatio.get(ratioKey) ?? []
        byRatio.push(normalized)
        printingsByRatio.set(ratioKey, byRatio)
      }
      const byName = printingsByName.get(groupKey(game, normalized.nameNormalized)) ?? []
      byName.push(normalized)
      printingsByName.set(groupKey(game, normalized.nameNormalized), byName)
      const byCard = printingsByCardId.get(groupKey(game, normalized.cardId)) ?? []
      byCard.push(normalized)
      printingsByCardId.set(groupKey(game, normalized.cardId), byCard)
      const bySet = printingsBySet.get(groupKey(game, normalized.setCode)) ?? []
      bySet.push(normalized)
      printingsBySet.set(groupKey(game, normalized.setCode), bySet)
    }
    metaMap.set(`printings:${game}:version`, version)
  },

  replacePrices(game, rows) {
    for (const key of pricesByPrinting.keys()) {
      if (key.startsWith(`${game}\u0000`)) pricesByPrinting.delete(key)
    }
    for (const row of rows) {
      const key = printingKey(game, row.printingId)
      const list = pricesByPrinting.get(key) ?? []
      list.push(row)
      pricesByPrinting.set(key, list)
    }
  },

  replaceStoreConditions(game, rows) {
    for (const key of storeConditionsByPrinting.keys()) {
      if (key.startsWith(`${game}\u0000`)) storeConditionsByPrinting.delete(key)
    }
    for (const row of rows) {
      const key = printingKey(game, row.printingId)
      const list = storeConditionsByPrinting.get(key) ?? []
      list.push(row)
      storeConditionsByPrinting.set(key, list)
    }
  },

  async replacePrintingsAsync(game, rows, version) {
    this.replacePrintings(game, rows, version)
  },

  async replacePricesAsync(game, rows) {
    this.replacePrices(game, rows)
  },

  async replaceStoreConditionsAsync(game, rows) {
    this.replaceStoreConditions(game, rows)
  },

  getPrinting(game, printingId) {
    return printingsByKey.get(printingKey(game, printingId))
  },

  getPrintingsBatch(game, printingIds) {
    const result = new Map<string, CatalogPrinting>()
    for (const id of printingIds) {
      const printing = printingsByKey.get(printingKey(game, id))
      if (printing) result.set(id, printing)
    }
    return result
  },

  findPrintingBySetNumber(game, setCode, collectorNumber) {
    const direct = printingsBySetNum.get(setNumKey(game, setCode.trim(), collectorNumber.trim()))
    if (direct) return direct
    const normalized = printingsBySetNormNum.get(
      setNumKey(game, setCode.trim(), normalizeCollectorNumber(collectorNumber)),
    )
    if (normalized) return normalized
    return printingsBySetPlainNum.get(
      setNumKey(game, setCode.trim(), normalizeCollectorNumberPlain(collectorNumber)),
    )
  },

  findPrintingsBySetNumber(game, setCode, collectorNumber) {
    const direct = printingsBySetNumAll.get(setNumKey(game, setCode.trim(), collectorNumber.trim()))
    if (direct && direct.length > 0) return direct
    return (
      printingsBySetNormNumAll.get(
        setNumKey(game, setCode.trim(), normalizeCollectorNumber(collectorNumber)),
      ) ?? []
    )
  },

  findPrintingsByCollectorRatio(game, numerator, denominator) {
    const ratioKey = collectorRatioKey(game, `${numerator}/${denominator}`)
    return ratioKey ? (printingsByRatio.get(ratioKey) ?? []) : []
  },

  findPrintingsByName(game, nameNormalized) {
    return printingsByName.get(groupKey(game, nameNormalized)) ?? []
  },

  findPrintingsByNamesBatch(game, namesNormalized) {
    const result = new Map<string, CatalogPrinting[]>()
    for (const name of namesNormalized) {
      const list = printingsByName.get(groupKey(game, name))
      if (list && list.length > 0) result.set(name, list)
    }
    return result
  },

  findPrintingsByCardId(game, cardId) {
    return printingsByCardId.get(groupKey(game, cardId)) ?? []
  },

  findPrintingsBySet(game, setCode) {
    // why: the same first-printing order as the native query, so both platforms claim the same row.
    return [...(printingsBySet.get(groupKey(game, setCode.trim().toLowerCase())) ?? [])].sort(
      (a, b) =>
        a.collectorNumber.length - b.collectorNumber.length ||
        (a.collectorNumber === b.collectorNumber
          ? 0
          : a.collectorNumber < b.collectorNumber
            ? -1
            : 1),
    )
  },

  findPrintingsByCardIdsBatch(game, cardIds) {
    const result = new Map<string, CatalogPrinting[]>()
    for (const cardId of cardIds) {
      const list = printingsByCardId.get(groupKey(game, cardId))
      if (list && list.length > 0) result.set(cardId, list)
    }
    return result
  },

  listPrintingNames(game) {
    const names = new Set<string>()
    for (const entry of printingsByKey.values()) {
      if (entry.game === game) names.add(entry.name)
    }
    return [...names]
  },

  getPricesForPrinting(game, printingId) {
    return pricesByPrinting.get(printingKey(game, printingId)) ?? []
  },

  getPricesBatch(game, printingIds) {
    const result = new Map<string, CatalogPrice[]>()
    for (const id of printingIds) {
      const list = pricesByPrinting.get(printingKey(game, id))
      if (list) result.set(id, list)
    }
    return result
  },

  getStoreConditionsForPrinting(game, printingId) {
    return storeConditionsByPrinting.get(printingKey(game, printingId)) ?? []
  },

  getStoreConditionsBatch(game, printingIds) {
    const result = new Map<string, CatalogStoreCondition[]>()
    for (const id of printingIds) {
      const list = storeConditionsByPrinting.get(printingKey(game, id))
      if (list) result.set(id, list)
    }
    return result
  },

  hasPrintings(game) {
    for (const entry of printingsByKey.values()) {
      if (entry.game === game) return true
    }
    return false
  },

  hasPrices(game) {
    for (const key of pricesByPrinting.keys()) {
      if (key.startsWith(`${game}\u0000`)) return true
    }
    return false
  },

  // why: web never shows the rules sheet (RULES_TEXT_IN_APP), so it keeps no offline cards or bulk rulings.
  async replaceLocalCardsAsync() {},
  getLocalCard: () => undefined,
  findLocalCardByName: () => undefined,
  findLocalCardsByNames: () => [],
  findLocalCardsByNamePrefix: () => [],
  searchLocalCards: () => [],
  async replaceCardRulingsAsync() {},
  getCardRulings: () => undefined,
  hasCardRulings: () => false,

  clearAll() {
    metaMap.clear()
    printingsByKey.clear()
    printingsBySetNum.clear()
    printingsBySetNormNum.clear()
    printingsBySetPlainNum.clear()
    printingsBySetNumAll.clear()
    printingsBySetNormNumAll.clear()
    printingsByRatio.clear()
    printingsByName.clear()
    printingsByCardId.clear()
    printingsBySet.clear()
    pricesByPrinting.clear()
    storeConditionsByPrinting.clear()
  },
}
