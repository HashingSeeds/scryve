import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

export type NearestPicture = { id: string; score: number }

export type CardPicture = {
  score: (printingIds: readonly string[]) => readonly (number | undefined)[]
  nearest: readonly NearestPicture[]
}

export type PictureMatch = {
  printing: CatalogPrinting
  closest: string[]
  sure: boolean
}

const LIKELY_PRINTINGS = 3
const SURE_LEAD = 0.05
// why: a misread name still has a printing that looks best, but the card in view looks far more like another card.
const FAR_FROM_NEAREST = 0.08
// why: a read set and number leaves only stamped, promo and List copies of one card, whose pictures differ less than two sets' do.
const SURE_LEAD_SAME_NUMBER = 0.03

const baseNumber = (collectorNumber: string) =>
  (collectorNumber.split("-").at(-1) ?? "").toLowerCase().replace(/[ps★†]+$/, "")

const baseSet = ({ setCode, collectorNumber }: CatalogPrinting) =>
  setCode === "plst"
    ? (collectorNumber.split("-")[0] ?? "").toLowerCase()
    : setCode.length === 4 && setCode.startsWith("p")
      ? setCode.slice(1)
      : setCode

/** why: The List and promo-stamped copies print the original's set and number, so text alone can't tell them from it. */
export const printsSameCode = (a: CatalogPrinting, b: CatalogPrinting) =>
  baseNumber(a.collectorNumber) === baseNumber(b.collectorNumber) && baseSet(a) === baseSet(b)

/** why: reprints that share a picture score alike, so a close call is not sure and what was read decides. */
export function matchPicture(
  candidates: readonly CatalogPrinting[],
  picture: CardPicture,
  codeRead: boolean,
): PictureMatch | undefined {
  const scores = picture.score(candidates.map((candidate) => candidate.printingId))
  const ranked = candidates
    .flatMap((printing, index) => {
      const value = scores[index]
      return value === undefined ? [] : [{ printing, score: value }]
    })
    .sort((a, b) => b.score - a.score)
  const [best, next] = ranked
  const [nearest] = picture.nearest
  // why: `nearest` was scored on this frame alone, so its card is scored again on the averaged views the candidates used.
  const nearestScore = nearest && picture.score([nearest.id])[0]
  if (!best) return undefined
  return {
    printing: best.printing,
    closest: ranked.slice(0, LIKELY_PRINTINGS).map(({ printing }) => printing.printingId),
    sure: Boolean(
      next &&
      best.score - next.score > (codeRead ? SURE_LEAD_SAME_NUMBER : SURE_LEAD) &&
      best.score > (nearestScore ?? 0) - FAR_FROM_NEAREST,
    ),
  }
}

const SURE_NAME_LEAD = 0.08
// why: a hand, a card back or a blurred frame still has a nearest card, but only a weak one.
const SURE_NAME_SCORE = 0.55

export function nameFromPicture(game: string, { nearest }: CardPicture): string | undefined {
  const [best, ...rest] = nearest
  if (!best || best.score < SURE_NAME_SCORE) return undefined
  const printings = catalogDb.getPrintingsBatch(
    game,
    nearest.map(({ id }) => id),
  )
  const nameOf = (id: string) => printings.get(id)?.name
  const name = nameOf(best.id)
  if (!name) return undefined
  const rival = rest.find(({ id }) => nameOf(id) !== name)
  // why: a list full of one card's printings hides the next card, and the last score is the most it could have.
  const rivalScore = rival?.score ?? rest.at(-1)?.score
  return rivalScore !== undefined && best.score - rivalScore > SURE_NAME_LEAD ? name : undefined
}
