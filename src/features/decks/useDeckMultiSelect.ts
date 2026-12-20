import { useCallback, useEffect, useMemo, useState } from "react"

import { printingKey, type DeckCard } from "./deckCards"

export function useDeckMultiSelect(cards: readonly DeckCard[], canSelect: boolean) {
  const [rawSelected, setRawSelected] = useState<ReadonlySet<string> | undefined>(undefined)

  useEffect(() => {
    if (!canSelect && rawSelected !== undefined) {
      setRawSelected(undefined)
    }
  }, [canSelect, rawSelected])

  const cardKeys = useMemo(() => new Set(cards.map(printingKey)), [cards])

  const selectedKeys = useMemo(() => {
    if (!canSelect || rawSelected === undefined) return undefined
    let allPresent = true
    for (const key of rawSelected) {
      if (!cardKeys.has(key)) {
        allPresent = false
        break
      }
    }
    if (allPresent) return rawSelected
    const filtered = new Set<string>()
    for (const key of rawSelected) {
      if (cardKeys.has(key)) filtered.add(key)
    }
    return filtered
  }, [canSelect, cardKeys, rawSelected])

  const selectedCards = useMemo(() => {
    if (!selectedKeys || selectedKeys.size === 0) return []
    return cards.filter((card) => selectedKeys.has(printingKey(card)))
  }, [cards, selectedKeys])

  const enter = useCallback(
    (initial?: DeckCard) => {
      if (!canSelect) return
      setRawSelected(initial ? new Set([printingKey(initial)]) : new Set())
    },
    [canSelect],
  )

  const exit = useCallback(() => {
    setRawSelected(undefined)
  }, [])

  const toggleCard = useCallback(
    (card: DeckCard) => {
      if (!canSelect) return
      const key = printingKey(card)
      setRawSelected((current) => {
        const next = new Set(current ?? [])
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    [canSelect],
  )

  const toggleSection = useCallback(
    (sectionCards: readonly DeckCard[]) => {
      if (!canSelect || sectionCards.length === 0) return
      const keys = sectionCards.map(printingKey)
      setRawSelected((current) => {
        const next = new Set(current ?? [])
        const allSelected = keys.every((key) => next.has(key))
        for (const key of keys) {
          if (allSelected) next.delete(key)
          else next.add(key)
        }
        return next
      })
    },
    [canSelect],
  )

  return {
    selecting: selectedKeys !== undefined,
    selectedKeys,
    selectedCards,
    enter,
    exit,
    toggleCard,
    toggleSection,
  }
}
