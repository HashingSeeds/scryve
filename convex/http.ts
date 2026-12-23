import { httpRouter } from "convex/server"
import { Webhook } from "svix"

import { internal } from "./_generated/api"
import { env, httpAction } from "./_generated/server"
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

export default http
