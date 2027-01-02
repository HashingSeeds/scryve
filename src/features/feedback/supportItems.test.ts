import { isAboutAccount, matchingFixes } from "./supportItems"

it("offers the fix a message asks for, whatever else it says", () => {
  expect(matchingFixes("How do I cancel my subscription?")).toEqual(["manage"])
  expect(matchingFixes("I can't sign in")).toEqual(["signIn"])
  expect(matchingFixes("delete my account")).toEqual(["deleteAccount"])
  expect(matchingFixes("I paid on my iPhone and my Android still says free")).toEqual(["restore"])
})

it("offers nothing for a message about the game", () => {
  expect(matchingFixes("The game freezes and I can sometimes see the wrong life total")).toEqual([])
  expect(matchingFixes("")).toEqual([])
})

it("asks for the account only when a message is about a payment or an account", () => {
  expect(isAboutAccount("I was charged twice")).toBe(true)
  expect(isAboutAccount("Pro is gone on my new phone")).toBe(true)
  expect(isAboutAccount("How do I cancel my subscription?")).toBe(true)
  expect(isAboutAccount("The timer keeps running after the game ends")).toBe(false)
})
