import rateLimiter from "@convex-dev/rate-limiter/convex.config.js"
import { defineApp } from "convex/server"
import { v } from "convex/values"

const app = defineApp({
  env: {
    APOLLO_CLOUD_URL: v.optional(v.string()),
    APOLLO_FEEDBACK_TOKEN: v.optional(v.string()),
    APOLLO_HOOK_SECRET: v.optional(v.string()),
    CARD_CATALOG_SYNC: v.optional(v.string()),
    CLERK_FRONTEND_API_URL: v.optional(v.string()),
    CLERK_MCP_RESOURCE_URL: v.optional(v.string()),
    EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL: v.optional(v.string()),
    CLERK_SECRET_KEY: v.optional(v.string()),
    CLERK_WEBHOOK_SIGNING_SECRET: v.optional(v.string()),
    REVENUECAT_SECRET_API_KEY: v.optional(v.string()),
    REVENUECAT_WEBHOOK_AUTH: v.optional(v.string()),
    REVENUECAT_ENVIRONMENT: v.optional(v.string()),
    RIFTBOUND_CARDS: v.optional(v.string()),
    RIOT_API_KEY: v.optional(v.string()),
    RESEND_API_KEY: v.optional(v.string()),
    MODERATION_ALERT_TO: v.optional(v.string()),
    MODERATION_ALERT_FROM: v.optional(v.string()),
    RAKAZO_BRIDGE_SECRET: v.optional(v.string()),
    RAKAZO_REPLY_TOKEN: v.optional(v.string()),
    YGO_IMAGE_BASE_URL: v.optional(v.string()),
  },
})

app.use(rateLimiter)

export default app
