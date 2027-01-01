import type { EdgeModel } from "../../../modules/card-text-reader"

/** why: only Android needs our model; iPhones find the card with Apple's own finder. */
export const useEdgeModel = (): EdgeModel | undefined => undefined
