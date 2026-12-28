import { normalizeHttpsOrigin } from "@/utils/httpsOrigin"

const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/

export function isShareToken(value: string) {
  return SHARE_TOKEN.test(value)
}

export function shareUrl(origin: string, token: string) {
  const normalized = normalizeHttpsOrigin(origin)
  return normalized && isShareToken(token) ? `${normalized}/deck/${token}` : undefined
}

/** why: installed apps only claim /join and /deck links, so a search sits under /deck to open the app without a new store build. */
const SEARCH_PATH = "/deck/search"

export function searchUrl(origin: string, game: string, query: string) {
  const normalized = normalizeHttpsOrigin(origin)
  return normalized && `${normalized}${SEARCH_PATH}?${new URLSearchParams({ game, query })}`
}

export function sharedSearchPath(link: string, trustedOrigin: string | undefined) {
  const origin = normalizeHttpsOrigin(trustedOrigin)
  if (!origin) return undefined
  try {
    const url = new URL(link)
    return url.origin === origin && url.pathname === SEARCH_PATH
      ? `${SEARCH_PATH}${url.search}`
      : undefined
  } catch {
    return undefined
  }
}

export function sharedDeckToken(link: string, trustedOrigin: string | undefined) {
  const origin = normalizeHttpsOrigin(trustedOrigin)
  if (!origin) return undefined
  try {
    const url = new URL(link)
    if (url.origin !== origin || url.username || url.password || url.search || url.hash)
      return undefined
    const token = /^\/deck\/([A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1]
    return token && isShareToken(token) ? token : undefined
  } catch {
    return undefined
  }
}
