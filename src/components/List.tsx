import type { Ref } from "react"
import { Platform } from "react-native"
import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native"

// why: LegendList's web build copies unknown props onto its <div>, so native-only props would warn.
const NATIVE_PROPS = Platform.select({
  native: { keyboardShouldPersistTaps: "handled" } as const,
})

export type ListRef = LegendListRef

export type ListProps<T> = LegendListProps<T> & {
  estimatedItemSize: number
  ref?: Ref<ListRef>
}

/**
 * why: the list builds only the rows near the screen, so a scan log of thousands of cards opens at
 * once. It owns the scroll, so content above the rows goes in `ListHeaderComponent`; inside a
 * ScrollView it would build every row. Rows are recycled, so state kept inside a row shows on the
 * next item it draws unless it uses `useRecyclingState`.
 */
export function List<T>(props: ListProps<T>) {
  return <LegendList recycleItems {...NATIVE_PROPS} {...props} />
}
