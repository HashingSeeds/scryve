import { useEffect, useRef, useState } from "react"
import { ActivityIndicator, Platform } from "react-native"
import { router } from "expo-router"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { DialogCard } from "@/components/DialogCard"
import { Text } from "@/components/Text"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { SESSION_SYNC_GRACE_MS } from "@/features/auth/usePendingAuthAction"
import { handOffActiveGame } from "@/features/game/localSession"
import type { LocalGame, PlayerId } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import type { ConnectedHostFeed, LocalConnectFeed } from "@/screens/NewGameScreen"

import { ConnectedSetupSource } from "./ConnectedSetupSource"
import { LocalGamePublishSource, type PublishedGame } from "./LocalGamePublishSource"

export function useLocalPhoneSeat() {
  const auth = useAuthAccess()
  const [phone, setPhone] = useState<{ game: LocalGame; playerId: PlayerId; attempt: number }>()
  return {
    // why: a dialog that stepped aside for sign-in stays hidden if the player walks away, so Connect again starts it fresh.
    onPhoneSeat: auth.configured
      ? (game: LocalGame, playerId: PlayerId) =>
          setPhone((last) => ({ game, playerId, attempt: (last?.attempt ?? 0) + 1 }))
      : undefined,
    phoneSeatDialog: phone ? (
      <LocalPhoneSeatDialog
        key={phone.attempt}
        game={phone.game}
        phonePlayerId={phone.playerId}
        onClose={() => setPhone(undefined)}
        onPublished={openPhoneSeat}
      />
    ) : null,
  }
}

// why: the server owns a published game, so the local copy goes, as it does after setup's Connect.
function openPhoneSeat({ publicId }: PublishedGame, seat: number) {
  handOffActiveGame()
  router.replace({
    pathname: "/connected/game/[gameId]",
    params: { gameId: publicId, seat: String(seat) },
  })
}

// why: the setup source only reports sign-in and reachability here; nothing hosts a lobby.
const ignoreLobby = () => undefined

/** why: the published game numbers seats 1..n by local seat order, and that number is how the connected board finds the phone's seat. */
export function LocalPhoneSeatDialog({
  game,
  phonePlayerId,
  onPublished,
  onClose,
}: {
  game: LocalGame
  phonePlayerId: PlayerId
  onPublished: (published: PublishedGame, seat: number) => void
  onClose: () => void
}) {
  const [connected, setConnected] = useState<ConnectedHostFeed>()
  const ordered = [...game.players].sort((left, right) => left.seat - right.seat)
  const seat = ordered.findIndex(({ id }) => id === phonePlayerId) + 1
  return (
    <>
      <ConnectedSetupSource onChange={setConnected} onLobbyCreated={ignoreLobby} />
      <LocalGamePublishSource game={game} onPublished={(published) => onPublished(published, seat)}>
        {(feed) => (
          <HostSeatPick
            game={game}
            phonePlayerId={phonePlayerId}
            connected={connected}
            feed={feed}
            onClose={onClose}
          />
        )}
      </LocalGamePublishSource>
    </>
  )
}

/** why: the phone's seat can't host, so the board's own seat is the signed-in player's, the only other seat, or the one picked here. */
function HostSeatPick({
  game,
  phonePlayerId,
  connected,
  feed,
  onClose,
}: {
  game: LocalGame
  phonePlayerId: PlayerId
  connected?: ConnectedHostFeed
  feed: LocalConnectFeed
  onClose: () => void
}) {
  const auth = useAuthAccess()
  const authAttempt = auth.authAttempt ?? 0
  const authDismissing = Boolean(auth.authDismissing)
  const hosts = game.players.filter(({ id }) => id !== phonePlayerId)
  const phonePlayer = game.players.find(({ id }) => id === phonePlayerId)
  const mine = game.account?.mePlayerId
  const known = mine && mine !== phonePlayerId ? mine : hosts.length === 1 ? hosts[0].id : undefined
  const ready = Boolean(connected?.ready) && !connected?.access
  const { publish } = feed
  const tried = useRef(false)
  const startedAttempt = useRef<number | undefined>(undefined)
  const superseded =
    startedAttempt.current !== undefined && authAttempt > startedAttempt.current + 1

  useEffect(() => {
    if (superseded) onClose()
  }, [superseded, onClose])

  useEffect(() => {
    if (tried.current || !known || !ready || superseded || auth.authVisible || authDismissing)
      return
    tried.current = true
    publish(known)
  }, [known, ready, superseded, auth.authVisible, authDismissing, publish])

  // why: iOS can't present the sign-in or username modal over this one, so it steps aside until that access changes.
  const [handedOff, setHandedOff] = useState<{ label: string; requested: boolean }>()
  const sawActive = useRef(false)
  const access = connected?.access
  const away = !!access && access.label === handedOff?.label
  const signInReason = translate("connected:phoneSeat.signInReason")
  const requestAccess = () => {
    if (!access) return
    sawActive.current = false
    startedAttempt.current = authAttempt
    const later = Platform.OS === "ios"
    setHandedOff({ label: access.label, requested: !later })
    if (!later) access.request(signInReason)
  }

  useEffect(() => {
    if (!away || !handedOff?.requested || !access || superseded) return
    if (access.active) {
      sawActive.current = true
      return
    }
    if (!sawActive.current) return
    if (access.kind === "username") {
      onClose()
      return
    }
    if (Platform.OS === "web") return
    const timer = setTimeout(onClose, SESSION_SYNC_GRACE_MS)
    return () => clearTimeout(timer)
  }, [away, handedOff?.requested, access, superseded, onClose])

  const note =
    feed.error ?? (connected && !ready ? (connected.blockedReason ?? connected.error) : undefined)
  return (
    <DialogCard
      visible={!away && !authDismissing}
      onDismissed={
        away && !handedOff?.requested
          ? () => {
              startedAttempt.current = authAttempt
              setHandedOff({ label: access.label, requested: true })
              access.request(signInReason)
            }
          : undefined
      }
      onClose={onClose}
      closeDisabled={feed.busy}
      dialogTestID="phone-seat-dialog"
      accessibilityViewIsModal
    >
      {access ? (
        <>
          <Text preset="subheading" tx="connected:phoneSeat.title" />
          <Text
            size="xs"
            tone="dim"
            tx="connected:phoneSeat.signInPrompt"
            txOptions={{ name: phonePlayer?.name ?? "" }}
          />
          <Button
            testID="phone-seat-access"
            text={
              access.kind === "username"
                ? access.label
                : translate("connected:phoneSeat.signInAction")
            }
            preset="primary"
            onPress={requestAccess}
          />
        </>
      ) : known && !feed.error ? (
        <ActivityIndicator testID="phone-seat-busy" />
      ) : (
        <>
          <Text preset="subheading" tx="play:newGame.hostSeatTitle" />
          <Text size="xs" tx="play:newGame.hostSeatMessage" tone="dim" />
          {hosts.map((player) => (
            <Button
              key={player.id}
              testID={`phone-seat-host-${player.seat + 1}`}
              text={player.name}
              disabled={feed.busy || !ready}
              onPress={() => publish(player.id)}
            />
          ))}
        </>
      )}
      {note ? <AlertNote text={note} /> : null}
      <Button tx="common:cancel" disabled={feed.busy} onPress={onClose} />
    </DialogCard>
  )
}
