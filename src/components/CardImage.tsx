import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { LayoutChangeEvent, StyleProp, TextStyle, ViewStyle } from "react-native"
import { Dimensions, StyleSheet, View } from "react-native"
import { Image, type ImageStyle } from "expo-image"
import { useConvex } from "convex/react"

import { ImagePulse } from "@/components/ImagePulse"
import { Text } from "@/components/Text"
import {
  isSharedOnline,
  subscribeSharedOnline,
  useSharedOnline,
} from "@/features/connected/sharedOnline"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { convexErrorCode, convexErrorRetryAfterMs } from "@/utils/convexError"
import { imageRetryDelay } from "@/utils/imageRetry"
import { configureImageMemoryCache } from "@/utils/memoryPressure"

import { api } from "../../convex/_generated/api"
import { copiedScryfallImage, currentScryfallImageUrl } from "../../convex/lib/scryfallImages"

configureImageMemoryCache()

type Fallback = {
  urls: string[]
  failed: Set<string>
  loading: boolean
  answered?: boolean
  expiresAt: number
}
const fallbacks = new Map<string, Fallback>()
type Lookup = { key: string; run: () => Promise<void> }
const scheduledLookups = new Set<string>()
const pendingLookups: Lookup[] = []
const mountedCards = new Map<string, number>()
let runningLookups = 0
let scryfallPausedUntil = 0
let lookupSpacingMs = 0
let nextLookupAt = 0
let drainTimer: ReturnType<typeof setTimeout> | undefined
let connection = 0

function drainLookups() {
  if (drainTimer || !isSharedOnline()) return
  while (runningLookups < 2 && pendingLookups.length) {
    if (!mountedCards.get(pendingLookups[0].key)) {
      const { key } = pendingLookups.shift()!
      scheduledLookups.delete(key)
      fallbacks.delete(key)
      continue
    }
    const wait = nextLookupAt - Date.now()
    if (wait > 0) {
      drainTimer = setTimeout(() => {
        drainTimer = undefined
        drainLookups()
      }, wait)
      return
    }
    nextLookupAt = Date.now() + lookupSpacingMs
    const lookup = pendingLookups.shift()!
    runningLookups += 1
    void lookup.run().finally(() => {
      runningLookups -= 1
      drainLookups()
    })
  }
  if (!runningLookups && !pendingLookups.length) lookupSpacingMs = nextLookupAt = 0
}

/** why: image lookups share the per-caller budget with card search, so a big deck paces at half the server's refill rate and leaves the rest for search. */
function deferLookup(lookup: Lookup, retryAfterMs: number) {
  lookupSpacingMs = Math.max(lookupSpacingMs, 2 * retryAfterMs)
  nextLookupAt = Math.max(nextLookupAt, Date.now() + retryAfterMs)
  pendingLookups.unshift(lookup)
}

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function publish(key: string, value: Fallback) {
  fallbacks.set(key, value)
  // why: a mounted card recreates an evicted live entry, which would evict another card's, looping forever.
  if (fallbacks.size > 200) {
    const now = Date.now()
    fallbacks.forEach((entry, cached) => {
      if (entry.expiresAt <= now) fallbacks.delete(cached)
    })
  }
  listeners.forEach((listener) => listener())
}

function publishPaused(key: string, failed: Set<string>) {
  publish(key, { urls: [], failed, loading: false, expiresAt: scryfallPausedUntil })
  const delay = scryfallPausedUntil - Date.now()
  if (delay > 0)
    setTimeout(() => {
      const current = fallbacks.get(key)
      if (current && current.expiresAt <= Date.now())
        publish(key, { urls: [], failed, loading: false, expiresAt: Date.now() })
    }, delay)
}

// why: failures from before the connection returned say nothing about the card, and an old lookup could swap in another printing.
subscribeSharedOnline(() => {
  connection += 1
  if (!isSharedOnline()) return
  pendingLookups.length = 0
  scheduledLookups.clear()
  fallbacks.forEach((entry, key) => {
    if (!entry.answered) fallbacks.delete(key)
  })
  listeners.forEach((listener) => listener())
})

const PULSE_DELAY_MS = 300

