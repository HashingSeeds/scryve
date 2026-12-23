import type { Ref } from "react"
import { Platform } from "react-native"
import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native"

export type ListRef = LegendListRef

export type ListProps<T> = LegendListProps<T> & {
  estimatedItemSize: number
  ref?: Ref<ListRef>
}

// why: rows are recycled, so state kept inside a row shows on the next item it draws unless it uses `useRecyclingState`.
export function List<T>(props: ListProps<T>) {
  if (Platform.OS === "web") {
    // why: LegendList's web build copies unknown props onto its <div>, so native-only props would warn.
    const {
      automaticallyAdjustContentInsets: _automaticallyAdjustContentInsets,
      automaticallyAdjustKeyboardInsets: _automaticallyAdjustKeyboardInsets,
      contentInsetAdjustmentBehavior: _contentInsetAdjustmentBehavior,
      keyboardDismissMode: _keyboardDismissMode,
      keyboardShouldPersistTaps: _keyboardShouldPersistTaps,
      onContentSizeChange: _onContentSizeChange,
      testID: _testID,
      ...webProps
    } = props
    return <LegendList recycleItems {...webProps} />
  }
  return <LegendList recycleItems keyboardShouldPersistTaps="handled" {...props} />
}
