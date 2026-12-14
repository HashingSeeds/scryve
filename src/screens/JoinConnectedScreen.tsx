import { useEffect, useRef, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"
import { useUser } from "@clerk/expo"
import { useMutation } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { useCollapsingTitle } from "@/components/CollapsingTitle"
import { Header } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { usePendingAuthAction } from "@/features/auth/usePendingAuthAction"
import { onlineOnlyNotice } from "@/features/connected/connectedCopy"
import {
  loadGuestDisplayName,
  loadGuestSession,
  loadGuestToken,
  saveGuestDisplayName,
  saveGuestSession,
} from "@/features/connected/guestSession"
import { INVITE_CODE_LENGTH, normalizeManualCode } from "@/features/connected/inviteLinks"
import { connectedProfileName } from "@/features/connected/useConnectedProfile"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { MAX_PLAYERS } from "@/features/game/domain"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { PLAY_SYSTEM_IDS } from "@/features/game/playSystems"
import { LAN_NAME_MAX_LENGTH, lanPlayAvailable } from "@/features/lan/lanAvailability"
import { translate, translateForStorage } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { convexErrorCode, convexErrorMessage } from "@/utils/convexError"
import { emitTelemetry } from "@/utils/telemetry"

import { InviteScannerScreen } from "./InviteScannerScreen"
import { api } from "../../convex/_generated/api"
import { PLAYER_COLOR_CHOICES } from "../../convex/lib/appearance"
import { CLIENT_VARIANTS } from "../../convex/lib/tableModes"

// why: the server refuses games in a system this build cannot play, rather than letting it render as another one.
const PLAYABLE_SYSTEMS = [...PLAY_SYSTEM_IDS]

const MANUAL_CODE_EXAMPLE = "ABC123"

function joinErrorText(cause: unknown) {
  return convexErrorMessage(
    cause,
    cause instanceof Error ? cause.message : translate("connected:join.failed"),
  )
}

export function JoinConnectedScreen({
  inviteToken,
  access,
  onJoined,
  onScan,
  onUseNearby,
  initialCode = "",
  initialSeat,
  onBack,
  embedded = false,
  onCodeChange,
  nearby,
}: {
  embedded?: boolean
  nearby?: ReactNode
  onCodeChange?: (code: string) => void
  inviteToken?: string
  access?: CloudAccess
  onJoined: (publicId: string) => void
  onScan?: () => void
  onUseNearby?: () => void
  initialCode?: string
  /** why: a seat panel's QR names its seat, so Join claims it without the picker. */
  initialSeat?: number
  onBack?: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const { titleVisible, onScroll } = useCollapsingTitle()
  const { user } = useUser()
  const isWebSocketConnected = useConvexOnline()
  const syncUser = useMutation(api.users.syncCurrent)
  const claimSeat = useMutation(api.games.claimSeat)
  const claimableSeats = useMutation(api.games.claimableSeats)
  const deviceId = useState(() => new LocalGameRepository().getDeviceId())[0]
  const { finishCurrentThen, sheet } = useFinishCurrentGame({ ownerId: access?.ownerId })
  const [code, setCode] = useState(initialCode)
  const [guestName, setGuestName] = useState(loadGuestDisplayName)
  const [scanning, setScanning] = useState(false)
  const [scannedToken, setScannedToken] = useState<string>()
  const [invitedSeat, setInvitedSeat] = useState(initialSeat)
  const token = scannedToken ?? inviteToken
  const pendingSeatRef = useRef<number | undefined>(undefined)
  const inFlightRef = useRef(false)
  const attemptRef = useRef(0)
  const [error, setError] = useState<string>()
  const [guestRateLimited, setGuestRateLimited] = useState(false)
  const [busy, setBusy] = useState(false)
  const [openSeats, setOpenSeats] = useState<number[]>()
  const isGuest = access?.signedIn === false
  const profileName = connectedProfileName(user?.username)
  const normalizedCode = token ? undefined : (normalizeManualCode(code) ?? undefined)
  const currentInviteKey = token ?? normalizedCode
  const validInput = Boolean(currentInviteKey)
  const picking = (openSeats?.length ?? 0) > 1
  const title = translate(token ? "connected:join.invitedTitle" : "connected:join.codeTitle")
  useEffect(() => {
    if (!isGuest) setGuestRateLimited(false)
  }, [isGuest])
  const pendingJoin = usePendingAuthAction({
    ready: Boolean(access?.ready) && validInput,
    stepActive: access?.kind === "username" ? Boolean(access.active) : false,
    onNextStep: access?.kind === "username" ? () => access.request() : undefined,
    onContinue: () => {
      if (!isWebSocketConnected) {
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "offline",
        })
        setError(onlineOnlyNotice("join"))
        return
      }
      inFlightRef.current = true
      void joinNow(pendingSeatRef.current, false, ++attemptRef.current)
    },
  })
  function changeCode(value: string) {
    attemptRef.current += 1
    inFlightRef.current = false
    setBusy(false)
    pendingJoin.cancel()
    setCode(value)
    setError(undefined)
    setGuestRateLimited(false)
    setOpenSeats(undefined)
    setInvitedSeat(undefined)
    onCodeChange?.(value)
  }
  function chooseToken(value?: string) {
    attemptRef.current += 1
    inFlightRef.current = false
    setBusy(false)
    pendingJoin.cancel()
    setScannedToken(value)
    setError(undefined)
    setGuestRateLimited(false)
    setOpenSeats(undefined)
    setInvitedSeat(undefined)
  }

  function join(seat?: number) {
    if (busy || inFlightRef.current) return
    captureAnalytics("connection_attempt", { action: "join", stage: "started" })
    if (access && !access.ready && access.signedIn !== false) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "access" })
      pendingSeatRef.current = seat
      pendingJoin.start(() => access.request(translate("connected:join.signInReason")), {
        skipNextStep: access.kind === "username",
      })
      return
    }
    if (!isWebSocketConnected) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "offline" })
      setError(onlineOnlyNotice("join"))
      return
    }
    inFlightRef.current = true
    void joinNow(seat, isGuest, ++attemptRef.current)
  }

  // why: the invite and seat are settled before the Finish current game question, so a player never ends their local game for a lobby they can't join.
  async function joinNow(seat: number | undefined, asGuest: boolean, attempt: number) {
    const startedAt = Date.now()
    const found = await lookUpSeat(seat, startedAt, asGuest, attempt)
    if (attempt === attemptRef.current) inFlightRef.current = false
    if (found && attempt === attemptRef.current)
      finishCurrentThen(() => {
        if (attempt === attemptRef.current)
          void claim(found.manualCode, found.publicId, seat, startedAt, asGuest, attempt)
      })
  }

  async function lookUpSeat(
    seat: number | undefined,
    startedAt: number,
    asGuest: boolean,
    attempt: number,
  ) {
    let failureReason: "profile" | "request" = asGuest ? "request" : "profile"
    try {
      setBusy(true)
      setError(undefined)
      setGuestRateLimited(false)
      if (!validInput) {
        captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "input" })
        if (attempt === attemptRef.current) setError(translate("connected:join.invalidCode"))
        return undefined
      }
      if (!asGuest) {
        await syncUser({
          displayName: profileName,
          avatarUrl: user?.imageUrl,
          username: user?.username ?? "",
        })
      }
      if (attempt !== attemptRef.current) return undefined
      const manualCode = token ? undefined : (normalizeManualCode(code) ?? undefined)
      if (!token && !manualCode) {
        captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "input" })
        setError(translate("connected:join.invalidManualCode", { length: INVITE_CODE_LENGTH }))
        return undefined
      }
      failureReason = "request"
      const lookup = await claimableSeats({
        token,
        manualCode,
        systems: PLAYABLE_SYSTEMS,
        variants: [...CLIENT_VARIANTS],
        maxSeats: MAX_PLAYERS,
        deviceId,
      })
      if (attempt !== attemptRef.current) return undefined
      // why: nearby and online codes share one shape, so a code no online game has may be a nearby game on another Wi-Fi.
      if ("invalid" in lookup)
        throw new Error(
          translate(
            manualCode && lanPlayAvailable()
              ? "connected:join.noGameOnWifi"
              : "connected:join.invalidInvite",
          ),
        )
      const seats = lookup.seats
      if (seats.length > 1 && seat === undefined) {
        setOpenSeats(seats)
        return undefined
      }
      if (seat !== undefined && !seats.includes(seat)) {
        setOpenSeats(seats.length > 1 ? seats : undefined)
        setInvitedSeat(undefined)
        setError(translate("connected:join.seatTaken"))
        return undefined
      }
      return {
        manualCode,
        publicId: "publicId" in lookup ? lookup.publicId : undefined,
      }
    } catch (cause) {
      if (attempt !== attemptRef.current) return undefined
      if (asGuest && convexErrorCode(cause) === "guest_rate_limited") {
        pendingSeatRef.current = seat
        setGuestRateLimited(true)
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "request",
        })
        return undefined
      }
      if (
        asGuest &&
        access?.signedIn === false &&
        convexErrorCode(cause) === "deck_required_sign_in"
      ) {
        pendingSeatRef.current = seat
        pendingJoin.start(() => access.request(translate("connected:join.signInReason")))
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "access",
        })
        return undefined
      }
      joinFailed(cause, failureReason, startedAt)
      return undefined
    } finally {
      if (attempt === attemptRef.current) {
        inFlightRef.current = false
        setBusy(false)
      }
    }
  }

  async function claim(
    manualCode: string | undefined,
    publicId: string | undefined,
    seat: number | undefined,
    startedAt: number,
    asGuest: boolean,
    attempt: number,
  ) {
    let requestSucceeded = false
    inFlightRef.current = true
    try {
      setBusy(true)
      setError(undefined)
      setGuestRateLimited(false)
      const resolvedGuestName =
        (showGuestNameField ? guestName.trim() : loadGuestDisplayName()) ||
        translateForStorage("board:playerNames.default", { number: 2 })
      const displayName = asGuest ? resolvedGuestName : profileName
      const existingGuestSession = asGuest && publicId ? loadGuestSession(publicId) : undefined
      const existingGuestToken =
        existingGuestSession?.guestToken ??
        (asGuest && publicId ? loadGuestToken(publicId) : undefined)
      const result = await claimSeat({
        token,
        manualCode,
        ...(seat === undefined ? {} : { seat }),
        ...(existingGuestToken ? { guestToken: existingGuestToken } : {}),
        displayName,
        color: PLAYER_COLOR_CHOICES[0],
        deviceId,
        systems: PLAYABLE_SYSTEMS,
        variants: [...CLIENT_VARIANTS],
        editsAnySeat: true,
        maxSeats: MAX_PLAYERS,
      })
      if (!result) throw new Error(translate("connected:join.invalidInvite"))
      if (asGuest && "guestToken" in result && typeof result.guestToken === "string") {
        const currentSession = loadGuestSession(result.publicId)
        saveGuestSession({
          publicId: result.publicId,
          guestToken: result.guestToken,
          seat: result.seat,
          isHost: currentSession?.isHost ?? false,
          displayName,
        })
      }
      requestSucceeded = true
      emitTelemetry("join.completed", { durationMs: Date.now() - startedAt, outcome: "success" })
      captureAnalytics("connection_attempt", { action: "join", stage: "succeeded" })
      onJoined(result.publicId)
    } catch (cause) {
      if (attempt !== attemptRef.current) return
      if (asGuest && convexErrorCode(cause) === "guest_rate_limited") {
        pendingSeatRef.current = seat
        setGuestRateLimited(true)
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "request",
        })
        return
      }
      if (
        asGuest &&
        access?.signedIn === false &&
        convexErrorCode(cause) === "deck_required_sign_in"
      ) {
        pendingSeatRef.current = seat
        pendingJoin.start(() => access.request(translate("connected:join.signInReason")))
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "access",
        })
        return
      }
      if (requestSucceeded) setError(joinErrorText(cause))
      else joinFailed(cause, "request", startedAt)
    } finally {
      if (attempt === attemptRef.current) {
        inFlightRef.current = false
        setBusy(false)
      }
    }
  }

  function joinFailed(cause: unknown, reason: "profile" | "request", startedAt: number) {
    captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason })
    emitTelemetry("join.failed", { durationMs: Date.now() - startedAt, outcome: "rejected" })
    setError(joinErrorText(cause))
  }

  const joinOfflineNotice = onlineOnlyNotice("join")
  const showGuestNameField = isGuest && (!nearby || !lanPlayAvailable())

  if (scanning)
    return (
      <InviteScannerScreen
        embedded={embedded}
        onCancel={() => setScanning(false)}
        onInvite={(invite) => {
          setError(undefined)
          if (invite.kind === "token") {
            chooseToken(invite.token)
            setInvitedSeat(invite.seat)
          } else if (invite.kind === "code") {
            chooseToken(undefined)
            changeCode(invite.code)
            setInvitedSeat(invite.seat)
          } else {
            setError(translate("connected:scanner.untrusted"))
          }
          setScanning(false)
        }}
      />
    )

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={embedded ? colors.surface : undefined}
      contentContainerStyle={themed($screen)}
    >
      {!embedded ? <Header title={titleVisible ? title : ""} onBack={onBack} /> : null}
      <ScrollView
        style={$styles.flex1}
        contentContainerStyle={[themed($content), embedded && themed($embeddedContent)]}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        {token ? null : nearby}
        <View style={themed($hero)}>
          <Text
            preset={embedded ? "subheading" : "heading"}
            accessibilityRole="header"
            text={title}
          />
          <Text
            size="sm"
            tone="dim"
            tx={token ? "connected:join.invitedBody" : "connected:join.codeBody"}
            txOptions={{ length: INVITE_CODE_LENGTH }}
          />
        </View>
        {showGuestNameField ? (
          <View style={themed($section)}>
            <TextField
              testID="guest-join-name-input"
              labelTx="connected:guest.nameLabel"
              placeholderTx="connected:guest.namePlaceholder"
              value={guestName}
              maxLength={LAN_NAME_MAX_LENGTH}
              autoCorrect={false}
              onChangeText={(next) => {
                setGuestName(next)
                saveGuestDisplayName(next)
              }}
            />
          </View>
        ) : null}
        {!token ? (
          <View style={themed($section)}>
            <TextField
              testID="manual-code-input"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              labelTx="connected:invite.code"
              placeholder={MANUAL_CODE_EXAMPLE}
              value={code}
              onChangeText={changeCode}
              style={themed($codeInput)}
            />
            {access && !access.loading && access.signedIn === false ? (
              <Text
                testID="join-signed-out-hint"
                size="xs"
                tone="dim"
                tx="connected:join.signedOutHint"
              />
            ) : null}
            {onScan || embedded ? (
              <Button
                testID="scan-invite-button"
                tx="connected:join.scan"
                style={themed($secondaryAction)}
                onPress={() => {
                  attemptRef.current += 1
                  inFlightRef.current = false
                  setBusy(false)
                  pendingJoin.cancel()
                  if (onScan) onScan()
                  else setScanning(true)
                }}
              />
            ) : null}
          </View>
        ) : null}
        {scannedToken ? (
          <Button tx="connected:join.differentInvitation" onPress={() => chooseToken(undefined)} />
        ) : null}
        {user?.username ? (
          <View style={themed($section)}>
            <Text
              testID="join-username"
              weight="medium"
              tx="connected:join.joiningAs"
              txOptions={{ username: user.username }}
            />
          </View>
        ) : null}
        {picking ? (
          <View style={themed($section)}>
            <Text weight="medium" tx="connected:join.pickSeat" />
            <Text size="xs" tone="dim" tx="connected:join.pickSeatBody" />
            {openSeats?.map((seat) => (
              <Button
                key={seat}
                testID={`claim-seat-${seat}-button`}
                tx="connected:seatNumber"
                txOptions={{ seat }}
                disabled={busy}
                onPress={() => join(seat)}
              />
            ))}
          </View>
        ) : null}
        {guestRateLimited && access?.signedIn === false ? (
          <View testID="join-guest-rate-limit-card" style={themed($previewCard)}>
            <Text size="sm" weight="medium" tx="connected:guest.limitTitle" />
            <Text size="xs" tone="dim" tx="connected:guest.limitBody" />
            <View style={themed($limitActions)}>
              <Button
                testID="join-guest-limit-sign-in"
                preset="primary"
                tx="connected:guest.signInAction"
                style={$styles.flex1}
                onPress={() => {
                  pendingJoin.start(() => access.request(translate("connected:join.signInReason")))
                }}
              />
              {onUseNearby && lanPlayAvailable() ? (
                <Button
                  testID="join-guest-limit-nearby"
                  tx="connected:guest.useNearbyAction"
                  style={$styles.flex1}
                  onPress={onUseNearby}
                />
              ) : null}
            </View>
          </View>
        ) : null}
        {access?.message ? <Text size="xs" text={access.message} /> : null}
        {error ? <AlertNote testID="join-error" text={error} /> : null}
        {!isWebSocketConnected && error !== joinOfflineNotice ? (
          <AlertNote text={joinOfflineNotice} />
        ) : null}
      </ScrollView>
      <BottomActionBar style={embedded ? themed($embeddedFooter) : undefined}>
        <View style={embedded ? themed($embeddedActions) : undefined}>
          <Button
            testID="claim-seat-button"
            disabled={
              busy ||
              picking ||
              Boolean(access?.loading) ||
              (!access && !isWebSocketConnected) ||
              !validInput
            }
            text={
              busy
                ? translate("connected:join.joining")
                : access && !access.ready && !access.loading && access.signedIn !== false
                  ? (access.actionLabel ?? translate("connected:join.join"))
                  : translate("connected:join.join")
            }
            preset="primary"
            style={embedded ? undefined : themed($primaryAction)}
            onPress={() => join(invitedSeat)}
          />
          {embedded ? <View style={$footerSpace} /> : null}
        </View>
      </BottomActionBar>
      {sheet}
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = () => ({ flex: 1 })
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  gap: spacing.lg,
  paddingVertical: spacing.lg,
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xl,
})
const $hero: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $previewCard: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  gap: spacing.xs,
  padding: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})
const $limitActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
  marginTop: spacing.xxs,
})
const $codeInput: ThemedStyle<TextStyle> = () => ({ letterSpacing: 4 })
const $primaryAction: ThemedStyle<ViewStyle> = () => ({ minHeight: 52 })
const $secondaryAction: ThemedStyle<ViewStyle> = () => ({ minHeight: 48 })

const $embeddedContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingTop: 0,
  gap: spacing.md,
})
const $embeddedFooter: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  backgroundColor: colors.surface,
  paddingHorizontal: spacing.md,
  paddingTop: spacing.sm,
})
const $footerSpace: ViewStyle = { height: 44 }

const $embeddedActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720 - spacing.md * 2,
  alignSelf: "center",
  gap: spacing.xs,
})
