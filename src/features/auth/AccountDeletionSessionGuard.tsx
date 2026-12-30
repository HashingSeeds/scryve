import { useEffect } from "react"
import { useClerk } from "@clerk/expo"
import { useQuery_experimental } from "convex/react"

import {
  isValidReceiptToken,
  loadAccountDeletionReceiptToken,
  saveAccountDeletionReceiptToken,
} from "@/features/auth/accountDeletionReceiptStore"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { writeSessionHint } from "@/features/auth/sessionHint"
import { localGameRepository } from "@/features/game/localPersistence"
import { resetAnalyticsId } from "@/utils/analytics"

import { api } from "../../../convex/_generated/api"

export function AccountDeletionSessionGuard() {
  const auth = useAuthAccess()
  if (!auth.configured) return null
  return <SignedInDeletionGuard />
}

function SignedInDeletionGuard() {
  const auth = useAuthAccess()
  const clerk = useClerk()
  const deletionQuery = useQuery_experimental({
    query: api.accountDeletion.currentAccountDeletion,
    args: auth.isSignedIn ? {} : "skip",
  })
  const deletion = deletionQuery.status === "success" ? deletionQuery.data : undefined
  useEffect(() => {
    if (!auth.isSignedIn || !deletion || deletion.status === "failed") return
    if (
      deletion.receiptToken &&
      isValidReceiptToken(deletion.receiptToken) &&
      loadAccountDeletionReceiptToken() !== deletion.receiptToken
    ) {
      resetAnalyticsId()
      saveAccountDeletionReceiptToken(deletion.receiptToken)
    }
    if (auth.userId) localGameRepository.releaseAccountGames(auth.userId)
    writeSessionHint({ userId: null, signedOutByUser: true })
    void clerk.signOut().catch(() => undefined)
  }, [auth.isSignedIn, auth.userId, clerk, deletion])

  return null
}
