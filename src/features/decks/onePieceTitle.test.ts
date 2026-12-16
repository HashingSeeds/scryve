import { cardNameIndex, namesFromCardTop } from "./cardNameMatch"

describe("One Piece title-band name selection", () => {
  const index = cardNameIndex(["Portgas.D.Ace", "Whitebeard Pirates", "Trafalgar Law"])

  it("takes the first name after the category line, not the affiliation below it", () => {
    const rows = [["7LEADER"], ["Portgas.D.Ace"], ["Whitebeard Pirates"]]
    expect(namesFromCardTop(index, rows, "onepiece").match?.name).toBe("Portgas.D.Ace")
  })

  it("drops a name matched above the category line when no name follows it", () => {
    const rows = [["Whitebeard Pirates"], ["7LEADER"]]
    expect(namesFromCardTop(index, rows, "onepiece").match).toBeUndefined()
  })

  it("falls back to the lowest match when the category line is missed", () => {
    const rows = [["Portgas.D.Ace"], ["Whitebeard Pirates"]]
    expect(namesFromCardTop(index, rows, "onepiece").match?.name).toBe("Whitebeard Pirates")
  })

  it("discards every pre-category match, including the last one, when nothing follows the category line", () => {
    const rows = [["Portgas.D.Ace"], ["Whitebeard Pirates"], ["7LEADER"]]
    expect(namesFromCardTop(index, rows, "onepiece").match).toBeUndefined()
  })

  it("leaves Magic and Yu-Gi-Oh lowest-wins selection unchanged", () => {
    const rows = [["Sol Ring"], ["Sol Talisman"]]
    const magicIndex = cardNameIndex(["Sol Ring", "Sol Talisman"])
    expect(namesFromCardTop(magicIndex, rows, "magic").match?.name).toBe("Sol Talisman")
  })
})
