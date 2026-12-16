import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useAction, useConvexConnectionState } from "convex/react"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { convexErrorMessage, convexRetryAfterMs } from "@/utils/convexError"

import {
  datasetLegalityFreshSince,
  loadCardDetails,
  readCardDetail,
  saveCardDetails,
  staleCardDetails,
} from "./cardDetailsCache"
import { catalogCardDetails } from "./cardFocus"
import { loadedMagicCards, subscribeMagicCards } from "./useMagicCards"
import { api } from "../../../convex/_generated/api"
import { systemDefinition } from "../../../convex/lib/systems"

const noopSubscribe = () => () => {}
const loadedDatasetVersion = () => loadedMagicCards?.()?.versionMs

function localCatalogDetails(
  game: string,
  { cardId, printingId }: { cardId?: string; printingId?: string },
) {
  const printing =
    (printingId ? catalogDb.getPrinting(game, printingId) : undefined) ??
    (cardId ? catalogDb.getPrinting(game, cardId) : undefined) ??
    (cardId ? catalogDb.findPrintingsByCardId(game, cardId)[0] : undefined)
  return printing ? catalogCardDetails(printing) : undefined
}

type CardLookup = {
  detailKey: string
  name: string
  game?: string
  scryfallId?: string
  catalogCardId?: string
  originalReference?: string
  printingId?: string
  providerCardId?: string
  legacyDetailKey?: string
}

