import { httpRouter } from "convex/server"
import { ConvexError } from "convex/values"
import { Webhook } from "svix"

import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { env, httpAction } from "./_generated/server"
import { validateClerkIssuerDomain, validateMcpResourceUrl } from "./lib/authConfig"
import { cardFitsDeck, compareDeckFitCards, deckFitContext, type DeckFitCard } from "./lib/deckFit"
import { assertDeckGame, assertDeckGameFormat, DEFAULT_DECK_GAME } from "./lib/deckGames"
import {
  applyDeckCardEdits,
  deckCardPayload,
  handleDeckMcp,
  type DeckCardEdit,
  type ResolvedDeckCard,
} from "./lib/deckMcp"
import { assertDeckFormat } from "./lib/policy"
import { handleFeedbackMcp } from "./lib/rakazoMcp"
import {
  fetchRevenueCatCustomer,
  fetchRevenueCatSnapshot,
  revenueCatEnvironment,
  type RevenueCatEnvironment,
} from "./lib/revenueCat"
import { secretMatches } from "./lib/webhookSecret"

const http = httpRouter()

type RevenueCatEvent = {
  id: string
  timestampMs: number
  environment?: RevenueCatEnvironment
} & (
  | { kind: "test" }
  | { kind: "transfer"; transfer: { transferredFrom: string[]; transferredTo: string[] } }
  | { kind: "subscriber"; appUserId: string }
)

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readStringArray(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length > 1024 ||
    value.some((item) => typeof item !== "string")
  )
    return null
  return [...new Set(value)] as string[]
}

function readRevenueCatEvent(value: unknown): RevenueCatEvent | null {
  const body = asRecord(value)
  const event = body ? asRecord(body.event) : null
  if (!event || typeof event.id !== "string" || event.id.length === 0 || event.id.length > 200)
    return null
  if (typeof event.event_timestamp_ms !== "number" || !Number.isFinite(event.event_timestamp_ms))
    return null
  const environment: RevenueCatEnvironment | undefined | null =
    event.environment === undefined
      ? undefined
      : event.environment === "PRODUCTION" || event.environment === "SANDBOX"
        ? event.environment
        : null
  if (environment === null) return null
  const common = { id: event.id, timestampMs: event.event_timestamp_ms, environment }
  if (event.type === "TEST") return { ...common, kind: "test" }
  if (event.type === "TRANSFER") {
    const transferredFrom = readStringArray(event.transferred_from)
    const transferredTo = readStringArray(event.transferred_to)
    if (!transferredFrom?.length || !transferredTo?.length) return null
    return {
      ...common,
      kind: "transfer",
      transfer: { transferredFrom, transferredTo },
    }
  }
  if (typeof event.app_user_id !== "string" || event.app_user_id.length === 0) return null
  return { ...common, kind: "subscriber", appUserId: event.app_user_id }
}

async function fetchTransferSnapshots(
  transfer: { transferredFrom: string[]; transferredTo: string[] },
  apiKey: string,
  environment: RevenueCatEnvironment,
) {
  const transferredFrom = new Set(transfer.transferredFrom)
  const appUserIds = [...new Set([...transfer.transferredFrom, ...transfer.transferredTo])]
  return await Promise.all(
    appUserIds.map(async (appUserId) => ({
      appUserIds: [appUserId],
      ...(await fetchRevenueCatSnapshot(appUserId, apiKey, environment)),
      ...(transferredFrom.has(appUserId)
        ? { enabled: false, foil: false, vendor: false, store: false, transferRevocation: true }
        : {}),
    })),
  )
}

