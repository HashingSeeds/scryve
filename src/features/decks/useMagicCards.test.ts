import { act, renderHook, waitFor } from "@testing-library/react-native"

import { saveString } from "@/utils/storage"

import { clearMagicCardsCache, useMagicCards } from "./useMagicCards"

const mockSaved = JSON.stringify({
  version: "1",
  cards: [
    {
      scryfallId: "bolt",
      oracleId: "bolt",
      name: "Lightning Bolt",
      commanderEligibility: "ineligible",
      commanderLegality: "legal",
      colorIdentity: "R",
      legalFormats: ["modern"],
      textKey: "lightning bolt deals 3 damage to any target",
    },
  ],
})
jest.unmock("./useMagicCards")
jest.mock("./magicCardsFile", () => ({
  savedMagicCards: () => async () => mockSaved,
  saveMagicCards: async () => {},
}))

test("a saved card file from before effects is used while the newer one is still loading", async () => {
  saveString("scryve.cards.mtg-dataset.v1", JSON.stringify({ checkedAt: Date.now() }))
  let answer: (response: Response) => void = () => {}
  const fetcher = jest
    .spyOn(globalThis, "fetch")
    .mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const { result, unmount } = await renderHook(() => useMagicCards("mtg"))
  await waitFor(() => expect(result.current?.byName.has("Lightning Bolt")).toBe(true))
  expect(fetcher).toHaveBeenCalledTimes(1)

  const newer = { ...JSON.parse(mockSaved), effectIndex: { burn: "0" } }
  await act(async () =>
    answer({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(newer),
      headers: new Headers(),
    } as Response),
  )
  expect(result.current?.effectIndex.size).toBe(1)
  await unmount()
  clearMagicCardsCache()
  fetcher.mockRestore()
})
