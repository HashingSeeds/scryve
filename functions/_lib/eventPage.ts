import type { FunctionReturnType } from "convex/server"

import type { api } from "../../convex/_generated/api"

export type EventPage = NonNullable<FunctionReturnType<typeof api.events.page>>

export interface Env {
  ASSETS: Fetcher
}

// why: Pages previews each get their own Convex deployment, known only at build time, so the build writes it beside the site.
async function convexUrl(request: Request, env: Env) {
  const config = await env.ASSETS.fetch(new URL("/app-config.json", request.url))
  const { convexUrl } = await config.json<{ convexUrl: string }>()
  return convexUrl
}

export async function loadEventPage(request: Request, env: Env, slug: string) {
  const response = await fetch(`${await convexUrl(request, env)}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "events:page", args: { slug }, format: "json" }),
  })
  if (!response.ok) throw new Error(`Convex answered ${response.status}`)
  const result = await response.json<{ status: string; value?: EventPage | null }>()
  if (result.status !== "success") throw new Error("Convex query failed")
  return result.value ?? null
}

export const gameLine = (page: EventPage) =>
  [...page.game, page.structure, page.bestOf && `Best of ${page.bestOf}`]
    .filter(Boolean)
    .join(" · ")

export function whenText(page: EventPage) {
  if (page.startsAt === null) return null
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: page.timeZone ?? "UTC" }).format(
      page.startsAt ?? undefined,
    )
  return `${format({ weekday: "short", month: "short", day: "numeric" })} · ${format({ hour: "numeric", minute: "2-digit", timeZoneName: "short" })}`
}

export const summary = (page: EventPage) =>
  [whenText(page), page.venue, gameLine(page)].filter(Boolean).join(" · ")

export const slugOf = (params: Record<string, string | string[]>) => String(params.slug)
