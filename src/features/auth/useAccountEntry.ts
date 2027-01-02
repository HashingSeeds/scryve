import { useMemo } from "react"
import { router } from "expo-router"

import type { AccountEntry } from "@/components/AppUtilityMenu"
import { loadAccountDeletionReceiptToken } from "@/features/auth/accountDeletionReceiptStore"
import { useAuthAccess } from "@/features/auth/AuthContext"

export function useAccountEntry() {
  const auth = useAuthAccess()
  const opensAccount =
    auth.isSignedIn || (auth.configured && loadAccountDeletionReceiptToken() !== undefined)
  return useMemo(
    () =>
      ({
        accountEntry: opensAccount ? "account" : "signIn",
        ownerId: auth.configured && auth.isSignedIn ? auth.userId : undefined,
        isSignedIn: auth.isSignedIn,
        onAccount: () => (opensAccount ? router.push("/account") : auth.openAuth()),
        requestSignIn: auth.configured
          ? (reason?: string) => auth.openAuth(reason ? { reason } : undefined)
          : undefined,
      }) satisfies {
        accountEntry: AccountEntry
        ownerId: string | undefined
        isSignedIn: boolean
        onAccount: () => void
        requestSignIn?: (reason?: string) => void
      },
    [auth, opensAccount],
  )
}
