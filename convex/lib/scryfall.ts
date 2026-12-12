import { ConvexError } from "convex/values"

import { internal } from "../_generated/api"
import type { ActionCtx } from "../_generated/server"

export const SCRYFALL_BASE_URL = "https://api.scryfall.com"

export const SCRYFALL_HEADERS = {
  "Accept": "application/json;q=0.9,*/*;q=0.8",
  "User-Agent": "ScryveDeckBuilder/1.0 (https://scryve.sow.care)",
}

export const SCRYFALL_RATE_LIMIT_BLOCK_MS = 30_000
const SCRYFALL_TIMEOUT_MS = 10_000

type ScryfallRequestOptions = {
  method?: "GET" | "POST"
  body?: string
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

export function scryfallRateLimited(retryAfterMs: number): never {
  throw new ConvexError({
    code: "scryfall_rate_limited",
    message: "Scryfall requests are paused. Try again shortly.",
    retryAfterMs,
  })
}

const ACQUIRE_ATTEMPTS = 5

async function acquireScryfallSlot(ctx: ActionCtx, path: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await ctx.runMutation(internal.externalApiRateLimits.acquireScryfall, { path })
    } catch (error) {
      /** why: every request writes the shared schedule, so a burst can outlast Convex's own write-conflict retries; acquireScryfall throws nothing else. */
      if (error instanceof ConvexError || attempt === ACQUIRE_ATTEMPTS) throw error
      await wait(Math.random() * 100 * attempt)
    }
  }
}

