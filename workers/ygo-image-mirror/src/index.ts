import {
  isGzip,
  isJpeg,
  type MirrorTarget,
  printingIdFromKey,
  readBoundedBody,
  RequestFailure,
  validateMirrorInput,
} from "./validation"
import { CATALOG_MANIFEST_GAMES, decodeCatalogManifest } from "../../../convex/lib/catalogManifest"
import {
  decodeRulesSearchManifest,
  RULES_SEARCH_MANIFEST_PATH,
  rulesSearchFilePath,
  rulesSearchFiles,
} from "../../../convex/lib/rulesSearchFiles"

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_REQUEST_BYTES = 8 * 1024
const MAX_DATASET_BYTES = 32 * 1024 * 1024
const DATASET_KEYS: Record<string, string> = {
  "/datasets/mtg/cards.json": "datasets/mtg/cards.json",
  "/datasets/mtg/printings.json": "datasets/mtg/printings.json",
  "/datasets/mtg/prices.json": "datasets/mtg/prices.json",
  "/datasets/mtg/local-cards.jsonl": "datasets/mtg/local-cards.jsonl",
  "/datasets/mtg/rulings.jsonl": "datasets/mtg/rulings.jsonl",
  "/datasets/pokemon/printings.json": "datasets/pokemon/printings.json",
  "/datasets/pokemon/prices.json": "datasets/pokemon/prices.json",
  "/datasets/ygo/printings.json": "datasets/ygo/printings.json",
  "/datasets/ygo/prices.json": "datasets/ygo/prices.json",
  "/datasets/fab/local-cards.jsonl": "datasets/fab/local-cards.jsonl",
  "/datasets/lorcana/local-cards.jsonl": "datasets/lorcana/local-cards.jsonl",
  "/datasets/onepiece/local-cards.jsonl": "datasets/onepiece/local-cards.jsonl",
  "/datasets/onepiece/printings.json": "datasets/onepiece/printings.json",
  "/datasets/onepiece/prices.json": "datasets/onepiece/prices.json",
  "/datasets/gundam/printings.json": "datasets/gundam/printings.json",
  "/datasets/gundam/prices.json": "datasets/gundam/prices.json",
}
const DATASET_CACHE = "public, max-age=86400"
// why: prices.json refreshes every 2h; a 24h edge cache hid fresh stock and prices for up to a day.
const PRICES_DATASET_CACHE = "public, max-age=1800"
const PRICES_DATASET_KEY_PATTERN = /^datasets\/[^/]+\/prices\.json$/
const MANIFEST_CACHE = "public, max-age=300"
const PACK_CACHE = "public, max-age=31536000, immutable"
const MANIFEST_KEY_PATTERN = /^datasets\/([a-z]+(?:-[a-z]+)?)\/manifest\.json$/
const PACK_KEY_PATTERN =
  /^datasets\/([a-z]+(?:-[a-z]+)?)\/packs\/(?:printings|prices)-[0-9a-f]{32}\.json$/
const RULES_SEARCH_MANIFEST_KEY = RULES_SEARCH_MANIFEST_PATH.slice(1)
const RULES_SEARCH_FILE_PATTERN = /^datasets\/rules-search\/v1\/[0-9a-f]{32}\.bin$/
const isWrittenOnce = (key: string) =>
  PACK_KEY_PATTERN.test(key) || RULES_SEARCH_FILE_PATTERN.test(key)
const FETCH_TIMEOUT_MS = 10_000
const BROWSER_CACHE = "public, max-age=3600"
const CDN_CACHE = "public, max-age=86400"
const NO_STORE = "no-store"
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-max-age": "86400",
} as const

type MirrorResult = {
  printingId: string
  key: string
  status: "created" | "existing" | "failed"
  httpStatus?: number
  error?: string
}

function noStoreHeaders(headers?: HeadersInit) {
  const result = new Headers(headers)
  result.set("cache-control", NO_STORE)
  return result
}

function noStoreJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: noStoreHeaders() })
}

function notFound() {
  return new Response("Not found", { status: 404, headers: noStoreHeaders(CORS_HEADERS) })
}

function imageHeaders(object: R2Object) {
  const headers = new Headers(CORS_HEADERS)
  object.writeHttpMetadata(headers)
  headers.set("etag", object.httpEtag)
  headers.set("content-length", String(object.size))
  headers.set("cache-control", BROWSER_CACHE)
  headers.set("cloudflare-cdn-cache-control", CDN_CACHE)
  const printingId = printingIdFromKey(object.key)
  if (printingId) headers.set("cache-tag", `scryve-ygo-image-${printingId}`)
  return headers
}

