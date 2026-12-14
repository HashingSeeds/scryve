import { useEffect, useRef, useState } from "react"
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
  const mountedRef = useRef(true)
  const profileHintSeqRef = useRef(0)
  const latestUserRef = useRef(user)
  useEffect(() => {
    latestUserRef.current = user
  }, [user])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // why: Clerk's profile sheet can sign out on its own and reports it to JS late, so mark signed-out while open and restore the hint on dismiss only if reloading confirms the session is still active.
  function openProfile() {
    profileHintSeqRef.current += 1
    writeSessionHint({ userId: null, signedOutByUser: true })
    setProfileOpen(true)
  }

  function closeProfile() {
    setProfileOpen(false)
    const currentUser = latestUserRef.current
    if (!currentUser?.id || isSigningOut) return
    const seq = ++profileHintSeqRef.current
    void Promise.resolve(currentUser.reload?.()).then(
      () => {
        const activeUser = latestUserRef.current
        if (profileHintSeqRef.current !== seq || !mountedRef.current || !activeUser?.id) return
        const username = activeUser.username?.trim()
        const email = activeUser.primaryEmailAddress?.emailAddress?.trim()
        const handle = username ? `@${username}` : email || undefined
        writeSessionHint({
          userId: activeUser.id,
          lastUserId: activeUser.id,
          ...(handle ? { lastHandle: handle } : {}),
          signedOutByUser: false,
        })
      },
      () => undefined,
    )
  }

  async function signOut() {
    try {
      profileHintSeqRef.current += 1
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
        onRequestClose={closeProfile}
      >
        <UserProfileView style={$fill} onDismiss={closeProfile} />
      </Modal>
    </View>
  )
}

const $fill = { flex: 1 } as const