http.route({
  path: "/revenuecat/webhooks",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.REVENUECAT_WEBHOOK_AUTH || !env.REVENUECAT_SECRET_API_KEY)
      return new Response("RevenueCat is not configured", { status: 503 })
    if (!(await secretMatches(request.headers.get("authorization"), env.REVENUECAT_WEBHOOK_AUTH)))
      return new Response("Unauthorized", { status: 401 })
    const configuredEnvironment = revenueCatEnvironment(env.REVENUECAT_ENVIRONMENT)
    if (!configuredEnvironment)
      return new Response("RevenueCat environment is invalid", { status: 503 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return new Response("Invalid request", { status: 400 })
    }
    const event = readRevenueCatEvent(body)
    if (!event) return new Response("Invalid RevenueCat event", { status: 400 })
    const processed: boolean = await ctx.runQuery(internal.revenuecat.hasProcessedWebhook, {
      eventId: event.id,
    })
    if (processed) return new Response("ok", { status: 200 })

    try {
      const snapshots =
        event.kind === "test" || (event.environment && event.environment !== configuredEnvironment)
          ? []
          : event.kind === "transfer"
            ? await fetchTransferSnapshots(
                event.transfer,
                env.REVENUECAT_SECRET_API_KEY,
                configuredEnvironment,
              )
            : [
                await fetchRevenueCatCustomer(
                  event.appUserId,
                  env.REVENUECAT_SECRET_API_KEY,
                  configuredEnvironment,
                ),
              ]
      await ctx.runMutation(internal.revenuecat.commitSync, {
        environment: configuredEnvironment,
        snapshots,
        event: {
          id: event.id,
          timestampMs: event.timestampMs,
          environment: event.environment,
        },
      })
      return new Response("ok", { status: 200 })
    } catch (cause) {
      console.error("RevenueCat webhook sync failed", cause)
      return new Response("RevenueCat sync failed", { status: 502 })
    }
  }),
})

http.route({
  path: "/clerk/webhooks",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.CLERK_WEBHOOK_SIGNING_SECRET)
      return new Response("Webhook signing secret is not configured", { status: 503 })
    const body = await request.text()
    let payload: unknown
    try {
      payload = new Webhook(env.CLERK_WEBHOOK_SIGNING_SECRET).verify(body, {
        "svix-id": request.headers.get("svix-id") ?? "",
        "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
        "svix-signature": request.headers.get("svix-signature") ?? "",
      })
    } catch {
      return new Response("Invalid webhook signature", { status: 400 })
    }
    const event = asRecord(payload)
    if (event?.type === "user.created" || event?.type === "user.updated") {
      const data = asRecord(event.data)
      if (!data) return new Response("Clerk user event is missing its data", { status: 400 })
      const clerkUserId = typeof data.id === "string" ? data.id : undefined
      if (!clerkUserId) return new Response("Clerk user event is missing its id", { status: 400 })
      const username = typeof data.username === "string" ? data.username : ""
      const firstName = typeof data.first_name === "string" ? data.first_name : ""
      const lastName = typeof data.last_name === "string" ? data.last_name : ""
      const displayName = `${firstName} ${lastName}`.trim() || username
      await ctx.runMutation(internal.users.syncFromClerk, {
        clerkUserId,
        username,
        displayName,
        ...(typeof data.image_url === "string" ? { avatarUrl: data.image_url } : {}),
        ...(typeof data.updated_at === "number" ? { clerkUpdatedAt: data.updated_at } : {}),
      })
    }
    return new Response("ok", { status: 200 })
  }),
})

// why: Apollo calls this when Matthew replies on a card, so the reply reaches the player now instead of on the next 15-minute poll.
http.route({
  path: "/apollo/events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.APOLLO_HOOK_SECRET)
      return new Response("Apollo hook is not configured", { status: 503 })
    if (
      !(await secretMatches(
        request.headers.get("authorization"),
        `Bearer ${env.APOLLO_HOOK_SECRET}`,
      ))
    )
      return new Response("Unauthorized", { status: 401 })
    await ctx.scheduler.runAfter(0, internal.feedback.pullApollo, {})
    return new Response(null, { status: 204 })
  }),
})

