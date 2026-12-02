import Constants from "expo-constants"

import { normalizeHttpsOrigin } from "@/utils/httpsOrigin"

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,128}$/
export const INVITE_CODE_LENGTH = 6
const CODE_PATTERN = new RegExp(`^[A-Z0-9]{${INVITE_CODE_LENGTH}}$`)

export type InvitePayload = (
  { kind: "token"; token: string } | { kind: "code"; code: string; nearby?: true }
) & {
  seat?: number
}

const SEAT_SEARCH = /^\?seat=([1-9][0-9]{0,2})$/
const NEARBY_SEARCH = "?nearby"

function getAppScheme(): string {
  const configuredScheme = Constants.expoConfig?.scheme
  if (Array.isArray(configuredScheme)) return configuredScheme[0] ?? "scryve"
  return configuredScheme ?? "scryve"
}

function getTrustedAppSchemes(): string[] {
  const configuredScheme = Constants.expoConfig?.scheme
  const schemes = Array.isArray(configuredScheme)
    ? configuredScheme
    : configuredScheme
      ? [configuredScheme]
      : ["scryve"]
  return [...new Set([...schemes, "count"])]
}

export function normalizeManualCode(value: string): string | null {
  const code = value.trim().toUpperCase().replace(/[\s-]/g, "")
  return CODE_PATTERN.test(code) ? code : null
}

export function isInviteToken(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

export function normalizeInvitePayload(
  payload: string,
  trustedOrigin?: string,
): InvitePayload | null {
  const code = normalizeManualCode(payload)
  if (code) return { kind: "code", code }

  try {
    const url = new URL(payload)
    const isCustomScheme =
      getTrustedAppSchemes().some((scheme) => url.protocol === `${scheme}:`) &&
      url.hostname === "join"
    const normalizedOrigin = normalizeHttpsOrigin(trustedOrigin)
    const isTrustedHttps =
      url.protocol === "https:" && !!normalizedOrigin && url.origin === normalizedOrigin
    if (!isCustomScheme && !isTrustedHttps) return null
    if (url.username || url.password || url.hash) return null
    const nearby = isCustomScheme && url.search === NEARBY_SEARCH
    const seatMatch = url.search && !nearby ? SEAT_SEARCH.exec(url.search) : null
    if (url.search && !seatMatch && !nearby) return null
    const seat = seatMatch ? { seat: Number(seatMatch[1]) } : {}
    if (isCustomScheme) {
      const codeMatch = url.pathname.match(new RegExp(`^/([A-Za-z0-9]{${INVITE_CODE_LENGTH}})$`))
      if (codeMatch) {
        const pathCode = normalizeManualCode(codeMatch[1])
        if (!pathCode) return null
        return nearby
          ? { kind: "code", code: pathCode, nearby }
          : { kind: "code", code: pathCode, ...seat }
      }
      const tokenMatch = nearby ? null : url.pathname.match(/^\/([A-Za-z0-9_-]{43,128})$/)
      return tokenMatch ? { kind: "token", token: tokenMatch[1], ...seat } : null
    }
    const tokenMatch = url.pathname.match(/^\/join\/([A-Za-z0-9_-]{43,128})$/)
    return tokenMatch ? { kind: "token", token: tokenMatch[1], ...seat } : null
  } catch {
    return null
  }
}

export function buildInviteUrl(origin: string, token: string): string | null {
  if (!isInviteToken(token)) return null
  try {
    const normalizedOrigin = normalizeHttpsOrigin(origin)
    if (!normalizedOrigin) return null
    const url = new URL(normalizedOrigin)
    url.pathname = `/join/${encodeURIComponent(token)}`
    return url.toString()
  } catch {
    return null
  }
}

/** why: a `seat` QR claims that seat of an imported game. Apps that predate it reject the `?` and say the invite is invalid, so the code stays printed beside it. */
export function buildInviteQrPayload(
  token: string,
  manualCode?: string,
  seat?: number,
): string | null {
  const scheme = getAppScheme()
  const code = manualCode ? normalizeManualCode(manualCode) : null
  const id = code ?? (isInviteToken(token) ? token : null)
  if (!id) return null
  return `${scheme}://join/${id}${seat === undefined ? "" : `?seat=${seat}`}`
}

/** why: a nearby QR says so, so a guest's app looks for the host on its Wi-Fi instead of asking the server. Apps that predate it reject the `?` and say the invite is invalid, so the code stays printed beside it. */
export function buildNearbyQrPayload(code: string): string {
  return `${getAppScheme()}://join/${code}${NEARBY_SEARCH}`
}
