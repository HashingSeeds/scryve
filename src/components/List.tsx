import { useMemo, type Ref } from "react"
import { Platform, View } from "react-native"
import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native"

export type ListRef = LegendListRef

export type ListProps<T> = LegendListProps<T> & {
  estimatedItemSize: number
  ref?: Ref<ListRef>
}

// why: rows are recycled, so state kept inside a row shows on the next item it draws unless it uses `useRecyclingState`.
export function List<T>(props: ListProps<T>) {
  const { renderItem } = props
  const renderRow = useMemo<typeof renderItem>(() => {
    if (Platform.OS !== "web" || !renderItem) return renderItem
    // why: on web LegendList draws rows in a plain <div>, where a row that is a <button> shrinks to its text.
    return function renderWebRow(row) {
      return <View>{renderItem(row)}</View>
    }
  }, [renderItem])
  return (
    <LegendList
      recycleItems
      keyboardShouldPersistTaps="handled"
      {...props}
      renderItem={renderRow}
    />
  )
}
