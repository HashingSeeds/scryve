import {
  cardFilterOptionLabel,
  counterHeading,
  counterLabel,
  defaultStartingLife,
  lifePresets,
  localizedDeckSections,
  PLAY_SYSTEM_IDS,
  playCommanderLethal,
  playFormatOptions,
  storedPlaySystem,
  supportsCommanderDamage,
  tableItemLabel,
} from "./playSystems"
import { deckFormats, deckSections } from "../../../convex/lib/deckGames"
import { SYSTEMS } from "../../../convex/lib/systems"

describe("play system defaults", () => {
  it("uses Commander life when the format is Commander", () => {
    expect(defaultStartingLife("mtg", "commander")).toBe(40)
    expect(defaultStartingLife("mtg", "standard")).toBe(20)
  })

  it("starts Brawl at 25 life without commander damage", () => {
    expect(defaultStartingLife("mtg", "brawl")).toBe(25)
    expect(defaultStartingLife("mtg", "brawl", 2)).toBe(25)
    expect(defaultStartingLife("mtg", "brawl", 4)).toBe(30)
    expect(defaultStartingLife("mtg", "commander", 4)).toBe(40)
    expect(supportsCommanderDamage("mtg", "brawl")).toBe(false)
    expect(supportsCommanderDamage("mtg", "commander")).toBe(true)
  })

  it("starts Pauper Commander at 30 life with 16 commander damage and localizes rarity filter options", () => {
    expect(defaultStartingLife("mtg", "paupercommander")).toBe(30)
    expect(supportsCommanderDamage("mtg", "paupercommander")).toBe(true)
    expect(playCommanderLethal("mtg", "paupercommander")).toBe(16)
    expect(lifePresets("mtg", "paupercommander")).toEqual([20, 30, 40])
    expect(cardFilterOptionLabel("mtg", "rarity", "common")).toBe("Common")
    expect(cardFilterOptionLabel("mtg", "rarity", "uncommon")).toBe("Uncommon")
    expect(cardFilterOptionLabel("mtg", "rarity", "rare")).toBe("Rare")
    expect(cardFilterOptionLabel("mtg", "rarity", "mythic")).toBe("Mythic")
  })

  it("reads a saved game's system as Magic only when it predates systems", () => {
    expect(storedPlaySystem(undefined)).toBe("mtg")
    expect(storedPlaySystem("pokemon")).toBe("pokemon")
    expect(storedPlaySystem("none")).toBeUndefined()
    expect(storedPlaySystem("a-later-system")).toBeUndefined()
  })

  it("offers each format's life presets, including its own default", () => {
    expect(lifePresets("mtg", "commander")).toEqual([20, 30, 40, 50])
    expect(lifePresets("mtg", "modern")).toEqual([20, 30])
    expect(lifePresets("mtg", "brawl")).toEqual([25, 30])
    expect(lifePresets("ygo", "speed")).toEqual([4000, 8000])
    expect(lifePresets("fab", "blitz")).toEqual([20, 40])
    expect(lifePresets("pokemon", "standard")).toEqual([])
    expect(lifePresets("lorcana")).toEqual([])
    expect(lifePresets("riftbound")).toEqual([])
    for (const system of PLAY_SYSTEM_IDS)
      for (const { id: format } of deckFormats(system)) {
        const presets = lifePresets(system, format)
        if (presets.length === 0) continue
        for (const players of [2, 4])
          expect(presets).toContain(defaultStartingLife(system, format, players))
      }
  })

  it("keeps other system defaults", () => {
    expect(defaultStartingLife("ygo")).toBe(8000)
    expect(defaultStartingLife("pokemon")).toBe(6)
    expect(defaultStartingLife()).toBe(20)
  })
})

describe("shared system labels", () => {
  it("reads the same English as the shared definitions", () => {
    for (const id of PLAY_SYSTEM_IDS) {
      const { counter, table } = SYSTEMS[id]
      const formats = deckFormats(id)
      expect(counterHeading(id)).toBe(counter.heading)
      expect(counterLabel(id)).toBe(counter.label)
      expect(playFormatOptions(id)).toEqual(
        formats.map(({ id: format, label, blurb }) => ({
          id: format,
          label,
          ...(blurb ? { detail: blurb } : {}),
        })),
      )
      for (const format of formats)
        expect(localizedDeckSections(id, format.id)).toEqual(deckSections(id, format.id))
      for (const item of [...table.counters, ...table.designations])
        expect(tableItemLabel(item)).toBe(item.label)
    }
  })
})
