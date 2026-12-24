import { signFloor } from "./LifeControls"

const phone = { minimum: 8, gap: 4, signLength: 34 }

describe("signFloor", () => {
  it("clears the camera cutout when the seat has room", () => {
    expect(signFloor({ ...phone, edgeInset: 62, run: 470, lifeWidth: 120 })).toBe(66)
  })

  it("keeps the sign out from behind the total on a ten player seat", () => {
    const run = 187
    const lifeWidth = 104
    const floor = signFloor({ ...phone, edgeInset: 62, run, lifeWidth })
    expect(floor).toBe(8)
    expect(floor + phone.signLength).toBeLessThanOrEqual((run - lifeWidth) / 2 + 1)
  })
})
