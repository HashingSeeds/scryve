import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"

import type { Fetch } from "./tcgcsv"

const CACHE_FILE_VERSION = 1
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 15_000
const USER_AGENT = "Scryve/1.0 (https://scryve.app)"

export type ReferenceCacheCodec<T> = {
  encode: (value: T) => string
  decode: (encoded: string) => T | undefined
}

type PersistedEntry = {
  v: string
  etag?: string
  lm?: string
  sha?: string
  at: number
}

type PersistedCacheFile = {
  version: number
  revision: string
  entries: Record<string, PersistedEntry>
}

type CacheEntry<T> = {
  value: T
  etag?: string
  lastModified?: string
  contentSha256?: string
  checkedAt: number
}

export type ReferenceImageCacheStats = {
  cacheHits: number
  revalidatedHits: number
  fetches: number
  extracts: number
  staleReused: number
  failures: number
  invalidated: number
}

export type ReferenceImageCacheOptions<T> = {
  filePath?: string
  revision: string
  codec: ReferenceCacheCodec<T>
  ttlMs?: number
  timeoutMs?: number
  now?: () => number
}

function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function isValidPersistedFile(raw: unknown, expectedRevision: string): raw is PersistedCacheFile {
  if (!raw || typeof raw !== "object") return false
  const candidate = raw as Partial<PersistedCacheFile>
  return (
    candidate.version === CACHE_FILE_VERSION &&
    candidate.revision === expectedRevision &&
    typeof candidate.entries === "object" &&
    candidate.entries !== null
  )
}

function sha256Base64Url(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("base64url")
}

export class ReferenceImageCache<T> {
  private readonly filePath?: string
  private readonly revision: string
  private readonly codec: ReferenceCacheCodec<T>
  private readonly ttlMs: number
  private readonly timeoutMs: number
  private readonly now: () => number
  private readonly entries = new Map<string, CacheEntry<T>>()
  private readonly inFlight = new Map<string, Promise<T | undefined>>()
  private dirty = false
  private readonly stats: ReferenceImageCacheStats = {
    cacheHits: 0,
    revalidatedHits: 0,
    fetches: 0,
    extracts: 0,
    staleReused: 0,
    failures: 0,
    invalidated: 0,
  }

  constructor(options: ReferenceImageCacheOptions<T>) {
    this.filePath = options.filePath
    this.revision = options.revision
    this.codec = options.codec
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.now = options.now ?? Date.now
    this.load()
  }

  get size(): number {
    return this.entries.size
  }

  get isDirty(): boolean {
    return this.dirty
  }

  getStats(): ReferenceImageCacheStats {
    return { ...this.stats }
  }

  private load(): void {
    if (!this.filePath) return
    try {
      const rawBytes = readFileSync(this.filePath)
      const jsonText = this.filePath.endsWith(".gz")
        ? gunzipSync(rawBytes).toString("utf8")
        : rawBytes.toString("utf8")
      const parsed: unknown = JSON.parse(jsonText)
      if (!isValidPersistedFile(parsed, this.revision)) return
      for (const [url, item] of Object.entries(parsed.entries)) {
        if (!item || typeof item.v !== "string" || typeof item.at !== "number") continue
        const decoded = this.codec.decode(item.v)
        if (decoded === undefined) continue
        this.entries.set(url, {
          value: decoded,
          etag: typeof item.etag === "string" ? item.etag : undefined,
          lastModified: typeof item.lm === "string" ? item.lm : undefined,
          contentSha256: typeof item.sha === "string" ? item.sha : undefined,
          checkedAt: item.at,
        })
      }
    } catch {
      return
    }
  }

