import { ImageResponse } from "@cf-wasm/og/workerd"

import { gameLine, loadEventPage, slugOf, whenText, type Env } from "../../_lib/eventPage"

const WIDTH = 1200
const HEIGHT = 630
const ACCENT = "#E8C1B4"

interface VNode {
  type: string
  props: {
    style?: Record<string, unknown>
    children?: string | VNode | VNode[]
    [prop: string]: unknown
  }
}

const box = (style: Record<string, unknown>, children?: VNode["props"]["children"]): VNode => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children },
})

// why: satori fetches image URLs itself and refuses private addresses; reading the photo here also lets a missing one fall back to the plain card.
async function coverDataUrl(url: string) {
  const response = await fetch(url)
  if (!response.ok) return null
  const bytes = new Uint8Array(await response.arrayBuffer())
  let binary = ""
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return `data:${response.headers.get("content-type") ?? "image/jpeg"};base64,${btoa(binary)}`
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const page = await loadEventPage(request, env, slugOf(params))
  if (!page) return new Response("Not found", { status: 404 })
  // why: rendering costs far more CPU than a cache read, and Pages doesn't cache Function responses, so each version renders once per location.
  const key = new Request(
    new URL(`/events/${slugOf(params)}/card.png?v=${page.version}`, request.url),
  )
  const cached = await caches.default.match(key)
  if (cached) return cached
  const font = async (name: string) =>
    (await env.ASSETS.fetch(new URL(`/fonts/${name}.ttf`, request.url))).arrayBuffer()
  const [regular, bold] = await Promise.all([font("Rubik-Regular"), font("Rubik-Bold")])
  const details = [whenText(page), page.venue].filter(Boolean).join(" · ")
  const photo = page.coverUrl ? await coverDataUrl(page.coverUrl).catch(() => null) : null
  const cover: VNode[] = photo
    ? [
        {
          type: "img",
          props: {
            src: photo,
            width: WIDTH,
            height: HEIGHT,
            style: {
              position: "absolute",
              top: 0,
              left: 0,
              width: WIDTH,
              height: HEIGHT,
              objectFit: "cover",
            },
          },
        },
        box({
          position: "absolute",
          top: 0,
          left: 0,
          width: WIDTH,
          height: HEIGHT,
          backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.9) 75%)",
        }),
      ]
    : []
  const render = (cover: VNode[]) =>
    ImageResponse.async(
      box(
        {
          width: WIDTH,
          height: HEIGHT,
          position: "relative",
          flexDirection: "column",
          justifyContent: "flex-end",
          padding: 64,
          color: "#FFFFFF",
          fontFamily: "Rubik",
          backgroundImage: "linear-gradient(135deg, #3A2621 0%, #0B0B0B 70%)",
        },
        [
          ...cover,
          box(
            { fontSize: 28, color: ACCENT, letterSpacing: 2, textTransform: "uppercase" },
            gameLine(page),
          ),
          box(
            {
              fontSize: page.name.length > 32 ? 72 : 92,
              fontWeight: 700,
              lineHeight: 1.05,
              marginTop: 12,
            },
            page.name,
          ),
          ...(details ? [box({ fontSize: 36, marginTop: 20 }, details)] : []),
          box(
            {
              position: "absolute",
              top: 56,
              right: 64,
              fontSize: 30,
              fontWeight: 700,
              color: ACCENT,
            },
            "Scryve",
          ),
        ],
      ),
      {
        width: WIDTH,
        height: HEIGHT,
        fonts: [
          { name: "Rubik", data: regular, weight: 400 },
          { name: "Rubik", data: bold, weight: 700 },
        ],
      },
    )
  // why: a photo resvg can't decode would fail the whole card, so it falls back to the plain one.
  const response = await render(cover).catch(() => render([]))
  // why: a cover fetch that failed may work on the next request, so that card isn't cached.
  if (page.coverUrl && !photo) {
    response.headers.set("cache-control", "no-store")
    return response
  }
  response.headers.set("cache-control", "public, max-age=86400")
  waitUntil(caches.default.put(key, response.clone()))
  return response
}