export async function fetchScryfall(
  ctx: ActionCtx,
  path: string,
  options: ScryfallRequestOptions = {},
) {
  const { waitMs, blocked, day } = await acquireScryfallSlot(ctx, path)
  if (blocked) scryfallRateLimited(waitMs)
  if (waitMs > 0) {
    await wait(waitMs)
    const cooldownUntil = await ctx.runQuery(
      internal.externalApiRateLimits.scryfallCooldownUntil,
      {},
    )
    if (cooldownUntil > Date.now()) {
      await ctx
        .runMutation(internal.externalApiRateLimits.cancelScryfallRequest, { path, day })
        .catch(() => undefined)
      scryfallRateLimited(cooldownUntil - Date.now())
    }
  }
  const response = await fetch(`${SCRYFALL_BASE_URL}${path}`, {
    method: options.method,
    headers: {
      ...SCRYFALL_HEADERS,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body,
    signal: AbortSignal.timeout(SCRYFALL_TIMEOUT_MS),
  }).catch(() => {
    throw new ConvexError({
      code: "scryfall_unavailable",
      message: "Scryfall is temporarily unavailable",
    })
  })
  if (response.status === 429)
    await ctx.runMutation(internal.externalApiRateLimits.blockScryfall, { path })
  return response
}

const FACE_ORACLE_SEPARATOR = "\n—\n"
const FACE_INLINE_SEPARATOR = " // "

export type CardReference = {
  scryfallId: string
  oracleId: string
  name: string
  imageUrl?: string
  smallImageUrl?: string
  manaCost?: string
  typeLine?: string
  oracleText?: string
  faceDetails?: string
  keywords?: string
  setName?: string
  setCode?: string
  collectorNumber?: string
  rarity?: string
  power?: string
  commanderEligibility?: "eligible" | "ineligible" | "color-choice"
  commanderLegality?: string
  pauperCommanderLegality?: string
  commanderRulesUpdatedAt?: string
  colorIdentity?: string
}

export function objectRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function stringField(source: Record<string, unknown> | null, key: string) {
  const value = source?.[key]
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function joinedFaceField(faces: unknown[], key: string, separator: string): string | undefined {
  const values = faces
    .map((face) => stringField(objectRecord(face), key))
    .filter((value): value is string => value !== undefined)
  return values.length > 0 ? values.join(separator) : undefined
}

function cardOrFaceField(
  card: Record<string, unknown>,
  faces: unknown[],
  key: string,
  separator: string,
) {
  return stringField(card, key) ?? joinedFaceField(faces, key, separator)
}

function sizedImageUrl(
  imageUris: Record<string, unknown> | null,
  faceImages: Record<string, unknown> | null,
  size: "normal" | "small",
) {
  return stringField(imageUris, size) ?? stringField(faceImages, size)
}

function standaloneCommanderEligibility(
  card: Record<string, unknown>,
  firstFace: Record<string, unknown> | null,
) {
  const front = firstFace ?? card
  const typeLine = stringField(front, "type_line")
  if (!typeLine) return undefined
  const oracleText = stringField(front, "oracle_text") ?? ""
  const legendary = /\bLegendary\b/.test(typeLine)
  const creature = /\bCreature\b/.test(typeLine)
  const vehicle = /\bVehicle\b/.test(typeLine)
  const spacecraft =
    /\bSpacecraft\b/.test(typeLine) &&
    stringField(front, "power") !== undefined &&
    stringField(front, "toughness") !== undefined
  const grist = card.name === "Grist, the Hunger Tide"
  const permission = /\bcan be your commander\b/i.test(oracleText)
  const standaloneEligible =
    !/\bBackground\b/.test(typeLine) &&
    ((legendary && (creature || vehicle || spacecraft || grist)) || permission)
  if (!standaloneEligible) return "ineligible" as const
  return /choose a color/i.test(oracleText) && /before the game begins/i.test(oracleText)
    ? ("color-choice" as const)
    : ("eligible" as const)
}

export function normalizeScryfallCard(value: unknown): CardReference | null {
  const card = objectRecord(value)
  if (!card || typeof card.id !== "string" || typeof card.name !== "string") return null
  const oracleId = typeof card.oracle_id === "string" ? card.oracle_id : card.id
  const imageUris = objectRecord(card.image_uris)
  const faces = Array.isArray(card.card_faces) ? card.card_faces : []
  const firstFace = objectRecord(faces[0])
  const faceImages = firstFace ? objectRecord(firstFace.image_uris) : null
  const imageUrl = sizedImageUrl(imageUris, faceImages, "normal")
  const smallImageUrl = sizedImageUrl(imageUris, faceImages, "small")
  const manaCost = cardOrFaceField(card, faces, "mana_cost", FACE_INLINE_SEPARATOR)
  const typeLine = cardOrFaceField(card, faces, "type_line", FACE_INLINE_SEPARATOR)
  const oracleText = cardOrFaceField(card, faces, "oracle_text", FACE_ORACLE_SEPARATOR)
  const physicalFaces =
    faces.length === 2 && !imageUris
      ? faces.map((value) => {
          const face = objectRecord(value)
          const name = stringField(face, "name")
          if (!name) return null
          const images = objectRecord(face?.image_uris)
          const imageUrl = stringField(images, "normal")
          const smallImageUrl = stringField(images, "small")
          const manaCost = stringField(face, "mana_cost")
          const typeLine = stringField(face, "type_line")
          const oracleText = stringField(face, "oracle_text")
          return {
            name,
            ...(imageUrl ? { imageUrl } : {}),
            ...(smallImageUrl ? { smallImageUrl } : {}),
            ...(manaCost ? { manaCost } : {}),
            ...(typeLine ? { typeLine } : {}),
            ...(oracleText ? { oracleText } : {}),
          }
        })
      : undefined
  const faceDetails = physicalFaces?.every((face) => face !== null)
    ? JSON.stringify(physicalFaces)
    : faces.length > 1 && imageUris
      ? "[]"
      : undefined
  const keywords =
    Array.isArray(card.keywords) &&
    card.keywords.length <= 256 &&
    card.keywords.every(
      (keyword) => typeof keyword === "string" && keyword.length <= 100 && !/[\r\n]/.test(keyword),
    )
      ? card.keywords.join("\n")
      : undefined
  const setName = stringField(card, "set_name")
  const setCode = stringField(card, "set")
  const collectorNumber = stringField(card, "collector_number")
  const rarity = stringField(card, "rarity")
  const power = stringField(firstFace ?? card, "power") ?? stringField(card, "power")
  const eligibility = standaloneCommanderEligibility(card, firstFace)
  const legalities = objectRecord(card.legalities)
  const commanderLegality = stringField(legalities, "commander")
  const pauperCommanderLegality =
    stringField(legalities, "paupercommander") ?? (legalities ? "not_legal" : undefined)
  const colors = card.color_identity
  const colorIdentity =
    Array.isArray(colors) &&
    colors.every((color) => typeof color === "string" && /^[WUBRG]$/.test(color))
      ? [..."WUBRG"].filter((color) => colors.includes(color)).join("")
      : undefined
  return {
    scryfallId: card.id,
    oracleId,
    name: card.name,
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
    ...(manaCost ? { manaCost } : {}),
    ...(typeLine ? { typeLine } : {}),
    ...(oracleText ? { oracleText } : {}),
    ...(keywords !== undefined ? { keywords } : {}),
    ...(faceDetails !== undefined ? { faceDetails } : {}),
    ...(setName ? { setName } : {}),
    ...(setCode ? { setCode } : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(rarity ? { rarity } : {}),
    ...(power ? { power } : {}),
    ...(eligibility
      ? { commanderEligibility: eligibility, commanderRulesUpdatedAt: new Date().toISOString() }
      : {}),
    ...(commanderLegality ? { commanderLegality } : {}),
    ...(pauperCommanderLegality ? { pauperCommanderLegality } : {}),
    ...(colorIdentity !== undefined ? { colorIdentity } : {}),
  }
}

const MAX_RULINGS = 100

export function officialRulings(body: unknown) {
  const data = objectRecord(body)?.data
  if (!Array.isArray(data)) return undefined
  return data
    .flatMap((item) => {
      const ruling = objectRecord(item)
      const comment = stringField(ruling, "comment")
      const publishedAt = stringField(ruling, "published_at")
      return ruling?.source === "wotc" && comment && publishedAt ? [{ publishedAt, comment }] : []
    })
    .slice(0, MAX_RULINGS)
}