export function useCardDetails(card?: CardLookup, requireCommanderRules = false) {
  const byId = useAction(api.cards.byId)
  const byCatalogId = useAction(api.cards.byCatalogId)
  const byPokemonReference = useAction(api.cards.byPokemonReference)
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const connection = useConvexConnectionState()
  const offline = connection?.isWebSocketConnected === false
  const [detailsByKey, setDetailsByKey] = useState<Record<string, FocusedCardDetails>>(() =>
    loadCardDetails(),
  )
  const [failure, setFailure] = useState<{ key: string; message: string; retryAfterMs?: number }>()
  const [attempt, setAttempt] = useState(0)
  const enrichmentAttempts = useRef(new Set<string>())
  const {
    detailKey,
    name,
    game = "mtg",
    scryfallId,
    catalogCardId,
    originalReference,
    printingId,
    providerCardId,
    legacyDetailKey,
  } = card ?? {}
  const cardCatalog = systemDefinition(game)?.integration.capabilities.cardCatalog
  // why: a system with no server catalog (Gundam) resolves cards from the local printings dataset.
  const catalogProvider = cardCatalog?.technical === "available" ? cardCatalog.provider : undefined
  const magicId =
    scryfallId ??
    (catalogProvider === "scryfall"
      ? [printingId, providerCardId].find((id) => id && /^[0-9a-f-]{36}$/i.test(id))
      : undefined)

  const retryDetails = useCallback(() => {
    setFailure(undefined)
    setAttempt((current) => current + 1)
  }, [])

  const datasetVersion = useSyncExternalStore(
    subscribeMagicCards ?? noopSubscribe,
    loadedDatasetVersion,
    loadedDatasetVersion,
  )

  useEffect(() => {
    void datasetVersion
    let active = true
    setFailure((current) => (current?.key === detailKey ? current : undefined))
    async function load() {
      if (!detailKey || !name) return
      const warmed =
        detailsByKey[detailKey] ??
        readCardDetail(detailKey) ??
        (legacyDetailKey
          ? (detailsByKey[legacyDetailKey] ?? readCardDetail(legacyDetailKey))
          : undefined)
      const minUpdatedAt =
        warmed !== undefined ? datasetLegalityFreshSince(game, name, warmed) : undefined
      const enrichmentKey = `${detailKey}:${attempt}:${minUpdatedAt ?? ""}`
      const needsFaces = catalogProvider === "scryfall" && name.includes(" // ")
      const stale =
        warmed !== undefined && staleCardDetails(game, warmed, undefined, undefined, name)
      if (
        warmed &&
        (offline ||
          (!stale &&
            (!needsFaces || warmed.faceDetails !== undefined) &&
            (!requireCommanderRules ||
              (warmed.commanderEligibility &&
                warmed.commanderLegality &&
                warmed.pauperCommanderLegality &&
                warmed.colorIdentity !== undefined &&
                Date.parse(warmed.commanderRulesUpdatedAt ?? "") >= Date.now() - 86_400_000))) ||
          enrichmentAttempts.current.has(enrichmentKey))
      ) {
        if (active && !detailsByKey[detailKey])
          setDetailsByKey((current) => ({ ...current, [detailKey]: warmed }))
        return
      }
      if (offline) {
        const local =
          catalogProvider === undefined && !magicId && catalogCardId
            ? localCatalogDetails(game, { cardId: catalogCardId, printingId })
            : undefined
        if (warmed && !detailsByKey[detailKey])
          setDetailsByKey((current) => ({ ...current, [detailKey]: warmed }))
        if (local && !warmed) {
          saveCardDetails({ [detailKey]: local })
          setDetailsByKey((current) => ({ ...current, [detailKey]: local }))
          return
        }
        if (active) setFailure({ key: detailKey, message: translate("decks:cardDetails.offline") })
        return
      }
      try {
        const details = magicId
          ? await byId({
              scryfallId: magicId,
              deviceId,
              ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
            })
          : catalogCardId
            ? catalogProvider === undefined
              ? localCatalogDetails(game, { cardId: catalogCardId, printingId })
              : catalogCardDetails(await byCatalogId({ game, cardId: catalogCardId, deviceId }))
            : catalogProvider === "tcgdex" && originalReference
              ? catalogCardDetails(await byPokemonReference({ name, originalReference, deviceId }))
              : undefined
        if (!active) return
        if (requireCommanderRules || needsFaces || stale)
          enrichmentAttempts.current.add(enrichmentKey)
        if (details) {
          setFailure(undefined)
          saveCardDetails({ [detailKey]: details })
          setDetailsByKey((current) => ({ ...current, [detailKey]: details }))
          if (needsFaces && details.faceDetails === undefined) {
            setFailure({
              key: detailKey,
              message: translate("decks:cardDetails.facesFailed"),
            })
          } else if (
            requireCommanderRules &&
            !(Date.parse(details.commanderRulesUpdatedAt ?? "") >= Date.now() - 86_400_000)
          ) {
            setFailure({
              key: detailKey,
              message: translate("decks:cardDetails.commanderRulesStale"),
            })
          }
        } else setFailure({ key: detailKey, message: translate("decks:cardDetails.none") })
      } catch (cause) {
        if (active)
          setFailure({
            key: detailKey,
            message: convexErrorMessage(cause, translate("decks:cardDetails.loadFailed")),
            retryAfterMs: convexRetryAfterMs(cause),
          })
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [
    detailKey,
    name,
    game,
    catalogProvider,
    offline,
    magicId,
    catalogCardId,
    originalReference,
    byId,
    byCatalogId,
    byPokemonReference,
    deviceId,
    detailsByKey,
    attempt,
    requireCommanderRules,
    legacyDetailKey,
    datasetVersion,
  ])

  const activeFailure = failure?.key === detailKey ? failure : undefined
  const activeDetails = detailKey ? detailsByKey[detailKey] : undefined
  const needsCurrentRules =
    requireCommanderRules &&
    !offline &&
    !(Date.parse(activeDetails?.commanderRulesUpdatedAt ?? "") >= Date.now() - 86_400_000)
  return {
    detailsByKey,
    details:
      activeDetails && needsCurrentRules
        ? {
            ...activeDetails,
            commanderEligibility: undefined,
            commanderLegality: undefined,
            pauperCommanderLegality: undefined,
          }
        : activeDetails,
    detailsError: activeFailure?.message,
    detailsRetryAfterMs: activeFailure?.retryAfterMs,
    retryDetails,
  }
}