function datasetCacheControl(key: string) {
  if (isWrittenOnce(key)) return PACK_CACHE
  if (MANIFEST_KEY_PATTERN.test(key) || key === RULES_SEARCH_MANIFEST_KEY) return MANIFEST_CACHE
  return PRICES_DATASET_KEY_PATTERN.test(key) ? PRICES_DATASET_CACHE : DATASET_CACHE
}

function datasetKey(pathname: string): string | undefined {
  const legacy = DATASET_KEYS[pathname]
  if (legacy) return legacy
  const key = pathname.slice(1)
  if (key === RULES_SEARCH_MANIFEST_KEY || RULES_SEARCH_FILE_PATTERN.test(key)) return key
  const game = (MANIFEST_KEY_PATTERN.exec(key) ?? PACK_KEY_PATTERN.exec(key))?.[1]
  return game && CATALOG_MANIFEST_GAMES.has(game) ? key : undefined
}

async function gunzipJson(bytes: Uint8Array): Promise<unknown> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
  const json = await readBoundedBody(stream, MAX_REQUEST_BYTES, "Manifest is too large")
  return JSON.parse(new TextDecoder().decode(json)) as unknown
}

function manifestFileKeys(key: string, manifest: unknown): string[] {
  if (key === RULES_SEARCH_MANIFEST_KEY) {
    return rulesSearchFiles(decodeRulesSearchManifest(manifest)).map(({ id }) =>
      rulesSearchFilePath(id).slice(1),
    )
  }
  const { printings, prices } = decodeCatalogManifest(manifest)
  const packsDir = key.replace(/manifest\.json$/, "packs")
  return [`${packsDir}/printings-${printings}.json`, `${packsDir}/prices-${prices}.json`]
}

async function requireManifestFiles(env: Env, key: string, bytes: Uint8Array): Promise<void> {
  let fileKeys
  try {
    fileKeys = manifestFileKeys(key, await gunzipJson(bytes))
  } catch {
    throw new RequestFailure(400, "Invalid manifest")
  }
  const stored = await Promise.all(fileKeys.map((fileKey) => env.YGO_IMAGES.head(fileKey)))
  if (stored.some((object) => !object)) {
    throw new RequestFailure(409, "Manifest names a missing file")
  }
}

function datasetHeaders(object: R2Object) {
  const headers = new Headers(CORS_HEADERS)
  object.writeHttpMetadata(headers)
  headers.set("etag", object.httpEtag)
  headers.set("content-length", String(object.size))
  headers.set("cache-control", datasetCacheControl(object.key))
  return headers
}

function log(level: "info" | "warn" | "error", event: string, fields = {}) {
  const entry = JSON.stringify({ event, ...fields })
  if (level === "error") console.error(entry)
  else if (level === "warn") console.warn(entry)
  else console.log(entry)
}

function secretsMatch(provided: string, expected: string): boolean {
  const encoder = new TextEncoder()
  const providedBytes = encoder.encode(provided)
  const expectedBytes = encoder.encode(expected)
  let difference = providedBytes.byteLength ^ expectedBytes.byteLength
  for (let index = 0; index < expectedBytes.byteLength; index += 1) {
    difference |= (providedBytes[index] ?? 0) ^ expectedBytes[index]
  }
  return difference === 0
}

function requireAuthorization(request: Request, env: Env): void {
  const header = request.headers.get("authorization")
  const provided = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : ""
  if (!secretsMatch(provided, env.MIRROR_TOKEN)) {
    throw new RequestFailure(401, "Unauthorized")
  }
}

function decodeImageKey(pathname: string): string | undefined {
  const encoded = pathname.slice("/images/".length)
  try {
    const key = decodeURIComponent(encoded)
    return printingIdFromKey(key) ? key : undefined
  } catch {
    return undefined
  }
}

function objectUrl(request: Request, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/")
  return `${new URL(request.url).origin}/images/${encodedKey}`
}

async function jsonBody(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    throw new RequestFailure(413, "Request is too large")
  }

  const bytes = await readBoundedBody(request.body, MAX_REQUEST_BYTES, "Request body is too large")
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    throw new RequestFailure(400, "Invalid JSON")
  }
}

