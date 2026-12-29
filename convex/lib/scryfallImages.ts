export const SCRYFALL_IMAGE_ORIGIN = "https://cards.scryfall.io"

const RETIRED_SIZES: Record<string, string> = {
  small: "thumb",
  large: "display",
  border_crop: "crop",
  art_crop: "art",
}

/** why: Scryfall removed these JPEG sizes on January 1, 2027, but saved decks, collections and catalogs still hold their URLs. */
export function currentScryfallImageUrl(url: string): string {
  const match =
    /^https:\/\/cards\.scryfall\.io\/(small|large|border_crop|art_crop)\/(.+)\.jpg(\?.*)?$/.exec(
      url,
    )
  if (!match) return url
  const [, size, path, version = ""] = match
  return `${SCRYFALL_IMAGE_ORIGIN}/${RETIRED_SIZES[size]}/${path}.webp${version}`
}

export function scryfallImages(imageUris: Record<string, unknown> | null | undefined): {
  imageUrl?: string
  smallImageUrl?: string
} {
  const imageUrl = imageUris?.jpeg
  const smallImageUrl = imageUris?.thumb
  return {
    ...(typeof imageUrl === "string" && imageUrl ? { imageUrl } : {}),
    ...(typeof smallImageUrl === "string" && smallImageUrl ? { smallImageUrl } : {}),
  }
}

const IMAGE_COPY_ORIGIN = "https://mtg-images.scryve.sow.care"
const COPIED_SIZES: Record<string, string> = {
  normal: "grid",
  grid: "grid",
  small: "thumb",
  thumb: "thumb",
}

/** why: the key holds Scryfall's version, so a changed image misses our copy and loads from Scryfall until the next sync, never showing the old one. */
export function copiedScryfallImage(url: string) {
  const match =
    /^https:\/\/cards\.scryfall\.io\/(normal|grid|small|thumb)\/(front\/.+)\.(?:jpg|webp)\?(\d+)$/.exec(
      url,
    )
  if (!match) return undefined
  const [, size, path, version] = match
  const key = `${COPIED_SIZES[size]}/${path}-${version}.webp`
  return {
    key,
    url: `${IMAGE_COPY_ORIGIN}/${key}`,
    sourceUrl: `${SCRYFALL_IMAGE_ORIGIN}/${COPIED_SIZES[size]}/${path}.webp?${version}`,
  }
}
