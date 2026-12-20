import { type Infer, v } from "convex/values"

export const MAX_PULL_LIST_ITEMS = 300
export const MAX_PULL_LIST_TITLE_LENGTH = 120
export const MAX_PULL_LIST_QUANTITY = 99
export const MAX_ACTIVE_PULL_LISTS_PER_USER = 50

export const pullListItemValidator = v.object({
  id: v.string(),
  name: v.string(),
  quantity: v.number(),
  pulled: v.number(),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  condition: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
})

export const pullListItemInputValidator = pullListItemValidator.omit("pulled").extend({
  pulled: v.optional(v.number()),
})

export type PullListItem = Infer<typeof pullListItemValidator>
export type PullListItemInput = Infer<typeof pullListItemInputValidator>
