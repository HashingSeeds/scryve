import { Paths } from "expo-file-system"
import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite"

import type {
  CatalogDb,
  CatalogPrice,
  CatalogPrinting,
  CatalogSet,
  CatalogStoreCondition,
  LocalCardFacetRow,
} from "./catalogDbTypes"
import { tokenPrintedName } from "../../convex/lib/cardPricing"
import { decodeCardRulingsEntry } from "../../convex/lib/cardRulings"
import type { LocalCard } from "../../convex/lib/localCards"

const CATALOG_DB_NAME = "scryve-catalog.db"
const SCHEMA_VERSION = 13
const ASYNC_IMPORT_BATCH_SIZE = 2000
const PRINTING_MULTI_INSERT_ROWS = 60
const PRICE_MULTI_INSERT_ROWS = 100
const STORE_CONDITION_MULTI_INSERT_ROWS = 100
const LOCAL_CARD_MULTI_INSERT_ROWS = 200
const CARD_RULINGS_MULTI_INSERT_ROWS = 200

let cachedDb: SQLiteDatabase | undefined

function cacheDirectory(): string | undefined {
  try {
    const uri = Paths.cache?.uri
    if (!uri) return undefined
    return uri.startsWith("file://") ? decodeURIComponent(uri.slice("file://".length)) : uri
  } catch {
    return undefined
  }
}

