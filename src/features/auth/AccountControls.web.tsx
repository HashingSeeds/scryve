import { useCallback, useState } from "react"
import { useClerk, useUser } from "@clerk/expo"

import { ChangeUsernameDialog } from "@/features/connected/ChangeUsernameDialog"
import { translate } from "@/i18n/translate"
import { AccountScreen } from "@/screens/AccountScreen"
import { useAppTheme } from "@/theme/context"

import type { AccountProfileProps } from "./accountProfileProps"
import { getClerkAppearance } from "./clerkAppearance"
import { writeSessionHint } from "./sessionHint"

export function AccountProfile({
  onBack,
  onSigningOut,
  onOpenTerms,
  onOpenPrivacy,
  onOpenGameContentNotices,
  accountControls,
}: AccountProfileProps) {
  const clerk = useClerk()
  const { user } = useUser()
  const { theme } = useAppTheme()
  const [usernameOpen, setUsernameOpen] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [error, setError] = useState<string>()

  const manageProfile = useCallback(() => {
    writeSessionHint({ userId: null, signedOutByUser: true })
    clerk.openUserProfile({ appearance: getClerkAppearance(theme) })
  }, [clerk, theme])

  const signOut = useCallback(async () => {
    setIsSigningOut(true)
    setError(undefined)
    try {
      writeSessionHint({ userId: null, signedOutByUser: true })
      clerk.closeUserProfile()
      onSigningOut?.(true)
      await clerk.signOut()
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : translate("account:profile.signOutFailedShort"),
      )
    } finally {
      setIsSigningOut(false)
      onSigningOut?.(false)
    }
  }, [clerk, onSigningOut])

  return (
    <>
      <AccountScreen
        name={user?.fullName || user?.username || undefined}
        username={user?.username ?? undefined}
        email={user?.primaryEmailAddress?.emailAddress}
        avatarUrl={user?.hasImage ? user.imageUrl : undefined}
        isSigningOut={isSigningOut}
        error={error}
        accountControls={accountControls}
        onBack={onBack}
        onChangeUsername={() => setUsernameOpen(true)}
        onManageProfile={manageProfile}
        onOpenTerms={onOpenTerms}
        onOpenPrivacy={onOpenPrivacy}
        onOpenGameContentNotices={onOpenGameContentNotices}
        onSignOut={() => void signOut()}
      />
      {usernameOpen ? <ChangeUsernameDialog onClose={() => setUsernameOpen(false)} /> : null}
    </>
  )
}
