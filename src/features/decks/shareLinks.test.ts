import { redirectSystemPath } from "@/app/+native-intent"

import { searchUrl } from "./shareLinks"

const ORIGIN = "https://play.scryve.example"

describe("shared search links", () => {
  const originalOrigin = process.env.EXPO_PUBLIC_INVITE_ORIGIN
  beforeEach(() => {
    process.env.EXPO_PUBLIC_INVITE_ORIGIN = ORIGIN
  })
  afterEach(() => {
    process.env.EXPO_PUBLIC_INVITE_ORIGIN = originalOrigin
  })

  it("opens the same search in the app, with its symbols intact", () => {
    const query = 't:land s:lea usd<=5 o:"+1/+1 & 50%"'
    const path = redirectSystemPath({ path: searchUrl(ORIGIN, "mtg", query)!, initial: true })
    expect(path).toMatch(/^\/deck\/search\?/)
    const params = new URLSearchParams(path!.split("?")[1])
    expect(params.get("game")).toBe("mtg")
    expect(params.get("query")).toBe(query)
  })

  it("ignores a search link from another site", () => {
    const path = searchUrl("https://elsewhere.example", "mtg", "t:land")!
    expect(redirectSystemPath({ path, initial: true })).toBe("/")
  })
})