function openCatalogNativeDb(): SQLiteDatabase {
  if (cachedDb) return cachedDb
  const db = openDatabaseSync(CATALOG_DB_NAME, undefined, cacheDirectory())
  db.execSync(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -4000; PRAGMA temp_store = FILE;",
  )
  const versionRow = db.getFirstSync<{ user_version: number }>("PRAGMA user_version")
  if ((versionRow?.user_version ?? 0) < SCHEMA_VERSION) {
    db.withTransactionSync(() => {
      db.execSync(`
        CREATE TABLE IF NOT EXISTS catalog_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS printings (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          name TEXT NOT NULL,
          name_normalized TEXT NOT NULL,
          set_code TEXT NOT NULL,
          set_name TEXT,
          collector_number TEXT NOT NULL,
          rarity TEXT,
          finishes TEXT NOT NULL,
          tcgplayer_id INTEGER,
          image_url TEXT,
          small_image_url TEXT,
          artist TEXT,
          variant TEXT,
          art_hash TEXT,
          face_signature TEXT,
          PRIMARY KEY (game, printing_id)
        );
        CREATE INDEX IF NOT EXISTS idx_printings_set_num
          ON printings (game, set_code, collector_number);
        -- why: lookups sort by set and number; without those columns here SQLite walks idx_printings_set_num over every printing instead.
        DROP INDEX IF EXISTS idx_printings_card;
        DROP INDEX IF EXISTS idx_printings_name;
        CREATE INDEX IF NOT EXISTS idx_printings_card_order
          ON printings (game, card_id, set_code, collector_number);
        CREATE INDEX IF NOT EXISTS idx_printings_name_order
          ON printings (game, name_normalized, set_code, collector_number);
        CREATE INDEX IF NOT EXISTS idx_printings_collector_num
          ON printings (game, collector_number COLLATE NOCASE);
        CREATE TABLE IF NOT EXISTS prices (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          finish TEXT NOT NULL,
          source TEXT NOT NULL,
          currency TEXT NOT NULL,
          retail_cents INTEGER,
          buylist_cents INTEGER,
          updated_at TEXT NOT NULL,
          stock_qty INTEGER,
          PRIMARY KEY (game, printing_id, finish, source)
        );
        CREATE TABLE IF NOT EXISTS store_conditions (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          store TEXT NOT NULL,
          nm_cents INTEGER,
          nm_qty INTEGER,
          lp_cents INTEGER,
          lp_qty INTEGER,
          any_cents INTEGER,
          any_qty INTEGER,
          PRIMARY KEY (game, printing_id, store)
        );
        DROP INDEX IF EXISTS idx_prices_printing;
        CREATE TABLE IF NOT EXISTS local_cards (
          game TEXT NOT NULL,
          card_id TEXT NOT NULL,
          name_key TEXT NOT NULL,
          rank INTEGER,
          json TEXT NOT NULL,
          PRIMARY KEY (game, card_id)
        );
        CREATE INDEX IF NOT EXISTS idx_local_cards_name ON local_cards (game, name_key);
        CREATE TABLE IF NOT EXISTS card_rulings (
          game TEXT NOT NULL,
          oracle_id TEXT NOT NULL,
          json TEXT NOT NULL,
          PRIMARY KEY (game, oracle_id)
        );
        DROP TABLE IF EXISTS printings_staging;
        DROP TABLE IF EXISTS prices_staging;
        DROP TABLE IF EXISTS store_conditions_staging;
        DROP TABLE IF EXISTS local_cards_staging;
        DROP TABLE IF EXISTS card_rulings_staging;
        CREATE TABLE local_cards_staging (
          game TEXT NOT NULL,
          card_id TEXT NOT NULL,
          name_key TEXT NOT NULL,
          rank INTEGER,
          json TEXT NOT NULL
        );
        CREATE TABLE card_rulings_staging (
          game TEXT NOT NULL,
          oracle_id TEXT NOT NULL,
          json TEXT NOT NULL
        );
        CREATE TABLE printings_staging (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          name TEXT NOT NULL,
          name_normalized TEXT NOT NULL,
          set_code TEXT NOT NULL,
          set_name TEXT,
          collector_number TEXT NOT NULL,
          rarity TEXT,
          finishes TEXT NOT NULL,
          tcgplayer_id INTEGER,
          image_url TEXT,
          small_image_url TEXT,
          artist TEXT,
          variant TEXT,
          art_hash TEXT,
          face_signature TEXT
        );
        CREATE TABLE prices_staging (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          finish TEXT NOT NULL,
          source TEXT NOT NULL,
          currency TEXT NOT NULL,
          retail_cents INTEGER,
          buylist_cents INTEGER,
          updated_at TEXT NOT NULL,
          stock_qty INTEGER
        );
        CREATE TABLE store_conditions_staging (
          game TEXT NOT NULL,
          printing_id TEXT NOT NULL,
          store TEXT NOT NULL,
          nm_cents INTEGER,
          nm_qty INTEGER,
          lp_cents INTEGER,
          lp_qty INTEGER,
          any_cents INTEGER,
          any_qty INTEGER
        );
      `)
      const printingColumns = db.getAllSync<{ name: string }>("PRAGMA table_info(printings)")
      if (!printingColumns.some((column) => column.name === "artist"))
        db.execSync("ALTER TABLE printings ADD COLUMN artist TEXT")
      if (!printingColumns.some((column) => column.name === "variant"))
        db.execSync("ALTER TABLE printings ADD COLUMN variant TEXT")
      if (!printingColumns.some((column) => column.name === "art_hash"))
        db.execSync("ALTER TABLE printings ADD COLUMN art_hash TEXT")
      if (!printingColumns.some((column) => column.name === "face_signature"))
        db.execSync("ALTER TABLE printings ADD COLUMN face_signature TEXT")
      const priceColumns = db.getAllSync<{ name: string }>("PRAGMA table_info(prices)")
      if (!priceColumns.some((column) => column.name === "stock_qty"))
        db.execSync("ALTER TABLE prices ADD COLUMN stock_qty INTEGER")
      db.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  }
  cachedDb = db
  return db
}

interface RawPrintingRow {
  game: string
  printing_id: string
  card_id: string
  name: string
  name_normalized: string
  set_code: string
  set_name: string | null
  collector_number: string
  rarity: string | null
  finishes: string
  tcgplayer_id: number | null
  image_url: string | null
  small_image_url: string | null
  artist: string | null
  variant: string | null
  art_hash: string | null
  face_signature: string | null
}

interface RawPriceRow {
  game: string
  printing_id: string
  finish: string
  source: string
  currency: "USD" | "EUR"
  retail_cents: number | null
  buylist_cents: number | null
  stock_qty: number | null
  updated_at: string
}

interface RawStoreConditionRow {
  game: string
  printing_id: string
  store: "cardkingdom" | "manapool"
  nm_cents: number | null
  nm_qty: number | null
  lp_cents: number | null
  lp_qty: number | null
  any_cents: number | null
  any_qty: number | null
}

function hydratePrinting(row: RawPrintingRow): CatalogPrinting {
  let finishes: string[] = ["normal"]
  try {
    const parsed: unknown = JSON.parse(row.finishes)
    if (Array.isArray(parsed)) finishes = parsed.filter((v): v is string => typeof v === "string")
  } catch {}
  return {
    game: row.game,
    printingId: row.printing_id,
    cardId: row.card_id,
    name: row.name,
    nameNormalized: row.name_normalized,
    setCode: row.set_code,
    ...(row.set_name ? { setName: row.set_name } : {}),
    collectorNumber: row.collector_number,
    ...(row.rarity ? { rarity: row.rarity } : {}),
    finishes,
    ...(row.tcgplayer_id !== null ? { tcgplayerId: row.tcgplayer_id } : {}),
    ...(row.image_url ? { imageUrl: row.image_url } : {}),
    ...(row.small_image_url ? { smallImageUrl: row.small_image_url } : {}),
    ...(row.artist ? { artist: row.artist } : {}),
    ...(row.variant ? { variant: row.variant } : {}),
    ...(row.art_hash ? { artHash: row.art_hash } : {}),
    ...(row.face_signature ? { faceSignature: row.face_signature } : {}),
  }
}

function hydratePrice(row: RawPriceRow): CatalogPrice {
  return {
    game: row.game,
    printingId: row.printing_id,
    finish: row.finish,
    source: row.source,
    currency: row.currency,
    ...(row.retail_cents !== null ? { retailCents: row.retail_cents } : {}),
    ...(row.buylist_cents !== null ? { buylistCents: row.buylist_cents } : {}),
    ...(row.stock_qty !== null ? { stockQty: row.stock_qty } : {}),
    updatedAt: row.updated_at,
  }
}

function hydrateStoreCondition(row: RawStoreConditionRow): CatalogStoreCondition {
  return {
    game: row.game,
    printingId: row.printing_id,
    store: row.store,
    ...(row.nm_cents !== null ? { nmCents: row.nm_cents } : {}),
    ...(row.nm_qty !== null ? { nmQty: row.nm_qty } : {}),
    ...(row.lp_cents !== null ? { lpCents: row.lp_cents } : {}),
    ...(row.lp_qty !== null ? { lpQty: row.lp_qty } : {}),
    ...(row.any_cents !== null ? { anyCents: row.any_cents } : {}),
    ...(row.any_qty !== null ? { anyQty: row.any_qty } : {}),
  }
}

const LOCAL_CARD_PREFIX_END = "\uffff"
const TYPO_FALLBACK_MIN_LENGTH = 4
const TYPO_CANDIDATE_LIMIT = 500

interface LocalCardSearchRow {
  card_id: string
  name_key: string
  rank: number | null
  json: string
}

function searchWords(nameKey: string) {
  return nameKey.split(" ").filter((word) => word.length > 0)
}

function prefixEnd(key: string) {
  // why: name keys are ASCII, so U+FFFF sorts after every name that starts with the key.
  return `${key}${LOCAL_CARD_PREFIX_END}`
}

function wordStartSql(count: number) {
  return Array.from(
    { length: count },
    () => "((name_key >= ? AND name_key < ?) OR instr(' ' || name_key, ?) > 0)",
  )
}

function wordStartParams(word: string) {
  return [word, prefixEnd(word), ` ${word}`]
}

function damerauAtMostOne(a: string, b: string): 0 | 1 | null {
  if (a === b) return 0
  const aLen = a.length
  const bLen = b.length
  if (Math.abs(aLen - bLen) > 1) return null
  if (aLen === bLen) {
    for (let i = 0; i < aLen; i++) {
      if (a[i] === b[i]) continue
      if (
        i + 1 < aLen &&
        a[i] === b[i + 1] &&
        a[i + 1] === b[i] &&
        a.slice(i + 2) === b.slice(i + 2)
      )
        return 1
      return a.slice(i + 1) === b.slice(i + 1) ? 1 : null
    }
    return 0
  }
  const [shorter, longer] = aLen < bLen ? [a, b] : [b, a]
  let skipped = false
  let j = 0
  for (let i = 0; i < shorter.length; i++) {
    if (shorter[i] === longer[j]) {
      j += 1
      continue
    }
    if (skipped) return null
    skipped = true
    j += 1
    if (shorter[i] !== longer[j]) return null
    j += 1
  }
  return 1
}

function bestWordEdit(queryWord: string, cardWords: readonly string[]): 0 | 1 | null {
  let foundOne: 1 | null = null
  const allowFuzzy = queryWord.length >= TYPO_FALLBACK_MIN_LENGTH
  for (const cardWord of cardWords) {
    if (cardWord.startsWith(queryWord)) return 0
    if (!allowFuzzy) continue
    const full = damerauAtMostOne(queryWord, cardWord)
    if (full === 0) return 0
    if (full === 1) foundOne = 1
    else if (cardWord.length > queryWord.length) {
      const sameLen = damerauAtMostOne(queryWord, cardWord.slice(0, queryWord.length))
      if (sameLen === 0) return 0
      if (sameLen === 1) foundOne = 1
      else if (
        queryWord.length >= 5 &&
        cardWord[0] === queryWord[0] &&
        damerauAtMostOne(queryWord, cardWord.slice(0, queryWord.length + 1)) === 1
      )
        foundOne = 1
    }
  }
  return foundOne
}

function typoQuality(query: string, queryWords: readonly string[], nameKey: string): number | null {
  const whole = damerauAtMostOne(query, nameKey)
  if (whole !== null) return whole
  const cardWords = searchWords(nameKey)
  let edits = 0
  for (const word of queryWords) {
    const distance = bestWordEdit(word, cardWords)
    if (distance === null) return null
    edits += distance
  }
  return 10 + edits
}

function compareSearchRank(
  a: { rank: number | null; name_key: string },
  b: { rank: number | null; name_key: string },
) {
  const aNull = a.rank == null ? 1 : 0
  const bNull = b.rank == null ? 1 : 0
  if (aNull !== bNull) return aNull - bNull
  if (a.rank != null && b.rank != null && a.rank !== b.rank) return a.rank - b.rank
  if (a.name_key < b.name_key) return -1
  if (a.name_key > b.name_key) return 1
  return 0
}

function typoAnchors(word: string) {
  if (word.length < 2) return undefined
  if (word.length < TYPO_FALLBACK_MIN_LENGTH) return { anchors: [word], substring: undefined }
  // why: a 2-char substring matches 10k+ Magic cards and overflows the 500-row candidate cap before unranked staples appear; disjoint 3-char / word-start anchors keep candidates tiny for every 1-edit typo.
  if (word.length >= 7) return { anchors: [word.slice(0, 3)], substring: word.slice(-3) }
  const prefix = word.slice(0, 2)
  const anchors = [prefix]
  if (word.length >= 5) {
    if (word.length === 5) {
      const skipSecond = `${word[0]}${word[2]}`
      if (skipSecond !== prefix) anchors.push(skipSecond)
    }
    return { anchors, substring: word.slice(-3) }
  }
  const swapped = `${prefix[1]}${prefix[0]}`
  const rest = word.slice(1, 3)
  const skipSecond = `${word[0]}${word[2]}`
  for (const extra of [swapped, rest, skipSecond]) if (!anchors.includes(extra)) anchors.push(extra)
  return { anchors, substring: word.slice(1) }
}

function typoCandidateClause(words: readonly string[]) {
  const groups: string[] = []
  const params: string[] = []
  for (const word of words) {
    const spec = typoAnchors(word)
    if (!spec) continue
    const parts = wordStartSql(spec.anchors.length)
    params.push(...spec.anchors.flatMap(wordStartParams))
    if (spec.substring) {
      parts.push("instr(name_key, ?) > 0")
      params.push(spec.substring)
    }
    groups.push(`(${parts.join(" OR ")})`)
  }
  if (groups.length === 0) return undefined
  return { sql: groups.join(" AND "), params }
}

export function resetCatalogDbConnection() {
  if (cachedDb) {
    try {
      cachedDb.closeSync()
    } catch {}
    cachedDb = undefined
  }
}

export function catalogPricesRevision(game: string): string | undefined {
  return (
    catalogDb.getMeta(`prices:${game}:revision`) ?? (catalogDb.hasPrices(game) ? "0" : undefined)
  )
}

let lastPricesRevision = 0
function stampPrices(db: SQLiteDatabase, game: string) {
  lastPricesRevision = Math.max(lastPricesRevision + 1, Date.now())
  db.runSync("INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)", [
    `prices:${game}:revision`,
    String(lastPricesRevision),
  ])
}

const nativeCatalogDb: CatalogDb = {
  getMeta(key) {
    const row = openCatalogNativeDb().getFirstSync<{ value: string }>(
      "SELECT value FROM catalog_meta WHERE key = ?",
      [key],
    )
    return row?.value
  },

  setMeta(key, value) {
    openCatalogNativeDb().runSync(
      "INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)",
      [key, value],
    )
  },

  replacePrintings(game, rows, version) {
    const db = openCatalogNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM printings WHERE game = ?", [game])
      for (const row of rows) {
        db.runSync(
          `INSERT OR REPLACE INTO printings (
            game, printing_id, card_id, name, name_normalized, set_code, set_name,
            collector_number, rarity, finishes, tcgplayer_id, image_url, small_image_url, artist, variant, art_hash, face_signature
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.game,
            row.printingId,
            row.cardId,
            row.name,
            row.nameNormalized,
            row.setCode.toLowerCase(),
            row.setName ?? null,
            row.collectorNumber.toLowerCase(),
            row.rarity ?? null,
            JSON.stringify(row.finishes),
            row.tcgplayerId ?? null,
            row.imageUrl ?? null,
            row.smallImageUrl ?? null,
            row.artist ?? null,
            row.variant ?? null,
            row.artHash ?? null,
            row.faceSignature ?? null,
          ],
        )
      }
      db.runSync("INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)", [
        `printings:${game}:version`,
        version,
      ])
    })
  },

  replacePrices(game, rows) {
    const db = openCatalogNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM prices WHERE game = ?", [game])
      stampPrices(db, game)
      for (const row of rows) {
        db.runSync(
          `INSERT OR REPLACE INTO prices (
            game, printing_id, finish, source, currency, retail_cents, buylist_cents, stock_qty, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.game,
            row.printingId,
            row.finish,
            row.source,
            row.currency,
            row.retailCents ?? null,
            row.buylistCents ?? null,
            row.stockQty ?? null,
            row.updatedAt,
          ],
        )
      }
    })
  },

  replaceStoreConditions(game, rows) {
    const db = openCatalogNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM store_conditions WHERE game = ?", [game])
      for (const row of rows) {
        db.runSync(
          `INSERT OR REPLACE INTO store_conditions (
            game, printing_id, store, nm_cents, nm_qty, lp_cents, lp_qty, any_cents, any_qty
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.game,
            row.printingId,
            row.store,
            row.nmCents ?? null,
            row.nmQty ?? null,
            row.lpCents ?? null,
            row.lpQty ?? null,
            row.anyCents ?? null,
            row.anyQty ?? null,
          ],
        )
      }
    })
  },

  async replacePrintingsAsync(game, rows, version) {
    const db = openCatalogNativeDb()
    await db.runAsync("DELETE FROM printings_staging WHERE game = ?", [game])
    for (let offset = 0; offset < rows.length; offset += ASYNC_IMPORT_BATCH_SIZE) {
      const chunk = rows.slice(offset, offset + ASYNC_IMPORT_BATCH_SIZE)
      await db.withTransactionAsync(async () => {
        for (let i = 0; i < chunk.length; i += PRINTING_MULTI_INSERT_ROWS) {
          const slice = chunk.slice(i, i + PRINTING_MULTI_INSERT_ROWS)
          const placeholders = slice.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").join(",")
          const params: (string | number | null)[] = []
          for (const row of slice) {
            params.push(
              row.game,
              row.printingId,
              row.cardId,
              row.name,
              row.nameNormalized,
              row.setCode.toLowerCase(),
              row.setName ?? null,
              row.collectorNumber.toLowerCase(),
              row.rarity ?? null,
              JSON.stringify(row.finishes),
              row.tcgplayerId ?? null,
              row.imageUrl ?? null,
              row.smallImageUrl ?? null,
              row.artist ?? null,
              row.variant ?? null,
              row.artHash ?? null,
              row.faceSignature ?? null,
            )
          }
          await db.runAsync(
            `INSERT INTO printings_staging (
              game, printing_id, card_id, name, name_normalized, set_code, set_name,
              collector_number, rarity, finishes, tcgplayer_id, image_url, small_image_url, artist, variant, art_hash, face_signature
            ) VALUES ${placeholders}`,
            params,
          )
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM printings WHERE game = ?", [game])
      db.runSync(
        "INSERT OR REPLACE INTO printings SELECT * FROM printings_staging WHERE game = ?",
        [game],
      )
      db.runSync("DELETE FROM printings_staging WHERE game = ?", [game])
      db.runSync("INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)", [
        `printings:${game}:version`,
        version,
      ])
    })
    try {
      db.execSync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;")
    } catch {}
  },

  async replacePricesAsync(game, rows) {
    const db = openCatalogNativeDb()
    await db.runAsync("DELETE FROM prices_staging WHERE game = ?", [game])
    for (let offset = 0; offset < rows.length; offset += ASYNC_IMPORT_BATCH_SIZE) {
      const chunk = rows.slice(offset, offset + ASYNC_IMPORT_BATCH_SIZE)
      await db.withTransactionAsync(async () => {
        for (let i = 0; i < chunk.length; i += PRICE_MULTI_INSERT_ROWS) {
          const slice = chunk.slice(i, i + PRICE_MULTI_INSERT_ROWS)
          const placeholders = slice.map(() => "(?,?,?,?,?,?,?,?,?)").join(",")
          const params: (string | number | null)[] = []
          for (const row of slice) {
            params.push(
              row.game,
              row.printingId,
              row.finish,
              row.source,
              row.currency,
              row.retailCents ?? null,
              row.buylistCents ?? null,
              row.stockQty ?? null,
              row.updatedAt,
            )
          }
          await db.runAsync(
            `INSERT INTO prices_staging (
              game, printing_id, finish, source, currency, retail_cents, buylist_cents, stock_qty, updated_at
            ) VALUES ${placeholders}`,
            params,
          )
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM prices WHERE game = ?", [game])
      stampPrices(db, game)
      db.runSync(
        `INSERT OR REPLACE INTO prices (
          game, printing_id, finish, source, currency, retail_cents, buylist_cents, updated_at, stock_qty
        ) SELECT game, printing_id, finish, source, currency, retail_cents, buylist_cents, updated_at, stock_qty
          FROM prices_staging WHERE game = ?`,
        [game],
      )
      db.runSync("DELETE FROM prices_staging WHERE game = ?", [game])
    })
    try {
      db.execSync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;")
    } catch {}
  },

  async replaceStoreConditionsAsync(game, rows) {
    const db = openCatalogNativeDb()
    await db.runAsync("DELETE FROM store_conditions_staging WHERE game = ?", [game])
    for (let offset = 0; offset < rows.length; offset += ASYNC_IMPORT_BATCH_SIZE) {
      const chunk = rows.slice(offset, offset + ASYNC_IMPORT_BATCH_SIZE)
      await db.withTransactionAsync(async () => {
        for (let i = 0; i < chunk.length; i += STORE_CONDITION_MULTI_INSERT_ROWS) {
          const slice = chunk.slice(i, i + STORE_CONDITION_MULTI_INSERT_ROWS)
          const placeholders = slice.map(() => "(?,?,?,?,?,?,?,?,?)").join(",")
          const params: (string | number | null)[] = []
          for (const row of slice) {
            params.push(
              row.game,
              row.printingId,
              row.store,
              row.nmCents ?? null,
              row.nmQty ?? null,
              row.lpCents ?? null,
              row.lpQty ?? null,
              row.anyCents ?? null,
              row.anyQty ?? null,
            )
          }
          await db.runAsync(
            `INSERT INTO store_conditions_staging (
              game, printing_id, store, nm_cents, nm_qty, lp_cents, lp_qty, any_cents, any_qty
            ) VALUES ${placeholders}`,
            params,
          )
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM store_conditions WHERE game = ?", [game])
      db.runSync(
        `INSERT OR REPLACE INTO store_conditions (
          game, printing_id, store, nm_cents, nm_qty, lp_cents, lp_qty, any_cents, any_qty
        ) SELECT game, printing_id, store, nm_cents, nm_qty, lp_cents, lp_qty, any_cents, any_qty
          FROM store_conditions_staging WHERE game = ?`,
        [game],
      )
      db.runSync("DELETE FROM store_conditions_staging WHERE game = ?", [game])
    })
    try {
      db.execSync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;")
    } catch {}
  },

  getPrinting(game, printingId) {
    const row = openCatalogNativeDb().getFirstSync<RawPrintingRow>(
      "SELECT * FROM printings WHERE game = ? AND printing_id = ?",
      [game, printingId],
    )
    return row ? hydratePrinting(row) : undefined
  },

  getPrintingsBatch(game, printingIds) {
    const result = new Map<string, CatalogPrinting>()
    const unique = [...new Set(printingIds)]
    if (unique.length === 0) return result
    const db = openCatalogNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<RawPrintingRow>(
        `SELECT * FROM printings WHERE game = ? AND printing_id IN (${placeholders})`,
        [game, ...slice],
      )
      for (const row of rows) {
        result.set(row.printing_id, hydratePrinting(row))
      }
    }
    return result
  },

  findPrintingBySetNumber(game, setCode, collectorNumber) {
    const normalizedSet = setCode.trim().toLowerCase()
    const rawNumber = collectorNumber.trim().toLowerCase()
    const numeratorWithStar = rawNumber.split("/")[0]?.replace(/^0+/, "") || "0"
    const numeratorPlain = numeratorWithStar.replace("★", "") || "0"
    const db = openCatalogNativeDb()
    const exact = db.getFirstSync<RawPrintingRow>(
      "SELECT * FROM printings WHERE game = ? AND set_code = ? AND collector_number = ?",
      [game, normalizedSet, rawNumber],
    )
    if (exact) return hydratePrinting(exact)
    const normalized = db.getFirstSync<RawPrintingRow>(
      `SELECT * FROM printings WHERE game = ? AND set_code = ? AND (
        LOWER(collector_number) = ? OR
        COALESCE(NULLIF(LTRIM(
          LOWER(CASE WHEN INSTR(collector_number, '/') > 0
            THEN SUBSTR(collector_number, 1, INSTR(collector_number, '/') - 1)
            ELSE collector_number
          END),
          '0'), ''), '0') = ?
      )`,
      [game, normalizedSet, rawNumber, numeratorWithStar],
    )
    if (normalized) return hydratePrinting(normalized)
    const fallback = db.getFirstSync<RawPrintingRow>(
      `SELECT * FROM printings WHERE game = ? AND set_code = ? AND
        COALESCE(NULLIF(LTRIM(
          REPLACE(
            LOWER(CASE WHEN INSTR(collector_number, '/') > 0
              THEN SUBSTR(collector_number, 1, INSTR(collector_number, '/') - 1)
              ELSE collector_number
            END),
            '★', ''
          ),
          '0'), ''), '0') = ?`,
      [game, normalizedSet, numeratorPlain],
    )
    return fallback ? hydratePrinting(fallback) : undefined
  },

  findPrintingsByCollectorRatio(game, numerator, denominator) {
    const normNum = numerator.trim().toLowerCase().replace(/^0+/, "") || "0"
    const normDen = denominator.trim().toLowerCase().replace(/^0+/, "") || "0"
    const numVariants = /^\d+$/.test(normNum)
      ? [...new Set([normNum, normNum.padStart(2, "0"), normNum.padStart(3, "0")])]
      : [normNum]
    const denVariants = /^\d+$/.test(normDen)
      ? [...new Set([normDen, normDen.padStart(2, "0"), normDen.padStart(3, "0")])]
      : [normDen]
    const candidates: string[] = []
    for (const num of numVariants) {
      for (const den of denVariants) candidates.push(`${num}/${den}`)
    }
    const placeholders = candidates.map(() => "?").join(",")
    return openCatalogNativeDb()
      .getAllSync<RawPrintingRow>(
        `SELECT * FROM printings WHERE game = ? AND collector_number COLLATE NOCASE IN (${placeholders}) ORDER BY set_code ASC`,
        [game, ...candidates],
      )
      .map(hydratePrinting)
  },

  findPrintingsByName(game, nameNormalized) {
    return openCatalogNativeDb()
      .getAllSync<RawPrintingRow>(
        "SELECT * FROM printings WHERE game = ? AND name_normalized = ? ORDER BY set_code ASC, collector_number ASC",
        [game, nameNormalized],
      )
      .map(hydratePrinting)
  },

  findPrintingsByNamesBatch(game, namesNormalized) {
    const result = new Map<string, CatalogPrinting[]>()
    const unique = [...new Set(namesNormalized)]
    if (unique.length === 0) return result
    const db = openCatalogNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<RawPrintingRow>(
        `SELECT * FROM printings WHERE game = ? AND name_normalized IN (${placeholders}) ORDER BY set_code ASC, collector_number ASC`,
        [game, ...slice],
      )
      for (const row of rows) {
        const list = result.get(row.name_normalized) ?? []
        list.push(hydratePrinting(row))
        result.set(row.name_normalized, list)
      }
    }
    return result
  },

  findPrintingsByCardId(game, cardId) {
    return openCatalogNativeDb()
      .getAllSync<RawPrintingRow>(
        "SELECT * FROM printings WHERE game = ? AND card_id = ? ORDER BY set_code ASC, collector_number ASC",
        [game, cardId],
      )
      .map(hydratePrinting)
  },

  findPrintingsByCollectorNumber(game, collectorNumber) {
    return openCatalogNativeDb()
      .getAllSync<RawPrintingRow>(
        "SELECT * FROM printings WHERE game = ? AND collector_number = ? ORDER BY set_code ASC, collector_number ASC",
        [game, collectorNumber.trim().toLowerCase()],
      )
      .map(hydratePrinting)
  },

  findPrintingsBySet(game, setCode) {
    return openCatalogNativeDb()
      .getAllSync<RawPrintingRow>(
        "SELECT * FROM printings WHERE game = ? AND set_code = ? ORDER BY LENGTH(collector_number) ASC, collector_number ASC",
        [game, setCode.trim().toLowerCase()],
      )
      .map(hydratePrinting)
  },

  hasPrintingsInSet(game, setCode) {
    return Boolean(
      openCatalogNativeDb().getFirstSync<{ present: number }>(
        "SELECT 1 AS present FROM printings WHERE game = ? AND set_code = ? LIMIT 1",
        [game, setCode.trim().toLowerCase()],
      ),
    )
  },

  findPrintingsByCardIdsBatch(game, cardIds) {
    const result = new Map<string, CatalogPrinting[]>()
    const unique = [...new Set(cardIds)]
    if (unique.length === 0) return result
    const db = openCatalogNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<RawPrintingRow>(
        `SELECT * FROM printings WHERE game = ? AND card_id IN (${placeholders}) ORDER BY set_code ASC, collector_number ASC`,
        [game, ...slice],
      )
      for (const row of rows) {
        const list = result.get(row.card_id) ?? []
        list.push(hydratePrinting(row))
        result.set(row.card_id, list)
      }
    }
    return result
  },

  listSets(game) {
    return openCatalogNativeDb().getAllSync<CatalogSet>(
      "SELECT set_code AS setCode, MAX(set_name) AS setName, COUNT(*) AS printings FROM printings WHERE game = ? GROUP BY set_code",
      [game],
    )
  },

  listPrintingNames(game) {
    return openCatalogNativeDb()
      .getAllSync<{ name: string }>("SELECT DISTINCT name FROM printings WHERE game = ?", [game])
      .map((row) => row.name)
  },

  listTokenNames(game) {
    return openCatalogNativeDb()
      .getAllSync<{ name: string }>(
        // why: SQLite picks an index without the name, which reads every Magic printing from disk.
        "SELECT DISTINCT name FROM printings INDEXED BY idx_printings_name_order WHERE game = ? AND name_normalized LIKE '%token'",
        [game],
      )
      .flatMap((row) => tokenPrintedName(row.name) ?? [])
  },

  getPricesForPrinting(game, printingId) {
    return openCatalogNativeDb()
      .getAllSync<RawPriceRow>("SELECT * FROM prices WHERE game = ? AND printing_id = ?", [
        game,
        printingId,
      ])
      .map(hydratePrice)
  },

  getPricesBatch(game, printingIds) {
    const result = new Map<string, CatalogPrice[]>()
    const unique = [...new Set(printingIds)]
    if (unique.length === 0) return result
    const db = openCatalogNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<RawPriceRow>(
        `SELECT * FROM prices WHERE game = ? AND printing_id IN (${placeholders})`,
        [game, ...slice],
      )
      for (const row of rows) {
        const list = result.get(row.printing_id) ?? []
        list.push(hydratePrice(row))
        result.set(row.printing_id, list)
      }
    }
    return result
  },

  getStoreConditionsForPrinting(game, printingId) {
    return openCatalogNativeDb()
      .getAllSync<RawStoreConditionRow>(
        "SELECT * FROM store_conditions WHERE game = ? AND printing_id = ?",
        [game, printingId],
      )
      .map(hydrateStoreCondition)
  },

  getStoreConditionsBatch(game, printingIds) {
    const result = new Map<string, CatalogStoreCondition[]>()
    const unique = [...new Set(printingIds)]
    if (unique.length === 0) return result
    const db = openCatalogNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<RawStoreConditionRow>(
        `SELECT * FROM store_conditions WHERE game = ? AND printing_id IN (${placeholders})`,
        [game, ...slice],
      )
      for (const row of rows) {
        const list = result.get(row.printing_id) ?? []
        list.push(hydrateStoreCondition(row))
        result.set(row.printing_id, list)
      }
    }
    return result
  },

  hasPrintings(game) {
    return Boolean(
      openCatalogNativeDb().getFirstSync("SELECT 1 FROM printings WHERE game = ? LIMIT 1", [game]),
    )
  },

  hasPrices(game) {
    return Boolean(
      openCatalogNativeDb().getFirstSync("SELECT 1 FROM prices WHERE game = ? LIMIT 1", [game]),
    )
  },

  async replaceLocalCardsAsync(game, rows, version) {
    const db = openCatalogNativeDb()
    await db.runAsync("DELETE FROM local_cards_staging WHERE game = ?", [game])
    for (let offset = 0; offset < rows.length; offset += ASYNC_IMPORT_BATCH_SIZE) {
      const chunk = rows.slice(offset, offset + ASYNC_IMPORT_BATCH_SIZE)
      await db.withTransactionAsync(async () => {
        for (let i = 0; i < chunk.length; i += LOCAL_CARD_MULTI_INSERT_ROWS) {
          const slice = chunk.slice(i, i + LOCAL_CARD_MULTI_INSERT_ROWS)
          await db.runAsync(
            `INSERT INTO local_cards_staging (game, card_id, name_key, rank, json) VALUES ${slice
              .map(() => "(?,?,?,?,?)")
              .join(",")}`,
            slice.flatMap((row) => [game, row.cardId, row.nameKey, row.rank ?? null, row.json]),
          )
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM local_cards WHERE game = ?", [game])
      db.runSync(
        "INSERT OR REPLACE INTO local_cards SELECT * FROM local_cards_staging WHERE game = ?",
        [game],
      )
      db.runSync("DELETE FROM local_cards_staging WHERE game = ?", [game])
      db.runSync("INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)", [
        `localCards:${game}:version`,
        version,
      ])
    })
    try {
      db.execSync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;")
    } catch {}
  },

  getLocalCard(game, cardId) {
    const row = openCatalogNativeDb().getFirstSync<{ json: string }>(
      "SELECT json FROM local_cards WHERE game = ? AND card_id = ?",
      [game, cardId],
    )
    return row ? (JSON.parse(row.json) as LocalCard) : undefined
  },

  findLocalCardByName(game, nameKey) {
    const row = openCatalogNativeDb().getFirstSync<{ json: string }>(
      "SELECT json FROM local_cards WHERE game = ? AND name_key = ? LIMIT 1",
      [game, nameKey],
    )
    return row ? (JSON.parse(row.json) as LocalCard) : undefined
  },

  listLocalCardNames(game) {
    return openCatalogNativeDb()
      .getAllSync<{ name: string }>(
        "SELECT DISTINCT json_extract(json, '$.name') AS name FROM local_cards WHERE game = ?",
        [game],
      )
      .map((row) => row.name)
  },

  listLocalCardFacets(game) {
    return openCatalogNativeDb().getAllAsync<LocalCardFacetRow>(
      `SELECT card_id AS cardId, name_key AS nameKey,
              json_extract(json, '$.category') AS category,
              json_extract(json, '$.facets') AS facets
         FROM local_cards WHERE game = ? ORDER BY name_key, card_id`,
      [game],
    )
  },

  findLocalCardsByNames(game, nameKeys) {
    const unique = [...new Set(nameKeys.filter(Boolean))]
    if (unique.length === 0) return []
    const rows = openCatalogNativeDb().getAllSync<{ json: string }>(
      `SELECT json FROM local_cards
        WHERE game = ? AND name_key IN (${unique.map(() => "?").join(",")})
        ORDER BY rank IS NULL, rank, name_key`,
      [game, ...unique],
    )
    return rows.map((row) => JSON.parse(row.json) as LocalCard)
  },

  findLocalCardsByNamePrefix(game, prefix, limit) {
    if (!prefix || limit <= 0) return []
    const rows = openCatalogNativeDb().getAllSync<{ json: string }>(
      `SELECT json FROM local_cards
        WHERE game = ? AND name_key >= ? AND name_key < ?
        ORDER BY rank IS NULL, rank, name_key
        LIMIT ?`,
      [game, prefix, prefixEnd(prefix), limit],
    )
    return rows.map((row) => JSON.parse(row.json) as LocalCard)
  },

  searchLocalCards(game, nameKey, limit) {
    const words = searchWords(nameKey)
    if (words.length === 0 || limit <= 0) return []
    const db = openCatalogNativeDb()
    const phraseEnd = prefixEnd(nameKey)
    const wholeWordClause = "(instr(' ' || name_key || ' ', ?) > 0)"
    let wholeWordSql = wholeWordClause
    for (let i = 1; i < words.length; i++) wholeWordSql += ` + ${wholeWordClause}`
    const primary = db.getAllSync<LocalCardSearchRow>(
      `SELECT card_id, name_key, rank, json FROM local_cards
        WHERE game = ? AND ${wordStartSql(words.length).join(" AND ")}
        ORDER BY name_key = ? DESC, instr(' ' || name_key || ' ', ?) > 0 DESC,
          (instr(' ' || name_key || ' ', ?) = 0 AND name_key >= ? AND name_key < ?) DESC,
          instr(' ' || name_key, ?) > 0 DESC, (${wholeWordSql}) DESC,
          rank IS NULL, rank, (name_key >= ? AND name_key < ?) DESC, name_key
        LIMIT ?`,
      [
        game,
        ...words.flatMap(wordStartParams),
        nameKey,
        ` ${nameKey} `,
        ` ${nameKey} `,
        nameKey,
        phraseEnd,
        ` ${nameKey}`,
        ...words.map((word) => ` ${word} `),
        nameKey,
        phraseEnd,
        limit,
      ],
    )
    const cards = primary.map((row): LocalCard => JSON.parse(row.json))
    if (cards.length >= limit || nameKey.length < TYPO_FALLBACK_MIN_LENGTH) return cards
    const clause = typoCandidateClause(words)
    if (!clause) return cards
    const seen = new Set(primary.map((row) => row.card_id))
    const excludeIds = [...seen]
    const exclude =
      excludeIds.length > 0 ? `AND card_id NOT IN (${excludeIds.map(() => "?").join(",")})` : ""
    const candidates = db.getAllSync<LocalCardSearchRow>(
      `SELECT card_id, name_key, rank, json FROM local_cards
        WHERE game = ? AND ${clause.sql} ${exclude}
        ORDER BY rank IS NULL, rank
        LIMIT ?`,
      [game, ...clause.params, ...seen, TYPO_CANDIDATE_LIMIT],
    )
    const scored: { row: LocalCardSearchRow; quality: number }[] = []
    for (const row of candidates) {
      const quality = typoQuality(nameKey, words, row.name_key)
      if (quality !== null) scored.push({ row, quality })
    }
    scored.sort((a, b) => a.quality - b.quality || compareSearchRank(a.row, b.row))
    for (const hit of scored) {
      if (cards.length >= limit) break
      cards.push(JSON.parse(hit.row.json))
    }
    return cards
  },

  async replaceCardRulingsAsync(game, rows, version) {
    const db = openCatalogNativeDb()
    await db.runAsync("DELETE FROM card_rulings_staging WHERE game = ?", [game])
    for (let offset = 0; offset < rows.length; offset += ASYNC_IMPORT_BATCH_SIZE) {
      const chunk = rows.slice(offset, offset + ASYNC_IMPORT_BATCH_SIZE)
      await db.withTransactionAsync(async () => {
        for (let i = 0; i < chunk.length; i += CARD_RULINGS_MULTI_INSERT_ROWS) {
          const slice = chunk.slice(i, i + CARD_RULINGS_MULTI_INSERT_ROWS)
          await db.runAsync(
            `INSERT INTO card_rulings_staging (game, oracle_id, json) VALUES ${slice
              .map(() => "(?,?,?)")
              .join(",")}`,
            slice.flatMap((row) => [game, row.cardId, row.json]),
          )
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM card_rulings WHERE game = ?", [game])
      db.runSync(
        "INSERT OR REPLACE INTO card_rulings SELECT * FROM card_rulings_staging WHERE game = ?",
        [game],
      )
      db.runSync("DELETE FROM card_rulings_staging WHERE game = ?", [game])
      db.runSync("INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)", [
        `cardRulings:${game}:version`,
        version,
      ])
    })
    try {
      db.execSync("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;")
    } catch {}
  },

  getCardRulings(game, cardId) {
    const row = openCatalogNativeDb().getFirstSync<{ json: string }>(
      "SELECT json FROM card_rulings WHERE game = ? AND oracle_id = ?",
      [game, cardId],
    )
    return row ? decodeCardRulingsEntry(row.json)?.rulings : undefined
  },

  hasCardRulings(game) {
    return (
      openCatalogNativeDb().getFirstSync<{ value: string }>(
        "SELECT value FROM catalog_meta WHERE key = ?",
        [`cardRulings:${game}:version`],
      ) !== null
    )
  },

  clearAll() {
    const db = openCatalogNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM catalog_meta")
      db.runSync("DELETE FROM printings")
      db.runSync("DELETE FROM prices")
      db.runSync("DELETE FROM store_conditions")
      db.runSync("DELETE FROM local_cards")
      db.runSync("DELETE FROM card_rulings")
    })
  },
}

let importQueue: Promise<unknown> = Promise.resolve()

function queued<T>(run: () => Promise<T>): Promise<T> {
  const next = importQueue.then(run, run)
  importQueue = next.catch(() => {})
  return next
}

export const catalogDb: CatalogDb = {
  ...nativeCatalogDb,
  replacePrintingsAsync: (...args) => queued(() => nativeCatalogDb.replacePrintingsAsync(...args)),
  replacePricesAsync: (...args) => queued(() => nativeCatalogDb.replacePricesAsync(...args)),
  replaceStoreConditionsAsync: (...args) =>
    queued(() => nativeCatalogDb.replaceStoreConditionsAsync(...args)),
  replaceLocalCardsAsync: (...args) =>
    queued(() => nativeCatalogDb.replaceLocalCardsAsync(...args)),
  replaceCardRulingsAsync: (...args) =>
    queued(() => nativeCatalogDb.replaceCardRulingsAsync(...args)),
}
