import { currentScryfallImageUrl } from "./scryfallImages"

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
