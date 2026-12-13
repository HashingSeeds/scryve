import { applyDevNetworkQuery } from "@/devtools/devNetwork"
import { normalizeInvitePayload } from "@/features/connected/inviteLinks"
import { sharedDeckToken } from "@/features/decks/shareLinks"
import { isPreviewBuild } from "@/features/lan/lanAvailability"
import { watchCodeFromLink } from "@/features/watch/watchLinks"

function isSafeInternalPath(path: string): boolean {
  if (path === "/") return true
  if (!path.startsWith("/") || path.startsWith("//")) return false
  if (/[\\?#%\u0000-\u001F\u007F]/.test(path)) return false
  return /^\/(?:[A-Za-z0-9_-]+\/?)+$/.test(path)
}

const DEV_LINK =
  /^(?:(?:scryve|count)(?:-dev|-preview)?:\/\/\/?|\/)dev\/(seed\/[a-z]+|auth|net)(\?[^#\s\u0000-\u001F\u007F]*)?$/

/** why: preview builds open `scryve-preview://preview/pr-123` and the pr-preview QR code, which qr.expo.dev can only encode as a development-client link. */
const PR_PREVIEW_LINK =
  /^(?:(?:scryve|count)-preview:\/\/(?:\/?preview\/|expo-development-client\/\?url=https:\/\/u\.expo\.dev\/[0-9a-f-]+\?channel-name=)|\/preview\/)(pr-[0-9]+)$/

// why: agents drive nearby games and events on devices they can't tap through these links, including release-mode preview builds. Events stop at the list, whose Host button asks before replacing an unsaved event.
const LAN_TEST_LINK =
  /^(?:(?:scryve|count)-(?:dev|preview):\/\/\/?|\/)(lan(?:\?(?:[A-Za-z0-9=&]|%[0-9A-Fa-f]{2})+)?|events\/nearby)$/

function devPath(path: string): { kind: string; query: string; route: string } | null {
  const match = DEV_LINK.exec(path)
  if (!match) return null
  const kind = match[1]
  const query = match[2] ?? ""
  return { kind, query, route: `/dev/${kind}${query}` }
}

function resolveDevNetRedirect(query: string, initial: boolean): string | null {
  applyDevNetworkQuery(query)
  const search = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query)
  const to = search.get("to")
  if (to && isSafeInternalPath(to)) return to
  // why: returning null on a warm link applies network shaping in place without dismissing active modals or popups.
  return initial ? "/" : null
}

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const trustedOrigin = process.env.EXPO_PUBLIC_INVITE_ORIGIN
  const sharedDeck = sharedDeckToken(path, trustedOrigin)
  if (sharedDeck) return `/deck/${sharedDeck}`
  const watch = watchCodeFromLink(path, trustedOrigin)
  if (watch) return `/watch/${watch}`
  const invite = normalizeInvitePayload(path, trustedOrigin)
  const seat = invite?.seat === undefined ? "" : `seat=${invite.seat}`
  if (invite?.kind === "token")
    return `/join/${encodeURIComponent(invite.token)}${seat && `?${seat}`}`
  if (invite?.kind === "code")
    return `/connected/join?code=${encodeURIComponent(invite.code)}${seat && `&${seat}`}${invite.nearby ? "&nearby=1" : ""}`
  const preview = PR_PREVIEW_LINK.exec(path)?.[1]
  if (preview) return `/preview/${preview}`
  const dev = __DEV__ ? devPath(path) : null
  if (dev) {
    if (dev.kind === "net") return resolveDevNetRedirect(dev.query, initial)
    return dev.route
  }
  const lan = __DEV__ || isPreviewBuild() ? LAN_TEST_LINK.exec(path) : null
  if (lan) return `/${lan[1]}`
  // Warm intents may preserve only a deliberately small absolute in-app route grammar.
  return !initial && isSafeInternalPath(path) ? path : "/"
}
