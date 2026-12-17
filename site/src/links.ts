export const STORE_LINKS = {
  appStore: "https://apps.apple.com/us/app/scryve/id6798955244",
  googlePlay: "https://play.google.com/store/apps/details?id=com.sowinghope.count",
} as const

export const APP_STORE_ID = "6798955244"

export const SPONSOR_LINKS = {
  oneTime: "https://buy.polar.sh/polar_cl_AeM4r77ImWuozwIBUe4U3ROJzKJJB91C68APk1CGjIL",
  supporter: "https://buy.polar.sh/polar_cl_K3JeDiJXo4uNwoMwlhmzOl4nbCD0AE8sICnFi2JX3Nw",
  sponsor: "https://buy.polar.sh/polar_cl_TkG67C5krOQCKkLcmXemrFoQs6KLQZTHQflx33tPSuJ",
  partner: "https://buy.polar.sh/polar_cl_YBfeo76XRgD9yljH8xUnbW5SM1OMDR9JWDBtW0M0Mqu",
  partner200: "https://buy.polar.sh/polar_cl_rKs5Chddfry9SIeGQOcgOiheFeyqGAaiazR8r2maDPD",
  partner500: "https://buy.polar.sh/polar_cl_pRg1vk69ESgRGcovcXxqsW05BF7rPuESpTGbm05ddvq",
} as const

// The Expo web app is served under /play/. Linking to it directly skips the legacy-path redirects.
export const APP_LINKS = {
  play: "/play/",
  account: "/play/account",
  support: "/play/support",
  privacy: "/play/privacy",
  terms: "/play/terms",
  cookies: "/play/cookie-policy",
  deleteAccount: "/play/delete-account",
  gameContentNotices: "/play/game-content-notices",
} as const
