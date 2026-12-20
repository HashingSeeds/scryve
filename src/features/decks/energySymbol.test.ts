import { basicEnergyType } from "./energySymbol"
import samples from "../../../test/fixtures/energySamples.json"

describe("basicEnergyType", () => {
  it("names Scarlet & Violet Energy by the symbol alone", () => {
    expect(basicEnergyType(samples.fire)).toBe("Fire")
    expect(basicEnergyType(samples.darkness)).toBe("Darkness")
  })

  it("names Fairy Energy and never reads it as Psychic", () => {
    expect(basicEnergyType(samples.fairy)).toBe("Fairy")
    expect(basicEnergyType(samples.fairySunMoon)).toBeUndefined()
  })

  it("abstains on R Energy, Special Energy and Pokémon", () => {
    expect(basicEnergyType(samples.rEnergy)).toBeUndefined()
    expect(basicEnergyType(samples.doubleColorless)).toBeUndefined()
    expect(basicEnergyType(samples.kirlia)).toBeUndefined()
  })

  it("abstains on a malformed sample", () => {
    expect(
      basicEnergyType({ ...samples.fire, center: samples.fire.center.slice(2) }),
    ).toBeUndefined()
  })
})
