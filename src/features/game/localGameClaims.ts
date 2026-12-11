import type { LocalGameMatch, LocalGameSummary } from "./types"

export interface ClaimDecision {
  id: string
  claim: boolean
  meSeat?: number
}

export interface ClaimUnit {
  id: string
  games: LocalGameSummary[]
  match?: LocalGameMatch
}

export function claimUnitId(game: LocalGameSummary) {
  return game.match?.id ?? game.id
}

export function claimableLocalGames(
  games: readonly LocalGameSummary[],
  ownerId: string,
): LocalGameSummary[] {
  return games.filter(
    (game) =>
      game.status === "finished" &&
      game.account === undefined &&
      !game.skippedBy?.includes(ownerId),
  )
}

export function claimableLocalUnits(
  games: readonly LocalGameSummary[],
  ownerId: string,
  deferred: ReadonlySet<string> = new Set(),
): ClaimUnit[] {
  const units = new Map<string, LocalGameSummary[]>()
  for (const game of claimableLocalGames(games, ownerId)) {
    const id = claimUnitId(game)
    units.set(id, [...(units.get(id) ?? []), game])
  }
  // why: a match with a new game since "Not now" comes back whole, or its earlier games would be left out.
  const undecided = [...units].filter(([, members]) => members.some(({ id }) => !deferred.has(id)))
  return undecided.map(([id, members]) => {
    const ordered = [...members].sort((left, right) => left.finishedAt - right.finishedAt)
    const latest = ordered[ordered.length - 1]
    return { id, games: ordered, ...(latest.match ? { match: latest.match } : {}) }
  })
}

export function localGameVisibleTo(game: LocalGameSummary, viewerId?: string): boolean {
  // why: a signed-out game keeps a stable device owner so its deck can attach, but it stays visible on this device like an unclaimed game.
  if (game.account)
    return game.account.ownerId === viewerId || isDeviceGameOwner(game.account.ownerId)
  return viewerId === undefined || !game.skippedBy?.includes(viewerId)
}

/** why: device ids are created as `device_<hex>` while account ids come from Clerk, so the prefix tells them apart. */
export function isDeviceGameOwner(ownerId: string): boolean {
  return ownerId.startsWith("device_")
}

export function placeholderDeckKey({
  ownerId,
  name,
  system,
  format,
}: {
  ownerId: string
  name: string
  system?: string
  format?: string
}) {
  return ["placeholder", ownerId, system ?? "", format ?? "", name].join(":")
}

export function parsePlaceholderDeckKey(deckKey: string | undefined) {
  if (!deckKey?.startsWith("placeholder:")) return undefined
  const [, ownerId, ...rest] = deckKey.split(":")
  const [system, format, ...nameParts] = rest.reverse()
  const name = nameParts.reverse().join(":")
  if (!ownerId || !name || !system || !format) return undefined
  // why: a name-only placeholder never became a deck, so publish keeps the name and drops the key the server would reject.
  const keySeed = `${ownerId}:${name}:${system}:${format}`
  let hash = 0
  for (let index = 0; index < keySeed.length; index += 1)
    hash = (hash * 31 + keySeed.charCodeAt(index)) >>> 0
  return {
    ownerId,
    name,
    ...(system ? { system } : {}),
    ...(format ? { format } : {}),
    stableKey: `placeholder-${hash.toString(36)}`,
  }
}

export function applyClaimDecisions(
  games: readonly LocalGameSummary[],
  ownerId: string,
  decisions: readonly ClaimDecision[],
): LocalGameSummary[] {
  const byId = new Map(decisions.map((decision) => [decision.id, decision]))
  return games.map((game) => {
    const decision = byId.get(claimUnitId(game))
    // why: a game another account claimed meanwhile stays theirs even if this picker still listed it.
    if (!decision || game.account || game.status !== "finished") return game
    if (!decision.claim)
      return game.skippedBy?.includes(ownerId)
        ? game
        : { ...game, skippedBy: [...(game.skippedBy ?? []), ownerId] }
    const me = decision.meSeat === undefined ? undefined : game.players[decision.meSeat]
    return {
      ...game,
      account: { ownerId, ...(me ? { mePlayerId: me.id } : {}) },
      publish: "pending",
      ...(game.match?.result ? { matchPublish: "pending" } : {}),
    }
  })
}
