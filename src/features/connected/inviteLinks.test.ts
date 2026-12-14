import {
  buildEventQrPayload,
  buildInviteQrPayload,
  buildNearbyQrPayload,
  buildInviteUrl,
  invitePath,
  normalizeInvitePayload,
  normalizeManualCode,
} from "./inviteLinks"

describe("invite links", () => {
  const token = "A".repeat(43)

  it("accepts only the configured HTTPS origin or trusted Scryve schemes", () => {
    expect(
      normalizeInvitePayload(`https://play.example/join/${token}`, "https://play.example"),
    ).toEqual({ kind: "token", token })
    expect(normalizeInvitePayload(`count://join/${token}`)).toEqual({ kind: "token", token })
    expect(normalizeInvitePayload(`scryve://join/${token}`)).toEqual({ kind: "token", token })
    expect(normalizeInvitePayload("count://join/AB12CD")).toEqual({
      kind: "code",
      code: "AB12CD",
    })
    expect(
      normalizeInvitePayload(`https://foreign.example/join/${token}`, "https://play.example"),
    ).toBeNull()
    expect(
      normalizeInvitePayload(
        `https://play.example/join/${token}?token=copy`,
        "https://play.example",
      ),
    ).toBeNull()
  })

  it("normalizes safe manual codes and rejects ambiguous payloads", () => {
    expect(normalizeManualCode(" ab-12cd ")).toBe("AB12CD")
    expect(normalizeManualCode("AB12C")).toBeNull()
    expect(normalizeInvitePayload("AB12CD")).toEqual({ kind: "code", code: "AB12CD", bare: true })
  })

  it("builds an HTTPS invite without accepting malformed origins", () => {
    expect(buildInviteUrl("https://play.example", token)).toBe(`https://play.example/join/${token}`)
    expect(buildInviteUrl("http://play.example", token)).toBeNull()
  })

  it("prefers a compact manual-code QR payload that round-trips through invite parsing", () => {
    const payload = buildInviteQrPayload(token, "ab-12cd")
    expect(payload).toBe("scryve://join/AB12CD")
    expect(normalizeInvitePayload(payload!)).toEqual({ kind: "code", code: "AB12CD" })
    expect(buildInviteQrPayload(token)).toBe(`scryve://join/${token}`)
    expect(buildInviteQrPayload("invalid")).toBeNull()
  })

  it("carries a seat through the QR payload and rejects any other query", () => {
    const payload = buildInviteQrPayload(token, "AB12CD", 3)
    expect(payload).toBe("scryve://join/AB12CD?seat=3")
    expect(normalizeInvitePayload(payload!)).toEqual({ kind: "code", code: "AB12CD", seat: 3 })
    expect(normalizeInvitePayload(`scryve://join/${token}?seat=2`)).toEqual({
      kind: "token",
      token,
      seat: 2,
    })
    for (const search of [
      "?seat=0",
      "?seat=-1",
      "?seat=1.5",
      "?seat=02",
      "?seat=",
      "?seat=x",
      "?seat=1000",
    ])
      expect(normalizeInvitePayload(`scryve://join/AB12CD${search}`)).toBeNull()
    for (const search of ["?seat=1&seat=2", "?seat=1&x=1", "?x=1", "?seat=1#a"])
      expect(normalizeInvitePayload(`scryve://join/AB12CD${search}`)).toBeNull()
  })

  it("marks a nearby QR as nearby, only for a code with nothing else", () => {
    const payload = buildNearbyQrPayload("AB12CD")
    expect(payload).toBe("scryve://join/AB12CD?nearby")
    expect(normalizeInvitePayload(payload)).toEqual({ kind: "code", code: "AB12CD", nearby: true })
    for (const link of [
      `scryve://join/${token}?nearby`,
      "scryve://join/AB12CD?nearby=1",
      "scryve://join/AB12CD?nearby&seat=2",
      "https://play.example/join/AB12CD?nearby",
    ])
      expect(normalizeInvitePayload(link, "https://play.example")).toBeNull()
  })

  it("identifies cloud and nearby event QRs and rejects extra queries", () => {
    const cloud = buildEventQrPayload("ab-12cd")
    expect(cloud).toBe("scryve://event/AB12CD")
    expect(normalizeInvitePayload(cloud!)).toEqual({ kind: "event", code: "AB12CD" })

    const nearby = buildEventQrPayload("AB12CD", true)
    expect(nearby).toBe("scryve://event/AB12CD?nearby")
    expect(normalizeInvitePayload(nearby!)).toEqual({
      kind: "event",
      code: "AB12CD",
      nearby: true,
    })

    expect(buildEventQrPayload("short")).toBeNull()
    for (const link of [
      "scryve://event/AB12CD?seat=1",
      "scryve://event/AB12CD?nearby=1",
      "scryve://event/SHORT",
      "https://play.example/event/AB12CD",
    ])
      expect(normalizeInvitePayload(link, "https://play.example")).toBeNull()
  })

  it("identifies Watch QRs from the trusted origin only", () => {
    expect(
      normalizeInvitePayload("https://play.example/watch/k7qxm2pd", "https://play.example"),
    ).toEqual({ kind: "watch", code: "K7QXM2PD" })
    expect(
      normalizeInvitePayload("https://foreign.example/watch/K7QXM2PD", "https://play.example"),
    ).toBeNull()
  })

  it("builds route paths for every QR payload kind", () => {
    expect(invitePath({ kind: "token", token })).toBe(`/join/${token}`)
    expect(invitePath({ kind: "token", token, seat: 2 })).toBe(`/join/${token}?seat=2`)
    expect(invitePath({ kind: "code", code: "AB12CD" })).toBe("/connected/join?code=AB12CD")
    expect(invitePath({ kind: "code", code: "AB12CD", seat: 3 })).toBe(
      "/connected/join?code=AB12CD&seat=3",
    )
    expect(invitePath({ kind: "code", code: "AB12CD", nearby: true })).toBe(
      "/connected/join?code=AB12CD&nearby=1",
    )
    expect(invitePath({ kind: "event", code: "AB12CD" })).toBe("/events/join?code=AB12CD")
    expect(invitePath({ kind: "event", code: "AB12CD", nearby: true })).toBe(
      "/events/nearby?code=AB12CD",
    )
    expect(invitePath({ kind: "watch", code: "K7QXM2PD" })).toBe("/watch/K7QXM2PD")
  })
})
