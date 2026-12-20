/** why: a static expo-router import here would break every Jest suite that renders the board menu, as with openEvents. */
export function openCards(game: string | undefined, scan?: "scan") {
  const { router } = require("expo-router") as typeof import("expo-router")
  router.push({
    pathname: "/cards",
    params: { tab: "cards", ...(game ? { game } : {}), ...(scan ? { scan } : {}) },
  })
}