async function serveObject(
  request: Request,
  env: Env,
  key: string,
  headersFor: (object: R2Object) => Headers,
): Promise<Response> {
  if (request.method === "HEAD") {
    const object = await env.YGO_IMAGES.head(key)
    if (!object) return notFound()
    return new Response(null, { headers: headersFor(object) })
  }

  const object = await env.YGO_IMAGES.get(key)
  if (!object) return notFound()
  const headers = headersFor(object)

  if (request.headers.get("if-none-match") === object.httpEtag) {
    return new Response(null, { status: 304, headers })
  }
  /** why: an object stored with content-encoding is already compressed; "automatic" would compress it again. */
  const encodeBody = headers.has("content-encoding") ? "manual" : "automatic"
  return new Response(object.body, { headers, encodeBody })
}

/** why: private price history powers the 6h-vs-12h refresh analysis and future price charts; a failed archive must not fail the sync. */
async function archivePricesHistory(env: Env, key: string, bytes: Uint8Array): Promise<void> {
  const match = /^datasets\/([^/]+)\/prices\.json$/.exec(key)
  if (!match) return
  const system = match[1]
  const now = new Date().toISOString()
  const historyKeys = [
    `history/2h/${system}/prices/${now.slice(0, 13)}Z.json.gz`,
    // why: every run of the day overwrites the daily object, leaving the last run as the daily close.
    `history/daily/${system}/prices/${now.slice(0, 10)}.json.gz`,
  ]
  await Promise.all(
    historyKeys.map(async (historyKey) => {
      try {
        await env.YGO_IMAGES.put(historyKey, bytes, {
          httpMetadata: {
            contentType: "application/json",
            contentEncoding: "gzip",
            cacheControl: DATASET_CACHE,
          },
        })
      } catch (error) {
        log("warn", "price_history_failed", {
          key: historyKey,
          error: error instanceof Error ? error.message : "Unknown error",
        })
      }
    }),
  )
}

async function putDataset(request: Request, env: Env, key: string): Promise<Response> {
  requireAuthorization(request, env)
  const declaredHeader = request.headers.get("content-length")
  const declaredLength = declaredHeader !== null ? Number(declaredHeader) : Number.NaN
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DATASET_BYTES) {
    throw new RequestFailure(413, "Dataset is too large")
  }
  const bytes =
    Number.isInteger(declaredLength) && declaredLength >= 0
      ? new Uint8Array(await request.arrayBuffer())
      : await readBoundedBody(request.body, MAX_DATASET_BYTES, "Dataset is too large")
  if (bytes.byteLength > MAX_DATASET_BYTES) throw new RequestFailure(413, "Dataset is too large")
  if (!isGzip(bytes)) throw new RequestFailure(415, "Dataset must be gzip")
  if (MANIFEST_KEY_PATTERN.test(key) || key === RULES_SEARCH_MANIFEST_KEY) {
    await requireManifestFiles(env, key, bytes)
  }

  const object = await env.YGO_IMAGES.put(key, bytes, {
    httpMetadata: {
      contentType: RULES_SEARCH_FILE_PATTERN.test(key)
        ? "application/octet-stream"
        : "application/json",
      contentEncoding: "gzip",
      cacheControl: datasetCacheControl(key),
    },
    customMetadata: { uploadedAt: new Date().toISOString() },
    ...(isWrittenOnce(key) ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
  })
  if (!object) {
    const existing = await env.YGO_IMAGES.head(key)
    if (!existing) throw new RequestFailure(409, "Dataset changed during upload")
    return noStoreJson({ key, bytes: existing.size, etag: existing.httpEtag })
  }
  await archivePricesHistory(env, key, bytes)
  log("info", "dataset_uploaded", { key, bytes: object.size })
  return noStoreJson({ key, bytes: object.size, etag: object.httpEtag })
}

