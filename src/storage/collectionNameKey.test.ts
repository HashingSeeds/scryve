import { collectionNameKey } from "./collectionNameKey"

it("ignores case and accents but keeps Japanese voicing marks", () => {
  expect(collectionNameKey("Éowyn")).toBe("eowyn")
  expect(collectionNameKey("ガラル")).not.toContain(collectionNameKey("カ"))
})
