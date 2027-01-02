import { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api"
import type { LocalCard } from "../../../convex/lib/localCards"

/** why: undefined means the stored cards are still current. */
export async function fetchConvexLocalCards(
  game: "riftbound",
  storedVersion: string | undefined,
  deploymentUrl = process.env.EXPO_PUBLIC_CONVEX_URL?.trim(),
): Promise<{ version: string; cards: LocalCard[] } | undefined> {
  if (!deploymentUrl) throw new Error("Offline cards unavailable (no Convex deployment)")
  const client = new ConvexHttpClient(deploymentUrl)
  const cards: LocalCard[] = []
  let version: string | undefined
  let cursor: string | null = null
  do {
    const page = await readPage(client, { game, storedVersion, cursor })
    if (page.status === "unchanged") return undefined
    if (page.status === "unavailable" || (version && page.version !== version))
      throw new Error("Offline cards unavailable (catalog is syncing)")
    version = page.version
    cards.push(...page.cards)
    cursor = page.cursor
  } while (cursor)
  return { version, cards }
}

const readPage = (
  client: ConvexHttpClient,
  args: { game: "riftbound"; storedVersion?: string; cursor: string | null },
) => client.query(api.cardCatalog.localCards, args)