async function fetchAndStoreImage(env: Env, input: MirrorTarget) {
  const source = await fetch(input.sourceUrl, {
    headers: { "User-Agent": "Scryve/1.0 (Yu-Gi-Oh image mirror)" },
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!source.ok) {
    await source.body?.cancel().catch(() => undefined)
    throw new RequestFailure(502, `Source returned ${source.status}`)
  }

  const contentType = source.headers.get("content-type")?.split(";", 1)[0]?.trim()
  if (contentType !== "image/jpeg") {
    await source.body?.cancel().catch(() => undefined)
    throw new RequestFailure(415, "Source is not a JPEG image")
  }

  const declaredLength = Number(source.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    await source.body?.cancel().catch(() => undefined)
    throw new RequestFailure(413, "Image is too large")
  }

  const bytes = await readBoundedBody(source.body, MAX_IMAGE_BYTES)
  if (!isJpeg(bytes)) throw new RequestFailure(415, "Source is not a JPEG image")

  await env.YGO_IMAGES.put(input.key, bytes, {
    httpMetadata: { contentType: "image/jpeg", cacheControl: BROWSER_CACHE },
    customMetadata: {
      sourceUrl: input.sourceUrl,
      sourceEtag: source.headers.get("etag") ?? "",
      mirroredAt: new Date().toISOString(),
    },
  })
}

async function mirrorTarget(env: Env, target: MirrorTarget): Promise<MirrorResult> {
  const existing = await env.YGO_IMAGES.head(target.key)
  if (existing) {
    return { printingId: target.printingId, key: target.key, status: "existing" }
  }

  await fetchAndStoreImage(env, target)
  return { printingId: target.printingId, key: target.key, status: "created" }
}

async function mirrorBatch(env: Env, targets: readonly MirrorTarget[]) {
  return await Promise.all(
    targets.map(async (target): Promise<MirrorResult> => {
      try {
        return await mirrorTarget(env, target)
      } catch (error) {
        const known = error instanceof RequestFailure
        log(known ? "warn" : "error", "mirror_target_failed", {
          printingId: target.printingId,
          status: known ? error.status : 502,
          error: error instanceof Error ? error.message : "Unknown error",
        })
        return {
          printingId: target.printingId,
          key: target.key,
          status: "failed",
          httpStatus: known ? error.status : 502,
          error: known ? error.message : "Image mirror failed",
        }
      }
    }),
  )
}

async function mirrorImage(request: Request, env: Env): Promise<Response> {
  requireAuthorization(request, env)
  const input = validateMirrorInput(await jsonBody(request))
  if (input.kind === "legacy") {
    const [target] = input.targets
    const result = await mirrorTarget(env, target)
    log("info", "mirror_completed", {
      requested: 1,
      created: result.status === "created" ? 1 : 0,
      existing: result.status === "existing" ? 1 : 0,
      failed: 0,
    })
    return noStoreJson({
      key: target.key,
      url: objectUrl(request, target.key),
      created: result.status === "created",
    })
  }

  const results = await mirrorBatch(env, input.targets)
  const created = results.filter((result) => result.status === "created").length
  const existing = results.filter((result) => result.status === "existing").length
  const failed = results.length - created - existing
  log("info", "mirror_batch_completed", {
    requested: input.targets.length,
    created,
    existing,
    failed,
  })
  return noStoreJson(
    {
      requested: input.targets.length,
      created,
      existing,
      failed,
      results: results.map((result) => ({
        ...result,
        ...(result.status === "failed" ? {} : { url: objectUrl(request, result.key) }),
      })),
    },
    failed === 0 ? 200 : created + existing > 0 ? 207 : 502,
  )
}

async function deleteImage(request: Request, env: Env, key: string): Promise<Response> {
  requireAuthorization(request, env)
  await env.YGO_IMAGES.delete(key)
  log("info", "mirror_deleted", { printingId: printingIdFromKey(key) })
  return new Response(null, { status: 204, headers: noStoreHeaders() })
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  if (request.method === "GET" && url.pathname === "/health") {
    return noStoreJson({ ok: true })
  }
  if (request.method === "OPTIONS" && url.pathname.startsWith("/images/")) {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }
  const dataset = datasetKey(url.pathname)
  if (dataset) {
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    if (request.method === "GET" || request.method === "HEAD") {
      return await serveObject(request, env, dataset, datasetHeaders)
    }
    if (request.method === "PUT") return await putDataset(request, env, dataset)
  }
  if (request.method === "POST" && url.pathname === "/mirror") {
    return await mirrorImage(request, env)
  }
  if (url.pathname.startsWith("/images/")) {
    const key = decodeImageKey(url.pathname)
    if (!key) throw new RequestFailure(400, "Invalid image key")
    if (request.method === "GET" || request.method === "HEAD") {
      return await serveObject(request, env, key, imageHeaders)
    }
    if (request.method === "DELETE") return await deleteImage(request, env, key)
  }
  return new Response("Not found", { status: 404, headers: noStoreHeaders() })
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env)
    } catch (error) {
      if (error instanceof RequestFailure) {
        if (request.method !== "GET" || error.status >= 500) {
          log(error.status >= 500 ? "error" : "warn", "request_rejected", {
            method: request.method,
            path: new URL(request.url).pathname,
            status: error.status,
            error: error.message,
          })
        }
        return noStoreJson({ error: error.message }, error.status)
      }
      const message = error instanceof Error ? error.message : "Unknown error"
      log("error", "request_failed", {
        method: request.method,
        path: new URL(request.url).pathname,
        error: message,
      })
      return noStoreJson({ error: "Image mirror failed" }, 502)
    }
  },
} satisfies ExportedHandler<Env>

export default worker
