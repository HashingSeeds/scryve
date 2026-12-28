import { TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"

import { CardImage } from "@/components/CardImage"
import { Icon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import { useCatalogSync } from "./catalogSync"
import { updateCollectionEntry } from "./collectionStore"
import { UnpricedDetail } from "./MissingPrice"
import { supportsCardPricing } from "./systemCapabilities"
import { CONDITION_MULTIPLIERS, type CardCondition } from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"

export function resolveCollectionEntryThumbnail(
  entry: Pick<
    StoredCollectionEntry,
    "game" | "printingId" | "language" | "imageUrl" | "smallImageUrl"
  >,
): string | undefined {
  const stored = entry.smallImageUrl ?? entry.imageUrl
  if (stored) return stored
  const catalogGame = localizedCatalogGame(entry.game, entry.language)
  const printing =
    catalogDb.getPrinting(catalogGame, entry.printingId) ??
    (catalogGame !== entry.game ? catalogDb.getPrinting(entry.game, entry.printingId) : undefined)
  return printing?.smallImageUrl ?? printing?.imageUrl
}

export function entryDetail(
  entry: Pick<
    StoredCollectionEntry,
    "printingUnconfirmed" | "setCode" | "collectorNumber" | "finish" | "condition" | "language"
  >,
  retailCents: number,
  place?: string,
) {
  const { finish, condition } = entry
  return joinParts([
    entry.printingUnconfirmed ? translate("decks:collection.confirmPrinting") : "",
    entry.setCode.toUpperCase(),
    entry.collectorNumber ? `#${entry.collectorNumber}` : "",
    finish === "foil" || finish === "etched" ? translate(`decks:cardScan.finish.${finish}`) : "",
    condition !== "NM" && condition in CONDITION_MULTIPLIERS
      ? translate(`decks:cardScan.condition.${condition as CardCondition}`)
      : "",
    entry.language !== "en" ? entry.language.toUpperCase() : "",
    retailCents > 0 ? formatCurrency(retailCents, "USD") : "",
    place ?? "",
  ])
}

function PendingCatalogThumbnail({
  entry,
  catalogGame,
}: {
  entry: Pick<
    StoredCollectionEntry,
    "game" | "printingId" | "language" | "name" | "imageUrl" | "smallImageUrl"
  >
  catalogGame: string
}) {
  useCatalogSync(catalogGame, true)
  useCatalogSync(entry.game, catalogGame !== entry.game)
  return (
    <CardImage
      game={entry.game}
      source={resolveCollectionEntryThumbnail(entry)}
      compact
      style={$thumb}
      accessibilityLabel={entry.name}
    />
  )
}

export function CollectionEntryRow({
  entry,
  retailCents,
  otherCents,
  place,
  selected,
  onPress,
}: {
  entry: StoredCollectionEntry
  retailCents: number
  otherCents: number
  place?: string
  selected?: boolean
  onPress: () => void
}) {
  const { themed, theme } = useAppTheme()
  const selecting = selected !== undefined
  const thumbnail = resolveCollectionEntryThumbnail(entry)
  const catalogGame = localizedCatalogGame(entry.game, entry.language)
  const unpriced =
    (retailCents === 0 || otherCents > 0) &&
    !entry.printingUnconfirmed &&
    supportsCardPricing(entry.game)
  const waitForCatalog =
    !thumbnail && (supportsCardPricing(catalogGame) || supportsCardPricing(entry.game))
  return (
    <View style={themed($row)}>
      <TouchableOpacity
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: selected } : undefined}
        style={themed($lead)}
        onPress={onPress}
      >
        {waitForCatalog ? (
          <PendingCatalogThumbnail entry={entry} catalogGame={catalogGame} />
        ) : (
          <CardImage
            game={entry.game}
            source={thumbnail}
            compact
            style={$thumb}
            accessibilityLabel={entry.name}
          />
        )}
        <View style={$flex1}>
          <Text size="sm" weight="medium" numberOfLines={1} text={entry.name} />
          <Text size="meta" tone="dim" numberOfLines={1}>
            {unpriced ? (
              <UnpricedDetail
                size="meta"
                game={entry.game}
                printingId={entry.printingId}
                finish={entry.finish}
                quantity={entry.quantity}
                countedCents={otherCents * entry.quantity}
                detail={entryDetail(entry, 0, place)}
              />
            ) : (
              entryDetail(entry, retailCents, place)
            )}
          </Text>
        </View>
        {selecting ? (
          <>
            <Text size="sm" text={entry.quantity} style={$quantity} />
            <View style={[themed($box), selected && themed($checkedBox)]}>
              {selected ? (
                <Icon icon="check" size={16} color={accessibleForeground(theme.colors.tint)} />
              ) : null}
            </View>
          </>
        ) : null}
      </TouchableOpacity>
      {selecting ? null : (
        <>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={
              entry.quantity === 1
                ? translate("decks:cardRow.remove", { card: entry.name })
                : translate("decks:cardRow.decrease", { card: entry.name })
            }
            hitSlop={STEP_HIT_SLOP}
            style={$step}
            onPress={() => updateCollectionEntry(entry.id, { quantity: entry.quantity - 1 })}
          >
            <Text text="−" style={themed($stepGlyph)} />
          </TouchableOpacity>
          <Text size="sm" text={entry.quantity} style={$quantity} />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={translate("decks:cardRow.increase", { card: entry.name })}
            hitSlop={STEP_HIT_SLOP}
            style={$step}
            onPress={() => updateCollectionEntry(entry.id, { quantity: entry.quantity + 1 })}
          >
            <Text text="+" style={themed($stepGlyph)} />
          </TouchableOpacity>
        </>
      )}
    </View>
  )
}

// why: a 32 pt step button plus 6 pt on each side keeps the 44 pt touch target.
const STEP_HIT_SLOP = { left: 6, right: 6 }

const $flex1: ViewStyle = { flex: 1 }
const $row: ThemedStyle<ViewStyle> = ({ colors }) => ({
  minHeight: 66,
  flexDirection: "row",
  alignItems: "center",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $lead: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
})
const $thumb: ImageStyle = { width: 32, height: 45 }
const $step: ViewStyle = {
  width: 32,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $stepGlyph: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $box: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 22,
  height: 22,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkedBox: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  backgroundColor: colors.tint,
})
// why: a minimum width keeps the − button still while a count stays under three digits.
const $quantity: TextStyle = { minWidth: 28, textAlign: "center", fontVariant: ["tabular-nums"] }
