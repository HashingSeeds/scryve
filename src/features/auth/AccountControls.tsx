import { useState } from "react"
import { Modal, View } from "react-native"
import { isClerkAPIResponseError, useClerk, useUser } from "@clerk/expo"
import { UserProfileView } from "@clerk/expo/native-components"

import { ChangeUsernameDialog } from "@/features/connected/ChangeUsernameDialog"
import { translate } from "@/i18n/translate"
import { AccountScreen } from "@/screens/AccountScreen"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import type { AccountProfileProps } from "./accountProfileProps"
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
  const [profileOpen, setProfileOpen] = useState(false)
  const [usernameOpen, setUsernameOpen] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [error, setError] = useState<string>()

  // why: Clerk's profile sheet can sign out on its own and reports it to JS late, so clear the launch hint without recording a completed sign-out.
  function openProfile() {
    const handle = user?.username
      ? `@${user.username}`
      : user?.primaryEmailAddress?.emailAddress || undefined
    writeSessionHint({
      userId: null,
      ...(user?.id ? { lastUserId: user.id } : {}),
      ...(handle ? { lastHandle: handle } : {}),
      signedOutByUser: false,
    })
    setProfileOpen(true)
  }

  async function signOut() {
    try {
      setError(undefined)
      setIsSigningOut(true)
      writeSessionHint({ userId: null, signedOutByUser: true })
      onSigningOut?.(true)
      await clerk.signOut()
    } catch (cause) {
      reportCrash(
        cause instanceof Error ? cause : new Error("Clerk sign-out failed"),
        ErrorType.HANDLED,
        {
          tags: {
            area: "auth.signOut",
            ...(isClerkAPIResponseError(cause)
              ? { clerkCodes: cause.errors.map((error) => error.code).join(",") }
              : {}),
          },
        },
      )
      setError(translate("account:profile.signOutFailed"))
    } finally {
      setIsSigningOut(false)
      onSigningOut?.(false)
    }
  }

  return (
    <View style={$fill}>
      <AccountScreen
        name={user?.fullName || user?.username || undefined}
        username={user?.username ?? undefined}
        email={user?.primaryEmailAddress?.emailAddress}
        avatarUrl={user?.imageUrl}
        isSigningOut={isSigningOut}
        error={error}
        accountControls={accountControls}
        onBack={onBack}
        onChangeUsername={() => setUsernameOpen(true)}
        onManageProfile={openProfile}
        onOpenTerms={onOpenTerms}
        onOpenPrivacy={onOpenPrivacy}
        onOpenGameContentNotices={onOpenGameContentNotices}
        onSignOut={() => void signOut()}
      />
      {usernameOpen ? <ChangeUsernameDialog onClose={() => setUsernameOpen(false)} /> : null}
      <Modal
        visible={profileOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setProfileOpen(false)}
      >
        <UserProfileView style={$fill} onDismiss={() => setProfileOpen(false)} />
      </Modal>
    </View>
  )
}

const $fill = { flex: 1 } as const
