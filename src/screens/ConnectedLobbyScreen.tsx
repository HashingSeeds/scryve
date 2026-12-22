import { useEffect, useRef, useState, type ReactNode } from "react"
import { Share } from "react-native"
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react"
import type { FunctionArgs } from "convex/server"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { remoteValue } from "@/features/async/remoteState"
import { readPublicCloudConfig } from "@/features/auth/config"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { onlineOnlyNotice, type LobbyExitAction } from "@/features/connected/connectedCopy"
import { loadGuestToken, removeGuestSession } from "@/features/connected/guestSession"
import { buildInviteQrPayload, buildInviteUrl } from "@/features/connected/inviteLinks"
import type { LobbyDeckState, LobbyDeviceDecks } from "@/features/connected/LobbySeatList"
import { removeResumeEntryEverywhere } from "@/features/connected/persistence"
import {
  PlayerActionsDialog,
  type ReportablePlayer,
} from "@/features/connected/PlayerActionsDialog"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { keepSharedDeck, loadSharedDecks, lobbySharedDeck } from "@/features/decks/sharedDecks"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { LobbyDeviceDeckSource } from "@/features/lobby/LobbyDeviceDeckSource"
import { LobbyClosedScreen, LobbyStatusScreen, LobbyView } from "@/features/lobby/LobbyView"
import { WatchSheet } from "@/features/watch/WatchSheet"
import { translate } from "@/i18n/translate"
import { captureAnalytics, captureGame } from "@/utils/analytics"
import { convexErrorMessage, isGameUnavailableError } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import {
  isPlayerMarkShape,
  isProMarkShape,
  shapeForSeat,
  shownMarkShape,
  type PlayerAppearance,
} from "../../convex/lib/appearance"
import { isTeamVariant } from "../../convex/lib/teamVariants"

export function ConnectedLobbyScreen({
  publicId,
  onStarted,
  onBack,
  onLeft,
  onManageDecks,
  onAddDeck,
}: {
  publicId: string
  onStarted: () => void
  onBack?: () => void
  onLeft?: () => void
  onManageDecks?: (system: string) => void
  onAddDeck?: () => void
}) {
  return (
    <ConvexQueryBoundary
      resetKey={publicId}
      fallback={({ error, retry }) => {
        const gone = isGameUnavailableError(error)
        return (
          <LobbyStatusScreen
            message={translate(gone ? "connected:gameGone" : "connected:lobby.unavailable")}
            error
            {...(gone ? {} : { retry })}
            onBack={
              onBack
                ? () => {
                    if (gone) {
                      removeResumeEntryEverywhere(publicId)
                      removeGuestSession(publicId)
                    }
                    onBack()
                  }
                : undefined
            }
          />
        )
      }}
    >
      <ConnectedLobbyContent
        publicId={publicId}
        onStarted={onStarted}
        onBack={onBack}
        onLeft={onLeft}
        onManageDecks={onManageDecks}
        onAddDeck={onAddDeck}
      />
    </ConvexQueryBoundary>
  )
}

