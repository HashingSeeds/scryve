import { Alert, Linking } from "react-native"

import { GAME_RULES, openRules } from "./gameRules"
import { SYSTEMS } from "../../../convex/lib/systems"

it("openRules opens a link game's page and shows text rules in the app", () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const showText = jest.fn()
  openRules(GAME_RULES.riftbound, showText)
  expect(openURL).toHaveBeenCalledWith(GAME_RULES.riftbound.pageUrl)
  expect(showText).not.toHaveBeenCalled()
  openRules(GAME_RULES.mtg, showText)
  expect(showText).toHaveBeenCalledTimes(1)
  expect(openURL).toHaveBeenCalledTimes(1)
})

it("openRules tells the player when the official page can't open", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no browser"))
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
  openRules(GAME_RULES.riftbound)
  await new Promise(process.nextTick)
  expect(alert).toHaveBeenCalledWith(expect.any(String), GAME_RULES.riftbound.pageUrl)
})

it("Gundam ships a Bandai PDF source the freshness checker tracks", () => {
  const rules = GAME_RULES.gundam
  expect(rules).toMatchObject({
    kind: "text",
    format: "pdf",
    publisher: "Bandai",
    cacheKey: "scryve.rules.gundam",
    revalidate: true,
  })
  expect(rules.kind === "text" && rules.url).toMatch(
    /^https:\/\/www\.gundam-gcg\.com\/en\/pdf\/comprehensiverules_en\.pdf$/,
  )
})

it("Magic table item rules name real counters or designations and rule numbers", () => {
  const { counters, designations } = SYSTEMS.mtg.table
  const ids: string[] = [...counters, ...designations].map(({ id }) => id)
  for (const [id, rule] of Object.entries(GAME_RULES.mtg.tableItemRules)) {
    expect(ids).toContain(id)
    expect(rule).toMatch(/^\d{3}(\.\d+[a-z]?)?$/)
  }
})
