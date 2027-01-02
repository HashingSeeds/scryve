import { matchingFixes } from "./supportItems"

it("offers the fix a message asks for, whatever else it says", () => {
  expect(matchingFixes("How do I cancel my subscription?")).toEqual(["manage"])
  expect(matchingFixes("delete my account")).toEqual(["deleteAccount"])
  expect(matchingFixes("I paid on my iPhone and my Android still says free")).toEqual(["restore"])
})

it("offers nothing for a message about the game", () => {
  expect(matchingFixes("The game freezes and I can sometimes see the wrong life total")).toEqual([])
  expect(matchingFixes("")).toEqual([])
})
