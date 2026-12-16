export const REMOTE_RULES_GAMES = ["mtg", "fab", "onepiece", "gundam"] as const
export type RemoteRulesGame = (typeof REMOTE_RULES_GAMES)[number]

export type RulesSourcePointer = {
  game: RemoteRulesGame
  url: string
  version: string
}

export const REMOTE_RULES_TARGETS = {
  mtg: {
    kind: "discover-page",
    pageUrl: "https://magic.wizards.com/en/rules",
    allowedHost: "media.wizards.com",
    pathSuffix: ".txt",
  },
  fab: {
    kind: "head",
    url: "https://rules.fabtcg.com/txt/latest/en-fab-cr.txt",
    allowedHost: "rules.fabtcg.com",
  },
  onepiece: {
    kind: "head",
    url: "https://en.onepiece-cardgame.com/pdf/rule_comprehensive.pdf",
    allowedHost: "en.onepiece-cardgame.com",
  },
  gundam: {
    kind: "head",
    url: "https://www.gundam-gcg.com/en/pdf/comprehensiverules_en.pdf",
    allowedHost: "www.gundam-gcg.com",
  },
} as const

export function isRemoteRulesGame(game: string): game is RemoteRulesGame {
  return REMOTE_RULES_GAMES.some((candidate) => candidate === game)
}

export function isAllowedRulesSourceUrl(game: RemoteRulesGame, rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
    return false
  }
  const target = REMOTE_RULES_TARGETS[game]
  if (parsed.hostname.toLowerCase() !== target.allowedHost) return false
  if (target.kind === "head") return parsed.href === target.url
  return parsed.pathname.toLowerCase().endsWith(target.pathSuffix)
}

const MAGIC_COMP_RULES_RE =
  /https:\/\/media\.wizards\.com\/[^"'<>\\\s]+?MagicCompRules(?:%20| )+(\d{8})\.txt/gi

export function extractMagicRulesUrl(html: string): { url: string; version: string } | undefined {
  const normalized = html.replace(/\\u002[fF]/g, "/")
  let best: { url: string; version: string } | undefined
  for (const match of normalized.matchAll(MAGIC_COMP_RULES_RE)) {
    const version = match[1]
    const url = match[0].replace(/ /g, "%20")
    if (!isAllowedRulesSourceUrl("mtg", url)) continue
    if (!best || version > best.version) best = { url, version }
  }
  return best
}

export function extractHttpValidator(headers: Pick<Headers, "get">): string | undefined {
  const etag = headers.get("etag")?.trim()
  if (etag) return etag
  const modified = headers.get("last-modified")?.trim()
  return modified || undefined
}
