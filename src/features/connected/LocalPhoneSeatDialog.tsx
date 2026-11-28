import { useEffect, useRef, useState } from "react"
import { ActivityIndicator } from "react-native"
import { router } from "expo-router"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { DialogCard } from "@/components/DialogCard"
import { Text } from "@/components/Text"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { localGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, PlayerId } from "@/features/game/types"
import type { ConnectedHostFeed, LocalConnectFeed } from "@/screens/NewGameScreen"

import { ConnectedSetupSource } from "./ConnectedSetupSource"
import { LocalGamePublishSource, type PublishedGame } from "./LocalGamePublishSource"

export function useLocalPhoneSeat() {
  const auth = useAuthAccess()
  const [phone, setPhone] = useState<{ game: LocalGame; playerId: PlayerId }>()
  return {
    onPhoneSeat: auth.configured
      ? (game: LocalGame, playerId: PlayerId) => setPhone({ game, playerId })
      : undefined,
    phoneSeatDialog: phone ? (
      <LocalPhoneSeatDialog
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
  localGameRepository.clearActiveGame()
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
  const hosts = game.players.filter(({ id }) => id !== phonePlayerId)
  const mine = game.account?.mePlayerId
  const known = mine && mine !== phonePlayerId ? mine : hosts.length === 1 ? hosts[0].id : undefined
  const ready = Boolean(connected?.ready) && !connected?.access
  const { publish } = feed
  const tried = useRef(false)
  useEffect(() => {
    if (tried.current || !known || !ready) return
    tried.current = true
    publish(known)
  }, [known, ready, publish])

  const note =
    feed.error ?? (connected && !ready ? (connected.blockedReason ?? connected.error) : undefined)
  return (
    <DialogCard visible onClose={onClose} dialogTestID="phone-seat-dialog" accessibilityViewIsModal>
      {connected?.access ? (
        <Button
          testID="phone-seat-access"
          text={connected.access.label}
          preset="primary"
          onPress={connected.access.request}
        />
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
