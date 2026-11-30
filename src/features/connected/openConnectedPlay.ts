/** why: a static expo-router import here would break every Jest suite that renders the board, as with openCards. */
function router() {
  return (require("expo-router") as typeof import("expo-router")).router
}

export function openJoin() {
  router().push("/connected/join")
}

export function openHost() {
  router().push({ pathname: "/game/new", params: { mode: "connected" } })
}
