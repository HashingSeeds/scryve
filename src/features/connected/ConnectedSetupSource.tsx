import { memo, useCallback, useEffect, useState } from "react"
import { Modal, type GestureResponderEvent } from "react-native"
import { useUser } from "@clerk/expo"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { translate } from "@/i18n/translate"
import type { ConnectedHostFeed } from "@/screens/NewGameScreen"

import { BackendGate } from "./ConnectedGate"
import { ConnectedHostSource, type CreatedLobby } from "./ConnectedHostSource"
import { ConnectedProfileProvider } from "./useConnectedProfile"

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
  const { isLoaded, user } = useUser()
  const [choosingUsername, setChoosingUsername] = useState(false)
  const closeUsername = useCallback(() => setChoosingUsername(false), [])
  const requestSignIn = useCallback(
    (reason?: string | GestureResponderEvent) =>
      openAuth(typeof reason === "string" ? { reason } : undefined),
    [openAuth],
  )
  const requestUsername = useCallback(() => setChoosingUsername(true), [])
  const checkingSession = !auth.isLoaded || !isLoaded
  const access =
    !checkingSession && !auth.isSignedIn
      ? {
          kind: "signIn" as const,
          label: translate("connected:setup.signInToHost"),
          active: auth.authVisible,
          request: requestSignIn,
        }
      : !checkingSession && user?.username === null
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
              ready: feed.ready && !checkingSession && !access,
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
            onReauthenticate={auth.openAuth}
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
    <ConnectedProfileProvider>
      <SetupFeed onChange={onChange} onLobbyCreated={onLobbyCreated} />
    </ConnectedProfileProvider>
  )
})