http.route({
  path: "/rakazo/feedback",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!env.RAKAZO_REPLY_TOKEN)
      return new Response("Rakazo replies are not configured", { status: 503 })
    if (
      !(await secretMatches(
        request.headers.get("authorization"),
        `Bearer ${env.RAKAZO_REPLY_TOKEN}`,
      ))
    )
      return new Response("Unauthorized", { status: 401 })
    const body = asRecord(await request.json().catch(() => null))
    const action = body?.action
    if (
      typeof body?.requestId !== "string" ||
      (action !== "reply" && action !== "link_issue") ||
      typeof body.text !== "string"
    )
      return new Response('Send { requestId, action: "reply" | "link_issue", text }', {
        status: 400,
      })
    const result = await ctx.runMutation(internal.feedback.answerFromRakazo, {
      requestId: body.requestId,
      action,
      text: body.text,
    })
    return new Response(result, { status: { ok: 200, ignored: 422, not_found: 404 }[result] })
  }),
})

const rakazoMcpHandler = httpAction(async (ctx, request) => {
  if (!env.RAKAZO_REPLY_TOKEN)
    return new Response("Rakazo replies are not configured", { status: 503 })
  if (
    !(await secretMatches(request.headers.get("authorization"), `Bearer ${env.RAKAZO_REPLY_TOKEN}`))
  )
    return new Response("Unauthorized", { status: 401 })
  return await handleFeedbackMcp(request, (args) =>
    ctx.runMutation(internal.feedback.answerFromRakazo, args),
  )
})

for (const method of ["POST", "DELETE", "GET"] as const) {
  http.route({ path: "/rakazo/mcp", method, handler: rakazoMcpHandler })
}

function deckMcpConfig() {
  const resource = env.CLERK_MCP_RESOURCE_URL
  const issuerValue = env.CLERK_FRONTEND_API_URL
  if (!resource || !issuerValue) return null
  try {
    const resourceUrl = validateMcpResourceUrl(resource)
    const issuer = validateClerkIssuerDomain(issuerValue)
    return {
      resource: resourceUrl,
      issuer,
      metadataUrl: `${new URL(resourceUrl).origin}/.well-known/oauth-protected-resource/mcp`,
    }
  } catch {
    return null
  }
}

const protectedResourceMetadataHandler = httpAction(async (_ctx, request) => {
  const config = deckMcpConfig()
  if (!config) return new Response("Not Found", { status: 404 })
  if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 })
  return Response.json({
    resource: config.resource,
    authorization_servers: [config.issuer],
    bearer_methods_supported: ["header"],
    resource_name: "Scryve",
  })
})

function tcgplayerLink(name: string, productId?: number) {
  const base =
    productId === undefined
      ? `https://www.tcgplayer.com/search/magic/product?productLineName=magic&q=${encodeURIComponent(name)}`
      : `https://www.tcgplayer.com/product/${productId}`
  const template = env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL?.trim()
  if (!template) return { url: base, affiliate: false }
  const url = template.includes("{url}")
    ? template.replace("{url}", encodeURIComponent(base))
    : `${template}${template.includes("?") ? "&" : "?"}u=${encodeURIComponent(base)}`
  return { url, affiliate: true }
}

