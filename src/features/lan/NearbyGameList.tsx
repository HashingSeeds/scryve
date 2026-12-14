import { useCallback, useEffect, useRef, useState } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import type { Service } from "react-native-zeroconf"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { saveGuestDisplayName } from "@/features/connected/guestSession"
import { normalizeManualCode } from "@/features/connected/inviteLinks"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { LAN_NAME_MAX_LENGTH, lanPlayAvailable, loadLanName, saveLanName } from "./lanAvailability"
import { lanSession, useLanSessionSlice, type LanSessionState } from "./lanSession"
import { nearbyGameCode } from "./nearbyCode"
import { OpenSettingsButton } from "./NearbyStatusScreen"
import { useNearbyGames } from "./useNearbyGames"

const selectTable = ({ role, lobby }: LanSessionState) =>
  role ? (lobby?.status === "finished" ? "finished" : "playing") : undefined

type NearbyGameListProps = {
  code?: string
  findsCode?: boolean
  ownerId?: string
  onJoin: () => void
}

export function NearbyGameList({ code, findsCode, ownerId, onJoin }: NearbyGameListProps) {
  const table = useLanSessionSlice(selectTable)
  if (!lanPlayAvailable()) return null
  const backToGame = (
    <Button testID="back-to-nearby-game" tx="connected:nearby.backToGame" onPress={onJoin} />
  )
  if (table === "playing") return backToGame
  // why: a finished table only waits for a rematch, so it must not hide other games.
  return (
    <>
      {table === "finished" ? backToGame : null}
      <NearbyGames code={code} findsCode={findsCode} ownerId={ownerId} onJoin={onJoin} />
    </>
  )
}

function NearbyGames({ code, findsCode, ownerId, onJoin }: NearbyGameListProps) {
  const { themed } = useAppTheme()
  const { denied, games, scannedLong } = useNearbyGames(true)
  const [name, setName] = useState(loadLanName)
  const { finishCurrentThen, sheet } = useFinishCurrentGame({ ownerId })
  const wanted = code ? normalizeManualCode(code) : null
  const match = wanted
    ? games.find((service) => nearbyGameCode(service.name) === wanted)
    : undefined
  const join = useCallback(
    (service: Service) =>
      finishCurrentThen(() => {
        void lanSession.join(service)
        onJoin()
      }),
    [finishCurrentThen, onJoin],
  )
  // why: Zeroconf hands back a new service object on every resolve, and can drop a service and report it again, so a code asks once per game it names; only clearing or changing the code asks again.
  const prompted = useRef<{ code: string | null; name?: string }>(undefined)
  useEffect(() => {
    if (prompted.current?.code !== wanted) prompted.current = { code: wanted }
    if (!match || prompted.current.name === match.name) return
    prompted.current = { code: wanted, name: match.name }
    join(match)
  }, [wanted, match, join])
  return (
    <View testID="nearby-games" style={themed($section)}>
      <Text preset="subheading" accessibilityRole="header" tx="connected:nearby.title" />
      {denied ? (
        <>
          <AlertNote text={translate("connected:nearby.accessDenied")} />
          <OpenSettingsButton />
        </>
      ) : null}
      <TextField
        labelTx="connected:nearby.nameLabel"
        placeholderTx="connected:nearby.namePlaceholder"
        value={name}
        maxLength={LAN_NAME_MAX_LENGTH}
        autoCorrect={false}
        onChangeText={(next) => {
          setName(next)
          saveLanName(next)
          saveGuestDisplayName(next)
        }}
      />
      {findsCode && wanted && !match ? (
        <Text
          tone="dim"
          tx={scannedLong ? "connected:nearby.codeNotFound" : "connected:nearby.findingCode"}
          txOptions={{ code: wanted }}
        />
      ) : games.length === 0 ? (
        <Text
          tone="dim"
          tx={scannedLong ? "connected:nearby.notFound" : "connected:nearby.empty"}
        />
      ) : null}
      {games.map((service) => (
        <Button
          key={service.name}
          testID={`join-nearby-${service.name}`}
          tx="connected:nearby.join"
          txOptions={{ name: service.name }}
          onPress={() => join(service)}
        />
      ))}
      {sheet}
    </View>
  )
}

const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
