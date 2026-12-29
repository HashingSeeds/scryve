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