const deckMcpHandler = httpAction(async (ctx, request) => {
  const config = deckMcpConfig()
  if (!config) return new Response("MCP is not configured", { status: 503 })
  const unauthorized = () =>
    new Response("Unauthorized", {
      status: 401,
      headers: { "www-authenticate": `Bearer resource_metadata="${config.metadataUrl}"` },
    })
  let identity: Awaited<ReturnType<typeof ctx.auth.getUserIdentity>>
  try {
    identity = await ctx.auth.getUserIdentity()
  } catch {
    return unauthorized()
  }
  if (!identity) return unauthorized()

  const resolveCards = async (game: string, edits: readonly DeckCardEdit[]) => {
    const names = [...new Set(edits.map((edit) => edit.name.trim()))]
    const templates = new Map<string, ResolvedDeckCard>()
    if (game === DEFAULT_DECK_GAME && names.length > 0) {
      const { cards } = await ctx.runAction(api.cards.byNames, { names })
      for (const card of cards)
        templates.set(card.name.trim().toLowerCase(), {
          name: card.name,
          oracleId: card.oracleId,
          scryfallId: card.scryfallId,
        })
    } else {
      for (const name of names) {
        const cards = await ctx.runAction(api.cards.search, { query: name, game })
        const key = name.toLowerCase()
        const match = cards.find(
          (card) => "cardId" in card && card.name.trim().toLowerCase() === key,
        )
        if (match && "cardId" in match) {
          templates.set(key, {
            name: match.name,
            cardId: match.cardId,
            identityNamespace: match.identityNamespace,
            ...(match.providerCardId ? { providerCardId: match.providerCardId } : {}),
            ...(match.printingId ? { printingId: match.printingId } : {}),
            ...(match.category ? { category: match.category } : {}),
          })
        }
      }
    }
    const missing = names.filter((name) => !templates.has(name.toLowerCase()))
    if (missing.length > 0)
      throw new ConvexError({
        code: "unknown_card",
        message: `Unknown card${missing.length === 1 ? "" : "s"} in ${game}: ${missing.join(", ")}. Check names with search_cards.`,
      })
    return templates
  }

  const resolvedAdds = (edits: readonly DeckCardEdit[], templates: Map<string, ResolvedDeckCard>) =>
    edits.map((edit) => ({
      template: templates.get(edit.name.trim().toLowerCase())!,
      quantity: edit.quantity ?? 1,
      board: edit.board ?? "main",
    }))

  const resolvedRemoves = (edits: readonly DeckCardEdit[]) =>
    edits.map((edit) => ({
      name: edit.name,
      ...(edit.quantity === undefined ? {} : { quantity: edit.quantity }),
      board: edit.board ?? "main",
    }))

  return await handleDeckMcp(request, async (call) => {
    switch (call.name) {
      case "list_decks": {
        const { decks } = await ctx.runQuery(api.decks.listMine, { compact: true })
        return {
          decks: decks.map((deck) => ({
            deckId: deck._id,
            name: deck.name,
            format: deck.format,
            game: deck.game,
            cards: deck.cardQuantity ?? 0,
            ...(deck.latestVersionId ? { latestVersionId: deck.latestVersionId } : {}),
            updatedAt: deck.updatedAt,
          })),
        }
      }
      case "get_deck": {
        const detail = await ctx.runQuery(api.decks.detail, {
          deckId: call.deckId as Id<"decks">,
          ...(call.versionId ? { versionId: call.versionId as Id<"deckVersions"> } : {}),
        })
        return {
          deckId: detail.deck._id,
          name: detail.deck.name,
          format: detail.deck.format,
          game: detail.deck.game,
          ...(detail.deck.note ? { note: detail.deck.note } : {}),
          versions: detail.versions.map((version) => ({
            versionId: version._id,
            versionNumber: version.versionNumber,
            name: version.name,
            cardQuantity: version.cardQuantity,
          })),
          ...(detail.version ? { versionId: detail.version._id } : {}),
          cards: detail.cards.map((card) => ({
            name: card.name,
            quantity: card.quantity,
            ...(card.board ? { board: card.board } : {}),
            ...(card.section ? { section: card.section } : {}),
            ...(card.cardId ? { cardId: card.cardId } : {}),
            ...(card.printingId ? { printingId: card.printingId } : {}),
          })),
        }
      }
      case "search_cards": {
        const cards = await ctx.runAction(api.cards.search, {
          query: call.query,
          ...(call.game ? { game: call.game } : {}),
        })
        return {
          cards: cards.slice(0, 10).map((card) =>
            "cardId" in card
              ? {
                  name: card.name,
                  cardId: card.cardId,
                  setCode: card.setCode,
                  collectorNumber: card.collectorNumber,
                  type: card.typeLabel,
                  text: card.text,
                }
              : {
                  name: card.name,
                  scryfallId: card.scryfallId,
                  manaCost: card.manaCost,
                  typeLine: card.typeLine,
                  oracleText: card.oracleText,
                  setCode: card.setCode,
                  collectorNumber: card.collectorNumber,
                  colorIdentity: card.colorIdentity,
                },
          ),
        }
      }
      case "owned_cards":
        return await ctx.runQuery(internal.deckMcp.ownedCards, { names: call.names })
      case "find_owned_upgrades": {
        const deckId = call.deckId as Id<"decks">
        const detail = await ctx.runQuery(api.decks.detail, { deckId })
        if (detail.deck.game !== DEFAULT_DECK_GAME)
          throw new ConvexError({
            code: "unsupported_game",
            message: "Owned upgrade search currently supports Magic: The Gathering decks only.",
          })
        const versionId = (call.versionId as Id<"deckVersions"> | undefined) ?? detail.version?._id
        if (!versionId)
          throw new ConvexError({ code: "deck_version_not_found", message: "Deck has no version." })
        const current = await ctx.runQuery(api.decks.readVersion, { deckId, versionId })
        const context = deckFitContext({
          format: detail.deck.format,
          ...(detail.deck.identityColors === undefined
            ? {}
            : { identityColors: detail.deck.identityColors }),
          cards: current.cards,
        })
        const filters = {
          ...(call.minManaValue === undefined ? {} : { minManaValue: call.minManaValue }),
          ...(call.maxManaValue === undefined ? {} : { maxManaValue: call.maxManaValue }),
          ...(call.types === undefined ? {} : { types: call.types }),
          ...(call.onlyDeckColors === undefined ? {} : { onlyDeckColors: call.onlyDeckColors }),
        }
        type OwnedCardRow = {
          nameKey: string
          name: string
          quantity: number
          manaValue?: number
          typeLine?: string
          colorIdentity?: string
        }
        type CardIndexMeta = {
          nameKey: string
          manaValue?: number
          typeLine?: string
          colorIdentity?: string
          legalFormats: string[]
        }
        const owned: OwnedCardRow[] = []
        let cursor: string | null = null
        let truncated = false
        while (true) {
          const page: {
            page: OwnedCardRow[]
            isDone: boolean
            continueCursor: string
          } = await ctx.runQuery(internal.deckMcp.ownedCardsPage, {
            game: DEFAULT_DECK_GAME,
            paginationOpts: { numItems: 500, cursor },
          })
          owned.push(...page.page)
          if (page.isDone) break
          cursor = page.continueCursor
          if (owned.length >= 20000) {
            truncated = true
            break
          }
        }
        const missingKeys = owned
          .filter((row) => row.typeLine === undefined)
          .slice(0, 500)
          .map((row) => row.nameKey)
        const fallbackMetadata: CardIndexMeta[] =
          missingKeys.length > 0
            ? await ctx.runQuery(internal.deckMcp.cardIndexMetadata, { nameKeys: missingKeys })
            : []
        const fallbackByKey = new Map(fallbackMetadata.map((meta) => [meta.nameKey, meta]))
        const candidates: { row: (typeof owned)[number]; card: DeckFitCard }[] = []
        for (const row of owned) {
          const meta = fallbackByKey.get(row.nameKey)
          const manaValue = row.manaValue ?? meta?.manaValue
          const typeLine = row.typeLine ?? meta?.typeLine
          const colorIdentity = row.colorIdentity ?? meta?.colorIdentity
          const card: DeckFitCard = {
            name: row.name,
            ...(manaValue === undefined ? {} : { manaValue }),
            ...(typeLine === undefined ? {} : { typeLine }),
            ...(colorIdentity === undefined ? {} : { colorIdentity }),
            ...(meta?.legalFormats === undefined ? {} : { legalFormats: meta.legalFormats }),
          }
          if (cardFitsDeck(card, context, filters)) candidates.push({ row, card })
        }
        candidates.sort((left, right) => compareDeckFitCards(left.card, right.card))
        const capped = candidates.slice(0, 400)
        const freshMetadata: CardIndexMeta[] =
          capped.length > 0
            ? await ctx.runQuery(internal.deckMcp.cardIndexMetadata, {
                nameKeys: capped.map(({ row }) => row.nameKey),
              })
            : []
        const freshByKey = new Map(freshMetadata.map((meta) => [meta.nameKey, meta]))
        const cards: {
          name: string
          owned: number
          manaValue: number | null
          typeLine: string | null
          colorIdentity: string
        }[] = []
        for (const { row, card } of capped) {
          const meta = freshByKey.get(row.nameKey)
          if (!meta) continue
          const merged: DeckFitCard = {
            name: card.name,
            ...(meta.manaValue === undefined ? {} : { manaValue: meta.manaValue }),
            ...(meta.typeLine === undefined ? {} : { typeLine: meta.typeLine }),
            ...(meta.colorIdentity === undefined ? {} : { colorIdentity: meta.colorIdentity }),
            legalFormats: meta.legalFormats,
          }
          if (!cardFitsDeck(merged, context, filters)) continue
          cards.push({
            name: merged.name,
            owned: row.quantity,
            manaValue: merged.manaValue ?? null,
            typeLine: merged.typeLine ?? null,
            colorIdentity: merged.colorIdentity ?? "",
          })
          if (cards.length >= call.limit) break
        }
        return {
          deckId,
          versionId,
          format: detail.deck.format,
          identityColors: detail.deck.identityColors ?? null,
          cards,
          truncated,
        }
      }
      case "price_cards": {
        const result = await ctx.runAction(api.cardPrices.priceCards, {
          cards: call.cards,
        })
        const missing = result.cards.filter((card) => !card.found)
        if (missing.length > 0)
          throw new ConvexError({
            code: "unknown_card",
            message: `Unknown card${missing.length === 1 ? "" : "s"} in mtg: ${missing.map((card) => card.name).join(", ")}. Check names with search_cards.`,
          })
        const unmatched = result.cards
          .map((card, index) => ({ card, request: call.cards[index]! }))
          .filter(({ card }) => card.error === "printing_not_found")
        if (unmatched.length > 0) {
          const detail = unmatched
            .map(({ card, request }) => {
              const printing = request.printing
              if (!printing) return card.name
              return "scryfallId" in printing
                ? `${card.name} (scryfallId ${printing.scryfallId})`
                : `${card.name} (${printing.setCode} ${printing.collectorNumber})`
            })
            .join(", ")
          throw new ConvexError({
            code: "printing_not_found",
            message: `Printing not found for: ${detail}`,
          })
        }
        return {
          currency: "USD",
          priceSource: "tcgplayer",
          priceBasis:
            "TCGPlayer market price from Scryve's app price pack; cheapest matching printing unless a printing is given, adjusted by the condition multiplier",
          cards: result.cards.map((card) => {
            const printing = card.printing
            const link = tcgplayerLink(card.name, printing?.tcgplayerId)
            return {
              name: card.name,
              condition: card.condition,
              finish: card.finish,
              usd: card.priceCents === null ? null : card.priceCents / 100,
              priceAsOf: card.asOf === null ? null : new Date(card.asOf).toISOString(),
              printing: printing
                ? {
                    scryfallId: printing.scryfallId,
                    setCode: printing.setCode ?? null,
                    collectorNumber: printing.collectorNumber ?? null,
                    tcgplayerId: printing.tcgplayerId ?? null,
                  }
                : null,
              ...(card.error === "no_price_for_finish"
                ? { note: `No ${card.finish} price available for this card` }
                : {}),
              tcgplayerUrl: link.url,
              tcgplayerAffiliate: link.affiliate,
            }
          }),
        }
      }
      case "create_deck": {
        const game = assertDeckGame(call.game ?? "mtg")
        const format = assertDeckGameFormat(game, assertDeckFormat(call.format))
        const templates = await resolveCards(game, call.cards)
        const initial = applyDeckCardEdits([], {
          add: resolvedAdds(call.cards, templates),
          remove: [],
        })
        if ("error" in initial)
          throw new ConvexError({ code: "invalid_card_edit", message: initial.error })
        const created = await ctx.runMutation(api.decks.syncWrite, {
          id: crypto.randomUUID(),
          operationId: crypto.randomUUID(),
          expectedRevision: 0,
          name: call.deckName,
          format,
          game,
          note: call.note ?? "",
          deleted: false,
        })
        if ("status" in created)
          throw new ConvexError({ code: "deck_conflict", message: "Deck could not be created." })
        const detail = await ctx.runQuery(api.decks.detail, { deckId: created.deckId })
        const versionId = detail.version?._id
        if (!versionId)
          throw new ConvexError({
            code: "deck_version_not_found",
            message: "New deck has no version.",
          })
        const current = await ctx.runQuery(api.decks.readVersion, {
          deckId: created.deckId,
          versionId,
        })
        if (initial.cards.length === 0)
          return {
            deckId: created.deckId,
            versionId,
            revision: current.version.revision,
            cardCount: 0,
            cardQuantity: 0,
          }
        const saved = await ctx.runMutation(api.decks.syncVersionWrite, {
          deckId: created.deckId,
          versionId,
          operationId: crypto.randomUUID(),
          expectedRevision: current.version.revision,
          cards: initial.cards,
          returnConflict: true,
        })
        if ("status" in saved)
          throw new ConvexError({
            code: "deck_conflict",
            message: "Deck was created but its cards could not be saved; read the deck and retry.",
          })
        return {
          deckId: created.deckId,
          versionId: saved.versionId,
          revision: saved.revision,
          cardCount: saved.cardCount,
          cardQuantity: saved.cardQuantity,
        }
      }
      case "edit_deck_cards": {
        const deckId = call.deckId as Id<"decks">
        const detail = await ctx.runQuery(api.decks.detail, { deckId })
        const versionId = (call.versionId as Id<"deckVersions"> | undefined) ?? detail.version?._id
        if (!versionId)
          throw new ConvexError({ code: "deck_version_not_found", message: "Deck has no version." })
        const current = await ctx.runQuery(api.decks.readVersion, { deckId, versionId })
        const templates = await resolveCards(detail.deck.game, call.add)
        const edited = applyDeckCardEdits(current.cards.map(deckCardPayload), {
          add: resolvedAdds(call.add, templates),
          remove: resolvedRemoves(call.remove),
        })
        if ("error" in edited)
          throw new ConvexError({ code: "invalid_card_edit", message: edited.error })
        const saved = await ctx.runMutation(api.decks.syncVersionWrite, {
          deckId,
          versionId,
          operationId: crypto.randomUUID(),
          expectedRevision: current.version.revision,
          cards: edited.cards,
          returnConflict: true,
        })
        if ("status" in saved)
          throw new ConvexError({
            code: "deck_conflict",
            message: "Deck changed on another device. Read the deck again and retry.",
          })
        return {
          deckId,
          versionId: saved.versionId,
          revision: saved.revision,
          cardCount: saved.cardCount,
          cardQuantity: saved.cardQuantity,
        }
      }
    }
  })
})

for (const method of ["POST", "DELETE", "GET"] as const) {
  http.route({ path: "/mcp", method, handler: deckMcpHandler })
}
for (const path of [
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
]) {
  http.route({ path, method: "GET", handler: protectedResourceMetadataHandler })
}

export default http
