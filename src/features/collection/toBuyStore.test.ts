import { storage } from "@/utils/storage"

import { LOCAL_COLLECTION_SCOPE, setCollectionScope } from "./collectionStore"
import { addToToBuy, decideToBuyClaim, listToBuy, unclaimedToBuy } from "./toBuyStore"

const quantities = () => listToBuy("mtg").map(({ name, quantity }) => [name, quantity])

function saveSignedOut(names: string[]) {
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  for (const name of names) addToToBuy("mtg", { name, quantity: 1 })
}

describe("To buy list after signing in", () => {
  beforeEach(() => storage.clearAll())
  afterEach(() => {
    jest.restoreAllMocks()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
  })

  it("moves the signed-out list into the account's own list", () => {
    setCollectionScope("account-add")
    addToToBuy("mtg", { name: "Sol Ring", quantity: 2 })
    saveSignedOut(["Sol Ring", "Counterspell"])
    expect(unclaimedToBuy()).toBeUndefined()

    setCollectionScope("account-add")
    decideToBuyClaim(unclaimedToBuy()!, "add")

    expect(quantities()).toEqual([
      ["Sol Ring", 3],
      ["Counterspell", 1],
    ])
    expect(unclaimedToBuy()).toBeUndefined()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(quantities()).toEqual([])
  })

  it("starts a new list, keeps the signed-out one, and asks again only about later cards", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000)
    saveSignedOut(["Sol Ring"])
    setCollectionScope("account-new")
    decideToBuyClaim(unclaimedToBuy()!, "keep")
    expect(quantities()).toEqual([])
    expect(unclaimedToBuy()).toBeUndefined()

    now.mockReturnValue(2_000)
    saveSignedOut(["Counterspell"])
    expect(quantities()).toEqual([
      ["Sol Ring", 1],
      ["Counterspell", 1],
    ])
    setCollectionScope("account-new")
    expect(unclaimedToBuy()?.entries.map(({ entry }) => entry.name)).toEqual(["Counterspell"])
  })
})
