import { useEffect, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { useConvex } from "convex/react"

import { Icon } from "@/components/Icon"
import { RetryableError } from "@/components/RetryableError"
import { Text } from "@/components/Text"
import { localGameRepository } from "@/features/game/localPersistence"
import { ensureCardRulings, lookupOfflineCardRulings } from "@/features/rules/cardRulings"
import { formatDate, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage, convexRetryAfterMs } from "@/utils/convexError"
import { load, save } from "@/utils/storage"

import { api } from "../../convex/_generated/api"
import { type CardRuling, rulingIdentity } from "../../convex/lib/cardRulings"

type Rulings =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "loaded"; rulings: CardRuling[] }
  | { kind: "failed"; message: string; retryAfterMs?: number }

const CACHE_MS = 7 * 24 * 60 * 60 * 1000
const cacheKey = (scryfallId: string) => `scryve.rulings.${scryfallId}.v1`

function cachedRulings(scryfallId: string): CardRuling[] | undefined {
  const stored = load(cacheKey(scryfallId))
  if (typeof stored !== "object" || stored === null || !("fetchedAt" in stored)) return undefined
  const { fetchedAt, rulings } = stored as { fetchedAt: unknown; rulings: unknown }
  return typeof fetchedAt === "number" &&
    fetchedAt > Date.now() - CACHE_MS &&
    Array.isArray(rulings)
    ? (rulings as CardRuling[])
    : undefined
}

function formatRulingDate(isoDate: string): string | undefined {
  const date = new Date(`${isoDate}T00:00:00Z`)
  return Number.isFinite(date.getTime())
    ? formatDate(date, { dateStyle: "medium", timeZone: "UTC" })
    : undefined
}

function initialRulingsState({
  game,
  cardId,
  oracleId,
  name,
  onlineScryfallId,
  shouldOpen,
}: {
  game: string
  cardId?: string
  oracleId?: string
  name?: string
  onlineScryfallId?: string
  shouldOpen: boolean
}): Rulings {
  if (!shouldOpen) return { kind: "closed" }
  const offline = lookupOfflineCardRulings({ game, cardId, oracleId, name })
  if (offline !== undefined) return { kind: "loaded", rulings: offline }
  const cached = onlineScryfallId ? cachedRulings(onlineScryfallId) : undefined
  if (cached) return { kind: "loaded", rulings: cached }
  return onlineScryfallId ? { kind: "loading" } : { kind: "loaded", rulings: [] }
}

export function CardRulings({
  game,
  cardId,
  oracleId,
  name,
  onlineScryfallId,
  defaultOpen = false,
  focusRulingKey,
  onLayout,
  onFocusRulingLayout,
}: {
  game: string
  cardId?: string
  oracleId?: string
  name?: string
  onlineScryfallId?: string
  defaultOpen?: boolean
  focusRulingKey?: string
  onLayout?: (y: number) => void
  onFocusRulingLayout?: (y: number) => void
}) {
  const { theme, themed } = useAppTheme()
  const client = useConvex()
  const shouldOpen = defaultOpen || Boolean(focusRulingKey)
  const [state, setState] = useState<Rulings>(() =>
    initialRulingsState({ game, cardId, oracleId, name, onlineScryfallId, shouldOpen }),
  )
  const open = state.kind !== "closed"
  const autoFetched = useRef(false)

  const settle = (next: Rulings) =>
    setState((current) => (current.kind === "closed" ? current : next))

  function fetchOnline(scryfallId: string) {
    client
      .action(api.cards.rulings, { scryfallId, deviceId: localGameRepository.getDeviceId() })
      .then((rulings) => {
        save(cacheKey(scryfallId), { fetchedAt: Date.now(), rulings })
        settle({ kind: "loaded", rulings })
      })
      .catch((error: unknown) =>
        settle({
          kind: "failed",
          message: convexErrorMessage(error, translate("decks:cardFocus.rulingsFailed")),
          retryAfterMs: convexRetryAfterMs(error),
        }),
      )
  }

  function fetchRulings() {
    const offline = lookupOfflineCardRulings({ game, cardId, oracleId, name })
    if (offline !== undefined) return setState({ kind: "loaded", rulings: offline })
    void ensureCardRulings(game).catch(() => {})
    if (!onlineScryfallId) return setState({ kind: "loaded", rulings: [] })
    const cached = cachedRulings(onlineScryfallId)
    if (cached) return setState({ kind: "loaded", rulings: cached })
    setState({ kind: "loading" })
    fetchOnline(onlineScryfallId)
  }

  useEffect(() => {
    if (!shouldOpen || autoFetched.current || state.kind !== "loading" || !onlineScryfallId) return
    autoFetched.current = true
    void ensureCardRulings(game).catch(() => {})
    fetchOnline(onlineScryfallId)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: runs once when mounted auto-expanded without offline/cached rulings.
  }, [shouldOpen, state.kind, onlineScryfallId, game])

  return (
    <View
      testID="card-rulings-section"
      style={themed($rulings)}
      onLayout={onLayout ? (event) => onLayout(event.nativeEvent.layout.y) : undefined}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => (open ? setState({ kind: "closed" }) : fetchRulings())}
        style={$header}
        testID="card-rulings"
      >
        <Text size="sm" weight="medium" style={$flex} tx="decks:cardFocus.rulings" />
        <Icon
          icon="caretRight"
          size={16}
          color={theme.colors.textDim}
          style={open ? $caretOpen : undefined}
        />
      </Pressable>
      {state.kind === "loading" ? (
        <Text size="xs" tone="dim" tx="decks:cardFocus.loadingRulings" />
      ) : state.kind === "failed" ? (
        <RetryableError
          message={state.message}
          retryAfterMs={state.retryAfterMs}
          onRetry={fetchRulings}
          testID="retry-card-rulings"
        />
      ) : state.kind === "loaded" ? (
        state.rulings.length === 0 ? (
          <Text size="xs" tone="dim" tx="decks:cardFocus.noRulings" />
        ) : (
          state.rulings.map((ruling) => {
            const key = rulingIdentity(ruling)
            const targeted = focusRulingKey !== undefined && key === focusRulingKey
            const meta = joinParts([
              ruling.publishedAt ? formatRulingDate(ruling.publishedAt) : undefined,
              ruling.source,
            ])
            return (
              <View
                key={key}
                testID={targeted ? "card-ruling-target" : undefined}
                style={[themed($ruling), targeted && themed($rulingTarget)]}
                onLayout={
                  targeted && onFocusRulingLayout
                    ? (event) => onFocusRulingLayout(event.nativeEvent.layout.y)
                    : undefined
                }
              >
                {meta ? <Text size="xxs" tone="dim" text={meta} /> : null}
                {ruling.question ? <Text size="xs" weight="medium" text={ruling.question} /> : null}
                <Text size="xs" text={ruling.comment} />
              </View>
            )
          })
        )
      ) : null}
    </View>
  )
}

const $flex: TextStyle = { flex: 1 }
const $caretOpen = { transform: [{ rotate: "90deg" }] }
const $header: ViewStyle = { flexDirection: "row", alignItems: "center", minHeight: 44 }
const $rulings: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xs,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $ruling: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxxs })
const $rulingTarget: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  borderStartWidth: 2,
  borderStartColor: colors.tint,
  paddingStart: spacing.xs,
})
