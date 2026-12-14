import { memo, useCallback, useEffect, useState } from "react"
import { Modal, type GestureResponderEvent } from "react-native"
import { useUser } from "@clerk/expo"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { translate } from "@/i18n/translate"
import type { ConnectedHostFeed } from "@/screens/NewGameScreen"

import { useAutoAssignUsername } from "./autoAssignUsername"
import { BackendGate } from "./ConnectedGate"
import { ConnectedHostSource, type CreatedLobby } from "./ConnectedHostSource"
import { ConnectedProfileProvider, useConnectedProfile } from "./useConnectedProfile"

function ReportFeed({
  feed,
  onChange,
}: {
  feed: ConnectedHostFeed
  onChange: (feed: ConnectedHostFeed) => void
}) {
  useEffect(() => onChange(feed), [feed, onChange])
  return null
}

function ProfileReady({ onReady }: { onReady: () => void }) {
  useEffect(onReady, [onReady])
  return null
}

function SetupFeed({
  onChange,
  onLobbyCreated,
}: {
  onChange: (feed: ConnectedHostFeed) => void
  onLobbyCreated: (lobby: CreatedLobby) => void
}) {
  const auth = useAuthAccess()
  const { openAuth } = auth
  const profile = useConnectedProfile()
  const { isLoaded, user } = useUser()
  const [choosingUsername, setChoosingUsername] = useState(false)
  const closeUsername = useCallback(() => setChoosingUsername(false), [])
  const requestSignIn = useCallback(
    (reason?: string | GestureResponderEvent) =>
      openAuth(typeof reason === "string" ? { reason } : undefined),
    [openAuth],
  )
  const requestUsername = useCallback(() => setChoosingUsername(true), [])
  const profileBlocked =
    profile.status === "offline" ||
    (profile.status === "error" && profile.reason === "authentication")
  const authPending =
    profile.status === "loading" &&
    (profile.reason === "session" || profile.reason === "authentication")
  const autoAssign = useAutoAssignUsername(auth.isSignedIn && !profileBlocked && !authPending)
  const needsUsername =
    auth.isSignedIn && isLoaded && (user?.username === null || autoAssign.pendingManual)
  const missingUsername = needsUsername && !profileBlocked && !authPending && !autoAssign.assigning
  const checkingSession = !auth.isLoaded || !isLoaded || authPending || autoAssign.assigning
  const access =
    !checkingSession && !auth.isSignedIn
      ? {
          kind: "signIn" as const,
          label: translate("connected:setup.signInToHost"),
          active: auth.authVisible,
          request: requestSignIn,
        }
      : !checkingSession && missingUsername
        ? {
            kind: "username" as const,
            label: translate("connected:setup.chooseUsername"),
            active: choosingUsername,
            request: requestUsername,
          }
        : undefined

  return (
    <>
      <ConnectedHostSource onLobbyCreated={onLobbyCreated}>
        {(feed) => (
          <ReportFeed
            onChange={onChange}
            feed={{
              ...feed,
              ready: feed.ready && !checkingSession && !access && !needsUsername,
              access,
              status: checkingSession
                ? translate("connected:setup.connecting")
                : access
                  ? undefined
                  : feed.status,
              error: checkingSession || access ? undefined : feed.error,
              blockedReason: checkingSession || access ? undefined : feed.blockedReason,
              activeGames: checkingSession || access ? undefined : feed.activeGames,
            }}
          />
        )}
      </ConnectedHostSource>
      {choosingUsername ? (
        <Modal onRequestClose={closeUsername}>
          <BackendGate
            clerkLoaded={auth.isLoaded}
            clerkSignedIn={auth.isSignedIn}
            onBack={closeUsername}
            onReauthenticate={auth.reauthenticate ?? auth.openAuth}
          >
            <ProfileReady onReady={closeUsername} />
          </BackendGate>
        </Modal>
      ) : null}
    </>
  )
}

export const ConnectedSetupSource = memo(function ConnectedSetupSource({
  onChange,
  onLobbyCreated,
}: {
  onChange: (feed: ConnectedHostFeed) => void
  onLobbyCreated: (lobby: CreatedLobby) => void
}) {
  const auth = useAuthAccess()
  if (!auth.configured)
    return (
      <ReportFeed
        onChange={onChange}
        feed={{
          ready: false,
          busy: false,
          blockedReason: auth.configurationMessage ?? translate("connected:setup.unavailable"),
          host: () => undefined,
          exitGame: async () => false,
        }}
      />
    )
  return (
    <ConnectedProfileProvider authRecovering={auth.authRecovering}>
      <SetupFeed onChange={onChange} onLobbyCreated={onLobbyCreated} />
    </ConnectedProfileProvider>
  )
})
