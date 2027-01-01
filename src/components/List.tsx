import type { Ref } from "react"
import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native"

export type ListRef = LegendListRef

export type ListProps<T> = LegendListProps<T> & {
  estimatedItemSize: number
  ref?: Ref<ListRef>
}

// why: rows are recycled, so state kept inside a row shows on the next item it draws unless it uses `useRecyclingState`.
export function List<T>(props: ListProps<T>) {
  return <LegendList recycleItems keyboardShouldPersistTaps="handled" {...props} />
}
