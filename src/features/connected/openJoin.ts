/** why: a static expo-router import here would break every Jest suite that renders the board, since jest-expo can't parse expo-router's ESM dependencies. */
export function openJoin(code: string) {
  const { router } = require("expo-router") as typeof import("expo-router")
  router.push({ pathname: "/connected/join", params: { code } })
}
