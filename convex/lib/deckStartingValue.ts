import { commanderLethalDamage } from "./gameRules"
import { MAX_DECK_CARDS } from "./policy"
import { identitySection, identityStartingValue } from "./systems"
import type { Id } from "../_generated/dataModel"
import type { QueryCtx } from "../_generated/server"

export async function deckStartingValue(
  ctx: QueryCtx,
  deckVersionId: Id<"deckVersions">,
  system: string | undefined,
  format: string | undefined,
) {
  const section = identitySection(system, format)
  if (!section?.startingValueFacet) return undefined
  const identity = await ctx.db
    .query("deckCards")
    .withIndex("by_deck_version_and_section", (query) =>
      query.eq("deckVersionId", deckVersionId).eq("section", section.id),
    )
    .first()
  if (!identity?.cardId || !identity.identityNamespace) return undefined
  const { cardId, identityNamespace } = identity
  const card = await ctx.db
    .query("gameCards")
    .withIndex("by_game_and_identity_namespace_and_card_id", (query) =>
      query
        .eq("game", identity.game ?? system ?? "")
        .eq("identityNamespace", identityNamespace)
        .eq("cardId", cardId),
    )
    .unique()
  return identityStartingValue(system, format, card?.facets)
}

/** why: every phone in a connected commander game needs to know when a seat's deck already names two attacking commanders (not a Background), without exposing that deck's card list. */
export async function deckHasPartners(
  ctx: QueryCtx,
  deckVersionId: Id<"deckVersions">,
  system: string | undefined,
  format: string | undefined,
) {
  if (commanderLethalDamage(system, format) === undefined) return false
  const bySection = await ctx.db
    .query("deckCards")
    .withIndex("by_deck_version_and_section", (query) =>
      query.eq("deckVersionId", deckVersionId).eq("section", "commander"),
    )
    .take(3)
  const commanders =
    bySection.length > 0
      ? bySection
      : (
          await ctx.db
            .query("deckCards")
            .withIndex("by_deck_version", (query) => query.eq("deckVersionId", deckVersionId))
            .take(MAX_DECK_CARDS)
        ).filter((card) => (card.section ?? card.board) === "commander")
  if (commanders.length !== 2) return false
  for (const card of commanders) {
    const exact = card.scryfallId
      ? await ctx.db
          .query("cardReferences")
          .withIndex("by_scryfall_id", (query) => query.eq("scryfallId", card.scryfallId!))
          .first()
      : null
    const typeLine =
      exact?.typeLine ??
      (
        await ctx.db
          .query("cardReferences")
          .withIndex("by_name", (query) => query.eq("name", card.name))
          .take(20)
      ).find((ref) => ref.typeLine)?.typeLine
    // why: without a known typeLine we could lock a Choose-a-Background deck into two marks, so require resolved non-Background types.
    if (!typeLine || /\bBackground\b/.test(typeLine)) return false
  }
  return true
}
