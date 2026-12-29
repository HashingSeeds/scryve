import { copiedScryfallImage, currentScryfallImageUrl } from "./scryfallImages"

const card = "front/8/f/8fbad0dd-5f74-40c0-9e3e-c06be8eabb14"

it.each([
  [`small/${card}.jpg?1792508313`, `thumb/${card}.webp?1792508313`],
  [`large/${card}.jpg`, `display/${card}.webp`],
  [`art_crop/${card}.jpg`, `art/${card}.webp`],
  [`normal/${card}.jpg?1`, `normal/${card}.jpg?1`],
  [`thumb/${card}.webp`, `thumb/${card}.webp`],
])("maps %s to a size Scryfall still serves", (saved, current) => {
  expect(currentScryfallImageUrl(`https://cards.scryfall.io/${saved}`)).toBe(
    `https://cards.scryfall.io/${current}`,
  )
})

it("leaves other hosts alone", () => {
  const url = "https://ygo-images.scryve.sow.care/small/1.jpg"
  expect(currentScryfallImageUrl(url)).toBe(url)
})

it("gives a changed image a new copy, so the old art is never shown for it", () => {
  const copyOf = (version: number) =>
    copiedScryfallImage(`https://cards.scryfall.io/normal/${card}.jpg?${version}`)?.url
  expect(copyOf(1)).toBe(`https://mtg-images.scryve.sow.care/grid/${card}-1.webp`)
  expect(copyOf(2)).toBe(`https://mtg-images.scryve.sow.care/grid/${card}-2.webp`)
})

it.each([
  [`small/${card}.jpg?1`, `thumb/${card}.webp?1`],
  [`normal/${card}.jpg?1`, `grid/${card}.webp?1`],
])("shares one copy between %s and %s", (jpeg, webp) => {
  const copy = copiedScryfallImage(`https://cards.scryfall.io/${jpeg}`)
  expect(copy).toBeDefined()
  expect(copiedScryfallImage(`https://cards.scryfall.io/${webp}`)).toEqual(copy)
})