  flush(): boolean {
    if (!this.filePath || !this.dirty) return false
    const entries: Record<string, PersistedEntry> = {}
    for (const [url, entry] of this.entries) {
      const persisted: PersistedEntry = {
        v: this.codec.encode(entry.value),
        at: entry.checkedAt,
      }
      if (entry.etag) persisted.etag = entry.etag
      if (entry.lastModified) persisted.lm = entry.lastModified
      if (entry.contentSha256) persisted.sha = entry.contentSha256
      entries[url] = persisted
    }
    const payload: PersistedCacheFile = {
      version: CACHE_FILE_VERSION,
      revision: this.revision,
      entries,
    }
    const json = JSON.stringify(payload)
    const bytes = this.filePath.endsWith(".gz") ? gzipSync(json, { level: 6 }) : Buffer.from(json)
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmpPath = `${this.filePath}.${process.pid}.tmp`
    try {
      writeFileSync(tmpPath, bytes)
      renameSync(tmpPath, this.filePath)
      this.dirty = false
      return true
    } catch (error) {
      try {
        unlinkSync(tmpPath)
      } catch {
        throw error
      }
      throw error
    }
  }

  async getOrFetch(
    url: string,
    fetcher: Fetch,
    extract: (image: Buffer) => T | undefined,
  ): Promise<T | undefined> {
    const existing = this.entries.get(url)
    const now = this.now()
    if (existing && this.ttlMs > 0 && now - existing.checkedAt < this.ttlMs) {
      this.stats.cacheHits += 1
      return existing.value
    }

    const pending = this.inFlight.get(url)
    if (pending) return pending

    const work = this.fetchAndUpdate(url, existing, fetcher, extract).finally(() => {
      this.inFlight.delete(url)
    })
    this.inFlight.set(url, work)
    return work
  }

  private async fetchAndUpdate(
    url: string,
    existing: CacheEntry<T> | undefined,
    fetcher: Fetch,
    extract: (image: Buffer) => T | undefined,
  ): Promise<T | undefined> {
    const headers: Record<string, string> = { "User-Agent": USER_AGENT }
    if (existing?.etag) headers["If-None-Match"] = existing.etag
    if (existing?.lastModified) headers["If-Modified-Since"] = existing.lastModified

    this.stats.fetches += 1
    let response: Awaited<ReturnType<Fetch>>
    try {
      response = await fetcher(url, {
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      if (existing) {
        this.stats.staleReused += 1
        return existing.value
      }
      this.stats.failures += 1
      return undefined
    }

    const now = this.now()
    const nextEtag = response.headers?.get("etag") ?? existing?.etag
    const nextLastModified = response.headers?.get("last-modified") ?? existing?.lastModified

    if (response.status === 304 && existing) {
      existing.checkedAt = now
      existing.etag = nextEtag
      existing.lastModified = nextLastModified
      this.dirty = true
      this.stats.revalidatedHits += 1
      return existing.value
    }

    if (response.ok) {
      let body: Buffer
      try {
        body = Buffer.from(await response.arrayBuffer())
      } catch {
        if (existing) {
          this.stats.staleReused += 1
          return existing.value
        }
        this.stats.failures += 1
        return undefined
      }

      const contentSha256 = sha256Base64Url(body)
      if (existing && existing.contentSha256 === contentSha256) {
        existing.checkedAt = now
        existing.etag = nextEtag
        existing.lastModified = nextLastModified
        this.dirty = true
        this.stats.revalidatedHits += 1
        return existing.value
      }

      this.stats.extracts += 1
      let extracted: T | undefined
      try {
        extracted = extract(body)
      } catch {
        extracted = undefined
      }
      if (extracted === undefined) {
        this.stats.failures += 1
        return undefined
      }

      this.entries.set(url, {
        value: extracted,
        etag: response.headers?.get("etag") ?? undefined,
        lastModified: response.headers?.get("last-modified") ?? undefined,
        contentSha256,
        checkedAt: now,
      })
      this.dirty = true
      return extracted
    }

    if (isTransientHttpStatus(response.status)) {
      if (existing) {
        this.stats.staleReused += 1
        return existing.value
      }
      this.stats.failures += 1
      return undefined
    }

    if (existing) {
      this.entries.delete(url)
      this.dirty = true
      this.stats.invalidated += 1
    }
    this.stats.failures += 1
    return undefined
  }
}