/** why: card JPGs bake white into their rounded corners, and on iOS a clip near the scan's own radius still leaks a white sliver; 10% of width was the smallest that hid it. */
const CORNER_RADIUS_RATIO = 0.1
const DEFAULT_CORNER_RADIUS = 12
const LAYOUT_WIDTH_TOLERANCE = 4

export function resolveCardImageWidth(
  flatStyle: ImageStyle | undefined,
  estimatedWidth?: number,
  windowWidth?: number,
): { exactWidth?: number; initialWidth?: number } {
  if (typeof flatStyle?.width === "number" && flatStyle.width > 0) {
    return { exactWidth: flatStyle.width }
  }
  if (
    typeof flatStyle?.height === "number" &&
    flatStyle.height > 0 &&
    typeof flatStyle?.aspectRatio === "number" &&
    flatStyle.aspectRatio > 0
  ) {
    return { exactWidth: flatStyle.height * flatStyle.aspectRatio }
  }
  if (estimatedWidth !== undefined && estimatedWidth > 0) {
    return { initialWidth: estimatedWidth }
  }
  if (typeof flatStyle?.width === "string" && flatStyle.width.endsWith("%")) {
    const percent = Number.parseFloat(flatStyle.width) / 100
    if (Number.isFinite(percent) && percent > 0 && percent <= 1) {
      const viewport = windowWidth ?? Dimensions.get("window").width
      let estimate = viewport * percent
      if (typeof flatStyle.maxWidth === "number" && flatStyle.maxWidth > 0) {
        estimate = Math.min(estimate, flatStyle.maxWidth)
      }
      if (estimate > 0) return { initialWidth: estimate }
    }
  }
  if (typeof flatStyle?.maxWidth === "number" && flatStyle.maxWidth > 0) {
    return { initialWidth: flatStyle.maxWidth }
  }
  return {}
}

export type CardImageIdentity = { game?: string; cardId?: string }
type Props = CardImageIdentity & {
  source?: string
  placeholder?: string
  style: StyleProp<ImageStyle>
  estimatedWidth?: number
  accessibilityLabel: string
  testID?: string
  compact?: boolean
  crossfadeKey?: string
  transition?: number
  quarterTurned?: boolean
}

