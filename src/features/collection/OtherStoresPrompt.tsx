import { TextAction } from "@/components/TextAction"
import { formatCurrency } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { CollectionPrompt } from "./CollectionPrompt"
import { OTHER_STORES_CHOICES, type OtherStoresChoice } from "./otherStores"

export function OtherStoresPrompt({
  cards,
  cents,
  onChoose,
}: {
  cards: number
  cents: number
  onChoose: (choice: OtherStoresChoice) => void
}) {
  return (
    <CollectionPrompt
      testID="other-stores-prompt"
      text={translate("decks:collection.otherStoresPrompt", {
        count: cards,
        total: formatCurrency(cents, "USD"),
      })}
    >
      {OTHER_STORES_CHOICES.map((choice) => (
        <TextAction
          key={choice}
          testID={`other-stores-${choice}`}
          tx={`decks:collection.otherStoresChoice.${choice}`}
          onPress={() => onChoose(choice)}
        />
      ))}
    </CollectionPrompt>
  )
}
