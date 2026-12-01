import { SIGNED_OUT_PURCHASES } from "./config"
import { useRevenueCat } from "./RevenueCatContext"

/**
 * why: until RevenueCat answers, a Pro player's saved marks look unpaid; trading them then would save the downgrade.
 * A signed-out phone can own Pro too. `signedOut` is left out where sign-in isn't known, and then only RevenueCat decides.
 */
export function useConfirmedFree({ signedOut = false }: { signedOut?: boolean } = {}) {
  const billing = useRevenueCat()
  return billing.customerInfo !== null ? !billing.isCountPro : signedOut && !SIGNED_OUT_PURCHASES
}