export function CardImage({
  game,
  cardId,
  source: savedSource,
  placeholder: savedPlaceholder,
  style,
  estimatedWidth,
  accessibilityLabel,
  testID,
  compact,
  crossfadeKey,
  transition = 150,
  quarterTurned,
}: Props) {
  const source = savedSource && currentScryfallImageUrl(savedSource)
  const placeholder = savedPlaceholder && currentScryfallImageUrl(savedPlaceholder)
  const { theme } = useAppTheme()
  const online = useSharedOnline()
  const client = useConvex()
  const key =
    game && cardId ? `${game}:${cardId}:${source ?? ""}` : `image:${source ?? accessibilityLabel}`
  const snapshot = useCallback(() => fallbacks.get(key), [key])
  const fallback = useSyncExternalStore(subscribe, snapshot, snapshot)
  const active = fallback && fallback.expiresAt > Date.now() ? fallback : undefined
  const [lastRetry, setLastRetry] = useState({ key, failures: 0, trying: false })
  const retry = lastRetry.key === key ? lastRetry : { key, failures: 0, trying: false }
  const retryUrls = active && !active.loading && !active.urls.length ? [...active.failed] : []
  const exhausted = retryUrls.length > 0
  const retryUrl = retry.trying ? retryUrls[retry.failures % retryUrls.length] : undefined
  const imageUrl = active ? (active.urls[0] ?? retryUrl) : source
  const [measuredWidth, setMeasuredWidth] = useState<number>()
  const flatStyle = StyleSheet.flatten(style)
  const { exactWidth, initialWidth } = resolveCardImageWidth(flatStyle, estimatedWidth)
  const width = exactWidth ?? measuredWidth ?? initialWidth
  const corners = {
    borderRadius:
      width !== undefined && width > 0
        ? width * CORNER_RADIUS_RATIO
        : typeof flatStyle?.borderRadius === "number"
          ? flatStyle.borderRadius
          : DEFAULT_CORNER_RADIUS,
    overflow: "hidden",
  } as const
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.round(event.nativeEvent.layout.width)
      if (next <= 0) return
      setMeasuredWidth((current) => {
        const baseline = current ?? initialWidth
        if (baseline !== undefined && Math.abs(next - baseline) < LAYOUT_WIDTH_TOLERANCE) {
          return current
        }
        return next
      })
    },
    [initialWidth],
  )
  const onLayout = exactWidth !== undefined ? undefined : handleLayout
  const recover = useCallback(
    (failedUrl?: string) => {
      const current = fallbacks.get(key)
      const valid = current && current.expiresAt > Date.now() ? current : undefined
      if (valid) {
        if (valid.loading || (failedUrl && valid.urls[0] !== failedUrl)) return
        const failed = new Set(valid.failed)
        if (failedUrl) failed.add(failedUrl)
        publish(key, { ...valid, failed, urls: valid.urls.filter((url) => !failed.has(url)) })
        return
      }
      if (scheduledLookups.has(key)) return
      const failed = new Set(failedUrl ? [failedUrl] : [])
      if (Date.now() < scryfallPausedUntil) {
        publishPaused(key, failed)
        return
      }
      publish(key, {
        urls: [],
        failed,
        loading: Boolean(game && cardId && client),
        answered: !failedUrl && !(game && cardId && client),
        expiresAt: Date.now() + 5 * 60_000,
      })
      if (!game || !cardId || !client) return
      scheduledLookups.add(key)
      const lookup: Lookup = {
        key,
        run: async () => {
          const startedOn = connection
          let deferred = false
          const timeout = setTimeout(() => {
            if (startedOn !== connection) return
            publish(key, { urls: [], failed, loading: false, expiresAt: Date.now() + 30_000 })
          }, 15_000)
          try {
            if (Date.now() < scryfallPausedUntil) {
              publishPaused(key, failed)
              return
            }
            const urls = await client.action(api.cards.imageFallbacks, {
              game,
              cardId,
              deviceId: new LocalGameRepository().getDeviceId(),
            })
            if (startedOn !== connection) return
            publish(key, {
              urls: urls.filter((url) => !failed.has(url)),
              failed,
              loading: false,
              answered: true,
              expiresAt: Date.now() + 5 * 60_000,
            })
          } catch (cause) {
            if (startedOn !== connection) return
            const code = convexErrorCode(cause)
            if (code === "rate_limited") {
              deferred = true
              deferLookup(lookup, convexErrorRetryAfterMs(cause, 1_000))
            } else if (code === "scryfall_rate_limited") {
              scryfallPausedUntil = Date.now() + convexErrorRetryAfterMs(cause, 30_000)
              publishPaused(key, failed)
            } else {
              publish(key, { urls: [], failed, loading: false, expiresAt: Date.now() + 30_000 })
            }
          } finally {
            clearTimeout(timeout)
            if (!deferred && startedOn === connection) scheduledLookups.delete(key)
          }
        },
      }
      pendingLookups.push(lookup)
      drainLookups()
    },
    [key, game, cardId, client],
  )
  useEffect(() => {
    mountedCards.set(key, (mountedCards.get(key) ?? 0) + 1)
    return () => {
      const remaining = (mountedCards.get(key) ?? 1) - 1
      if (remaining) mountedCards.set(key, remaining)
      else mountedCards.delete(key)
    }
  }, [key])
  useEffect(() => {
    if (!source && !active && online) recover()
  }, [source, active, online, recover])

  const [stalledUrl, setStalledUrl] = useState<string>()
  const [brokenSmallUrl, setBrokenSmallUrl] = useState<string>()
  const failedOnlineUrl = useRef<string>(undefined)
  const stalled = imageUrl !== undefined && stalledUrl === imageUrl
  const [failedCopy, setFailedCopy] = useState<string>()
  useEffect(() => {
    if (!online) failedOnlineUrl.current = undefined
    if (!stalled || !online) return
    const timer = setTimeout(() => {
      setStalledUrl(undefined)
      setBrokenSmallUrl(undefined)
      setFailedCopy(undefined)
    }, imageRetryDelay(1))
    return () => clearTimeout(timer)
  }, [stalled, online])
  const { failures, trying: retrying } = retry
  useEffect(() => {
    if (!exhausted || !online || retrying) return
    const timer = setTimeout(
      () => {
        setLastRetry({ key, failures, trying: true })
        setFailedCopy(undefined)
      },
      imageRetryDelay(failures + 2),
    )
    return () => clearTimeout(timer)
  }, [exhausted, online, retrying, key, failures])
  const handleError = () => {
    if (active && exhausted) {
      if (active.answered) publish(key, { ...active, expiresAt: Date.now() + 5 * 60_000 })
      setBlank(true)
      setLastRetry({ key, failures: failures + 1, trying: false })
      return
    }
    if (failedOnlineUrl.current === imageUrl) {
      recover(imageUrl)
      return
    }
    if (isSharedOnline()) failedOnlineUrl.current = imageUrl
    setBlank(true)
    setStalledUrl(imageUrl)
  }

  const trying = imageUrl !== undefined && !stalled
  const smallUrl = placeholder === imageUrl ? undefined : placeholder
  const shownUrl = trying ? imageUrl : smallUrl === brokenSmallUrl ? undefined : smallUrl
  const copyUrl = shownUrl && copiedScryfallImage(shownUrl)?.url
  const useCopy = copyUrl !== undefined && copyUrl !== failedCopy
  const drawnUrl = useRef<string>(undefined)
  const [blank, setBlank] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!shownUrl || drawnUrl.current !== shownUrl) setBlank(true)
    }, PULSE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [shownUrl])

  const status =
    trying && !exhausted
      ? "loading"
      : (!imageUrl || exhausted) && active?.answered
        ? "missing"
        : !online
          ? "offline"
          : active && !active.loading && !stalled
            ? "missing"
            : "loading"
  const empty = blank || (!shownUrl && status !== "loading")
  const label = empty
    ? translate(`decks:image.${status}Label`, { card: accessibilityLabel })
    : accessibilityLabel

  return (
    <View
      testID={testID ? `${testID}-frame` : undefined}
      style={[style as StyleProp<ViewStyle>, $frame, corners]}
      onLayout={onLayout}
    >
      {empty ? <ImagePulse moving={online && status === "loading"} /> : null}
      {empty && !compact && status !== "loading" ? (
        <Text
          accessible={false}
          importantForAccessibility="no"
          tx={`decks:image.${status}`}
          style={[{ color: theme.colors.textDim }, $label, quarterTurned && $turnBack]}
        />
      ) : null}
      {shownUrl ? (
        <Image
          // why: expo-image on web reuses a failed image without loading it or reporting its error again.
          key={trying ? "own" : "small"}
          recyclingKey={crossfadeKey ?? source ?? shownUrl}
          testID={testID}
          accessibilityLabel={label}
          source={useCopy ? copyUrl : shownUrl}
          placeholder={
            trying && smallUrl ? (copiedScryfallImage(smallUrl)?.url ?? smallUrl) : undefined
          }
          placeholderContentFit="contain"
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          transition={transition}
          cachePolicy="memory-disk"
          onLoad={() => {
            drawnUrl.current = shownUrl
            if (trying) failedOnlineUrl.current = undefined
            setBlank(false)
            if (active && exhausted && trying) {
              publish(key, { ...active, urls: [shownUrl] })
              setLastRetry({ key, failures: 0, trying: false })
            }
          }}
          onError={() => {
            if (useCopy) setFailedCopy(copyUrl)
            else if (trying) handleError()
            else setBrokenSmallUrl(shownUrl)
          }}
        />
      ) : (
        <View
          accessible
          accessibilityRole="image"
          testID={testID ? `${testID}-placeholder` : undefined}
          accessibilityLabel={label}
          style={StyleSheet.absoluteFill}
        />
      )}
    </View>
  )
}

const $frame: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $label: TextStyle = {
  textAlign: "center",
  fontSize: 14,
  lineHeight: 20,
  paddingHorizontal: 8,
}
const $turnBack: TextStyle = { transform: [{ rotate: "-90deg" }] }
