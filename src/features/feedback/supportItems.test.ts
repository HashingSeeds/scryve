import { matchesWords } from "./supportItems"

it("keeps a Hindi word whole, so its vowel signs don't split it into letters that match anything", () => {
  expect(matchesWords("बग की रिपोर्ट करें", "प्रो")).toBe(false)
  expect(matchesWords("Scryve प्रो रिस्टोर करें", "प्रो")).toBe(true)
})