function ConnectedLobbyContent({
  publicId,
  onStarted,
  onBack,
  onLeft,
  onManageDecks,
  onAddDeck,
}: {
  publicId: string
  onStarted: () => void
  onBack?: () => void
  onLeft?: () => void
  onManageDecks?: (system: string) => void
  onAddDeck?: () => void
}) {
  const deviceId = useRef(new LocalGameRepository().getDeviceId()).current
  const { isAuthenticated } = useConvexAuth()
  const guestToken = loadGuestToken(publicId)
  const guestArg = guestToken ? { guestToken } : {}
  const isGuest = !isAuthenticated && Boolean(guestToken)
  const lobby = useQuery(api.games.lobbyProjection, {
    publicId,
    deviceId,
    includeRecentOperationIds: false,
    ...guestArg,
  })
  const isWebSocketConnected = useConvexOnline()
  const updateSettings = useMutation(api.games.updateLobbySettings)
  const swapSeats = useMutation(api.games.swapLobbySeats)
  const [savingSettings, setSavingSettings] = useState(false)
  const settingsInFlight = useRef(false)
  const start = useMutation(api.games.startGame)
  const noteAnySeatSupport = useMutation(api.games.noteAnySeatSupport)
  const unmarkedSeat =
    lobby?.status === "lobby" &&
    lobby.players.some((player) => player.controlledByMe && !player.editsAnySeat)
  useEffect(() => {
    if (unmarkedSeat && isWebSocketConnected)
      noteAnySeatSupport({
        publicId,
        deviceId,
        ...(guestToken ? { guestToken } : {}),
      }).catch(() => undefined)
  }, [deviceId, guestToken, isWebSocketConnected, noteAnySeatSupport, publicId, unmarkedSeat])
  const leave = useMutation(api.games.leaveMyGame)
  const abandon = useMutation(api.games.abandonGame)
  const convex = useConvex()
  const selectDeck = useMutation(api.decks.selectForSeat)
  const [sharedDecks, setSharedDecks] = useState(loadSharedDecks)
  const setAppearance = useMutation(api.games.setMyAppearance)
  const billing = useRevenueCat()
  const [actionError, setActionError] = useState<string>()
  const [leaving, setLeaving] = useState(false)
  const [playerToReport, setPlayerToReport] = useState<ReportablePlayer>()
  const [savingAppearance, setSavingAppearance] = useState(false)
  const [starting, setStarting] = useState(false)
  const [selectingDeckSeats, setSelectingDeckSeats] = useState<ReadonlySet<number>>(new Set())
  const startInFlight = useRef(false)
  const selectingDeckSeatsInFlight = useRef(new Set<number>())
  const didNavigateToGame = useRef(false)
  const observedLobby = useRef(false)

  useEffect(() => {
    observedLobby.current = false
    didNavigateToGame.current = false
  }, [publicId])

  useEffect(() => {
    if (lobby?.status === "lobby") observedLobby.current = true
    if (lobby?.status === "active" && !didNavigateToGame.current) {
      if (observedLobby.current)
        captureGame(
          "game_started",
          {
            id: publicId,
            system: lobby.system,
            format: lobby.format,
            playerCount: lobby.playerCount,
          },
          "connected",
        )
      didNavigateToGame.current = true
      onStarted()
    }
  }, [lobby, onStarted, publicId])
  const origin = readPublicCloudConfig()
  const inviteUrl =
    lobby?.invitation?.token && origin.configured
      ? buildInviteUrl(origin.value.inviteOrigin, lobby.invitation.token)
      : undefined
  const inviteQrPayload = lobby?.invitation?.token
    ? buildInviteQrPayload(lobby.invitation.token, lobby.invitation.manualCode)
    : null
  const manualCode = lobby?.invitation?.manualCode

  const chooseVersion = (seat: number, deckVersionId?: string) =>
    selectSeatDeck(
      seat,
      deckVersionId ? { deckVersionId: deckVersionId as Id<"deckVersions"> } : {},
    )

  async function seatSharedDeck(seat: number, deckKey: string) {
    const kept = sharedDecks.find((shared) => shared.deckKey === deckKey)
    if (!kept || selectingDeckSeatsInFlight.current.has(seat)) return
    if (!isWebSocketConnected) return setActionError(onlineOnlyNotice("deck"))
    const fresh = await convex.query(api.decks.shared, { token: kept.token }).catch(() => undefined)
    if (fresh === undefined) return setActionError(translate("connected:lobby.errors.selectDeck"))
    if (fresh === null) return setActionError(translate("decks:shared.unavailable"))
    keepSharedDeck(fresh, kept.token)
    setSharedDecks(loadSharedDecks())
    await selectSeatDeck(seat, { shareToken: kept.token, deckFingerprint: fresh.fingerprint })
  }

  async function selectSeatDeck(
    seat: number,
    choice: Omit<FunctionArgs<typeof api.decks.selectForSeat>, "publicId" | "seat">,
  ) {
    if (selectingDeckSeatsInFlight.current.has(seat)) return
    if (!isWebSocketConnected) {
      setActionError(onlineOnlyNotice("deck"))
      return
    }
    selectingDeckSeatsInFlight.current.add(seat)
    setSelectingDeckSeats(new Set(selectingDeckSeatsInFlight.current))
    try {
      setActionError(undefined)
      await selectDeck({ publicId, seat, ...choice })
      if (choice.deckVersionId || choice.shareToken)
        captureAnalytics("deck_used", { feature: "assigned" })
    } catch (cause) {
      setActionError(convexErrorMessage(cause, translate("connected:lobby.errors.selectDeck")))
    } finally {
      selectingDeckSeatsInFlight.current.delete(seat)
      setSelectingDeckSeats(new Set(selectingDeckSeatsInFlight.current))
    }
  }

  async function changeSettings(
    settings:
      | Omit<FunctionArgs<typeof api.games.updateLobbySettings>, "publicId">
      | { swap: Omit<FunctionArgs<typeof api.games.swapLobbySeats>, "publicId"> },
  ) {
    if (settingsInFlight.current || startInFlight.current || !isWebSocketConnected) return
    settingsInFlight.current = true
    setSavingSettings(true)
    try {
      setActionError(undefined)
      if ("swap" in settings) await swapSeats({ publicId, ...settings.swap, ...guestArg })
      else await updateSettings({ publicId, ...settings, ...guestArg })
    } catch (cause) {
      setActionError(convexErrorMessage(cause, translate("connected:lobby.errors.updateSettings")))
    } finally {
      settingsInFlight.current = false
      setSavingSettings(false)
    }
  }

  async function startGame() {
    if (startInFlight.current || settingsInFlight.current) return
    if (!isWebSocketConnected) {
      setActionError(onlineOnlyNotice("start"))
      return
    }

    startInFlight.current = true
    setStarting(true)
    try {
      setActionError(undefined)
      await start({ publicId, ...guestArg })
    } catch (cause) {
      setActionError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:lobby.errors.start"),
        ),
      )
    } finally {
      startInFlight.current = false
      setStarting(false)
    }
  }

  async function shareInvite() {
    try {
      setActionError(undefined)
      if (inviteUrl) {
        // why: the message already holds the link; also passing `url` makes iOS Messages attach it twice.
        await Share.share({
          message: translate("connected:invite.shareMessage", { url: inviteUrl }),
        })
      } else if (manualCode) {
        await Share.share({
          message: translate("connected:invite.shareMessageCode", { code: manualCode }),
        })
      }
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : translate("connected:invite.shareFailed"),
      )
    }
  }

  async function saveAppearance(seat: number, draft: PlayerAppearance, keepColor?: boolean) {
    try {
      setSavingAppearance(true)
      setActionError(undefined)
      const freeShape = lobby?.players.find((player) => player.seat === seat)?.shape
      const pro = isProMarkShape(draft.shape)
      await setAppearance({
        publicId,
        seat,
        color: draft.color,
        shape: !pro ? draft.shape : isPlayerMarkShape(freeShape) ? freeShape : shapeForSeat(seat),
        proShape: pro ? draft.shape : null,
        ...(keepColor ? { keepColor } : {}),
        ...guestArg,
      })
      return true
    } catch (cause) {
      setActionError(convexErrorMessage(cause, translate("connected:lobby.errors.appearance")))
      return false
    } finally {
      setSavingAppearance(false)
    }
  }

  async function confirmExit(action: LobbyExitAction) {
    if (!isWebSocketConnected) {
      setActionError(onlineOnlyNotice("exit"))
      return false
    }
    try {
      setLeaving(true)
      setActionError(undefined)
      if (action === "abandon") await abandon({ publicId, ...guestArg })
      else await leave({ publicId, deviceId, ...guestArg })
      if (isGuest) removeGuestSession(publicId)
      onLeft?.()
      return true
    } catch (cause) {
      setActionError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:lobby.errors.leave"),
        ),
      )
      return false
    } finally {
      setLeaving(false)
    }
  }

  if (lobby === undefined)
    return <LobbyStatusScreen message={translate("connected:lobby.loading")} onBack={onBack} />

  if (lobby.status === "abandoned" || lobby.status === "finished")
    return (
      <LobbyClosedScreen status={lobby.status} onClose={onLeft ?? onBack ?? (() => undefined)} />
    )

  return (
    <LobbyView
      lobby={lobby}
      heading={
        manualCode ? { text: manualCode, label: translate("connected:invite.code") } : undefined
      }
      online={isWebSocketConnected}
      outdatedNames={lobby.players
        .filter((player) => !player.controlledByMe && !player.editsAnySeat)
        .map((player) => player.displayName)}
      offlineNotice={onlineOnlyNotice("start")}
      exitOfflineNotice={onlineOnlyNotice("exit")}
      error={actionError}
      starting={starting}
      savingSettings={savingSettings}
      leaving={leaving}
      onStart={() => void startGame()}
      onExit={confirmExit}
      onBack={onBack}
      onChangePlayerCount={(playerCount) => void changeSettings({ playerCount })}
      onChangeDeckRequired={
        isGuest ? undefined : (deckRequired) => void changeSettings({ deckRequired })
      }
      onSwapSeats={
        lobby.isHost && isTeamVariant(lobby.variant)
          ? (first, second) => void changeSettings({ swap: { first, second } })
          : undefined
      }
      invite={{
        qrPayload: inviteQrPayload,
        manualCode,
        onShare: inviteUrl || manualCode ? shareInvite : undefined,
        // why: same rule as the board's canWatch; this screen is always cloud and has already ruled out abandoned games.
        ...(lobby.isHost && !isGuest
          ? { watch: (sheet) => <WatchSheet publicId={publicId} {...sheet} /> }
          : {}),
      }}
      decks={
        isGuest
          ? undefined
          : {
              source: (render) => (
                <LobbyDeckSource online={isWebSocketConnected} onUse={chooseVersion}>
                  {render}
                </LobbyDeckSource>
              ),
              selectingSeats: selectingDeckSeats,
              onSelect: (seat, deckVersionId) => void chooseVersion(seat, deckVersionId),
              shared: {
                decks: sharedDecks.map(lobbySharedDeck),
                onUse: (seat, deckKey) => void seatSharedDeck(seat, deckKey),
              },
              onManage: onManageDecks ? () => onManageDecks(lobby.system) : undefined,
              onAddDeck,
            }
      }
      appearance={{
        saving: savingAppearance,
        proLocked: isGuest || !billing.isCountPro,
        foil: !isGuest && billing.isFoil,
        save: saveAppearance,
        presentPaywall: async () => {
          await billing.presentPaywall()
        },
      }}
      onReport={
        isGuest
          ? undefined
          : (seat) =>
              seat.playerId
                ? setPlayerToReport({
                    playerId: seat.playerId,
                    seat: seat.seat,
                    displayName: seat.displayName,
                    color: seat.color,
                    ...(shownMarkShape(seat) ? { shape: shownMarkShape(seat) } : {}),
                    controlledByMe: false,
                  })
                : undefined
      }
    >
      {playerToReport ? (
        <PlayerActionsDialog
          publicId={publicId}
          players={[playerToReport]}
          onClose={() => setPlayerToReport(undefined)}
        />
      ) : null}
    </LobbyView>
  )
}

type DeckRender = (state: LobbyDeckState, device?: LobbyDeviceDecks) => ReactNode

function LobbyDeckSource({
  online,
  onUse,
  children,
}: {
  online: boolean
  onUse: (seat: number, deckVersionId: string) => Promise<void>
  children: DeckRender
}) {
  return (
    <ConvexQueryBoundary fallback={({ retry }) => children({ status: "error", retry })}>
      <LobbyDeckQuery online={online} onUse={onUse}>
        {children}
      </LobbyDeckQuery>
    </ConvexQueryBoundary>
  )
}

function LobbyDeckQuery({
  online,
  onUse,
  children,
}: {
  online: boolean
  onUse: (seat: number, deckVersionId: string) => Promise<void>
  children: DeckRender
}) {
  const result = useQuery(api.decks.listMine, { compact: true })
  return (
    <LobbyDeviceDeckSource online={online} capacity={result?.capacity} onUse={onUse}>
      {(device) => children(remoteValue(result?.decks), device)}
    </LobbyDeviceDeckSource>
  )
}
