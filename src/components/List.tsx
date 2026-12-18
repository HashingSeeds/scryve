import { Platform } from "react-native"
import { LegendList, type LegendListProps } from "@legendapp/list/react-native"

// why: LegendList's web build copies unknown props onto its <div>, so native-only props would warn.
const NATIVE_PROPS = Platform.select({
  native: { keyboardShouldPersistTaps: "handled" } as const,
})

export type ListProps<T> = LegendListProps<T> & {
  estimatedItemSize: number
}

// why: rows are recycled, so state kept inside a row shows on the next item it draws unless it uses `useRecyclingState`.
export function List<T>(props: ListProps<T>) {
  return <LegendList recycleItems {...NATIVE_PROPS} {...props} />
}
