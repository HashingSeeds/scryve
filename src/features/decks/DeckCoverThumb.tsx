import { View } from "react-native"
import type { ImageStyle, StyleProp, ViewStyle } from "react-native"

import { CardImage } from "@/components/CardImage"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { cardSection, type DeckCard } from "./deckCards"
import { identitySection } from "../../../convex/lib/systems"

export type DeckCover = {
  source?: string
  cardId?: string
}

const COVER_SIZES = {
  sm: { width: 32, height: 45 },
  md: { width: 40, height: 56 },
} as const satisfies Record<"sm" | "md", ImageStyle & ViewStyle>

function cardImageUrl(card: Pick<DeckCard, "smallImageUrl" | "imageUrl">) {
  return card.smallImageUrl ?? card.imageUrl
}

function cardFallbackId(
  card: Pick<DeckCard, "scryfallId" | "cardId" | "printingId" | "providerCardId">,
) {
  return card.scryfallId ?? card.cardId ?? card.printingId ?? card.providerCardId
}

export function deckCoverFromCards(
  game: string,
  format: string,
  cards: readonly DeckCard[],
): DeckCover | undefined {
  if (cards.length === 0) return undefined
  const identityId = identitySection(game, format)?.id
  const illustrated = cards.filter((card) => cardImageUrl(card) !== undefined)
  const chosenImage =
    (identityId ? illustrated.find((card) => cardSection(card) === identityId) : undefined) ??
    illustrated[0]
  if (chosenImage) {
    return {
      source: cardImageUrl(chosenImage),
      cardId: cardFallbackId(chosenImage),
    }
  }
  const identifiable = cards.filter((card) => cardFallbackId(card) !== undefined)
  const chosenId =
    (identityId ? identifiable.find((card) => cardSection(card) === identityId) : undefined) ??
    identifiable[0]
  return chosenId ? { cardId: cardFallbackId(chosenId) } : undefined
}

export function DeckCoverThumb({
  game,
  source,
  cardId,
  label,
  size = "sm",
  testID,
  style,
}: {
  game: string
  source?: string
  cardId?: string
  label: string
  size?: "sm" | "md"
  testID?: string
  style?: StyleProp<ViewStyle>
}) {
  const { themed } = useAppTheme()
  const dims = COVER_SIZES[size]
  if (source || cardId) {
    return (
      <View style={[dims, style]}>
        <CardImage
          game={game}
          cardId={cardId}
          source={source}
          accessibilityLabel={label}
          compact
          testID={testID}
          style={dims}
        />
      </View>
    )
  }
  return <View testID={testID} style={[dims, themed($emptyCover), style]} />
}

const $emptyCover: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderRadius: radius.sm,
  borderWidth: 1,
  borderStyle: "dashed",
  borderColor: colors.separator,
  backgroundColor: colors.field,
})
