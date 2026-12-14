import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Modal, type GestureResponderEvent } from "react-native"
import { useUser } from "@clerk/expo"

import { EmptyState } from "@/components/EmptyState"
import { Screen } from "@/components/Screen"
import { useAutoAssignUsername } from "@/features/connected/autoAssignUsername"
import { BackendGate } from "@/features/connected/ConnectedGate"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { translate } from "@/i18n/translate"

import { useAuthAccess } from "./AuthContext"

export interface CloudAccess {
  ready: boolean
  loading: boolean
  signedIn?: boolean
  kind?: "signIn" | "username" | "retry"
  active?: boolean
  ownerId?: string
  actionLabel?: string
  message?: string
  request: (reason?: string | GestureResponderEvent) => void
}

function CloseWhenReady({ close }: { close: () => void }) {
  useEffect(close, [close])
  return null
}

function CloudSession({
  children,
  multiplayer = false,
}: {
  children: (access: CloudAccess) => ReactNode
  multiplayer?: boolean
}) {
  const auth = useAuthAccess()
  const profile = useConnectedProfile()
  const { user, isLoaded } = useUser()
  const [usernameOpen, setUsernameOpen] = useState(false)
  const close = useCallback(() => setUsernameOpen(false), [])
  const profileBlocked =
    profile.status === "offline" ||
    (profile.status === "error" && profile.reason === "authentication")
  const authPending =
    profile.status === "loading" &&
    (profile.reason === "session" || profile.reason === "authentication")
  const autoAssign = useAutoAssignUsername(
    multiplayer && auth.isSignedIn && !profileBlocked && !authPending,
  )
  const needsUsername =
    multiplayer &&
    auth.isSignedIn &&
    isLoaded &&
    (user?.username === null || autoAssign.pendingManual)
  const missingUsername = needsUsername && !profileBlocked && !authPending && !autoAssign.assigning
  const loading =
    !auth.isLoaded || !isLoaded || profile.status === "loading" || autoAssign.assigning
  const ready =
    auth.isSignedIn && profile.status === "ready" && !needsUsername && !autoAssign.assigning
  const message = loading
    ? undefined
    : !auth.isSignedIn
      ? translate("account:cloud.signInToContinue")
      : missingUsername
        ? translate("account:cloud.chooseUsername")
        : profile.status === "offline"
          ? translate("account:cloud.reconnect")
          : profile.status === "error"
            ? profile.message
            : undefined
  const authRejected = profile.status === "error" && profile.reason === "authentication"
  const kind =
    !auth.isSignedIn || authRejected
      ? ("signIn" as const)
      : missingUsername
        ? ("username" as const)
        : ("retry" as const)
  const active = kind === "signIn" ? auth.authVisible : kind === "username" ? usernameOpen : false
  const signInOrReauthenticate = authRejected
    ? (auth.reauthenticate ?? auth.openAuth)
    : auth.openAuth
  function request(reason?: string | GestureResponderEvent) {
    if (kind === "signIn")
      signInOrReauthenticate(typeof reason === "string" ? { reason } : undefined)
    else if (missingUsername) setUsernameOpen(true)
    else profile.retry()
  }
  const actionLabel = !auth.isSignedIn
    ? translate("account:signIn")
    : authRejected
      ? translate("connected:gate.signInAgain")
      : missingUsername
        ? translate("account:cloud.chooseUsernameAction")
        : translate("common:tryAgain")
  return (
    <>
      {children({
        ready,
        loading,
        signedIn: auth.isSignedIn,
        kind,
        active,
        ownerId: auth.isSignedIn ? user?.id : undefined,
        message,
        request,
        actionLabel,
      })}
      {usernameOpen ? (
        <Modal onRequestClose={close}>
          <BackendGate
            clerkLoaded={auth.isLoaded}
            clerkSignedIn={auth.isSignedIn}
            onBack={close}
            onReauthenticate={auth.reauthenticate ?? auth.openAuth}
          >
            <CloseWhenReady close={close} />
          </BackendGate>
        </Modal>
      ) : null}
    </>
  )
}

export function CloudScreen({
  children,
  onBack,
  multiplayer,
}: {
  children: (access: CloudAccess) => ReactNode
  onBack: () => void
  multiplayer?: boolean
}) {
  const auth = useAuthAccess()
  if (!auth.configured) {
    const content = auth.configurationMessage ?? translate("account:cloud.localPlayAvailable")
    return (
      <Screen preset="auto" safeAreaEdges={["top", "bottom"]} contentInset="standard">
        <EmptyState
          imageSource={null}
          headingTx="account:cloud.unavailableHeading"
          content={content}
          buttonTx="common:back"
          buttonOnPress={onBack}
        />
      </Screen>
    )
  }
  return (
    <ConnectedProfileProvider authRecovering={auth.authRecovering}>
      <CloudSession multiplayer={multiplayer}>{children}</CloudSession>
    </ConnectedProfileProvider>
  )
}
