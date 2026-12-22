import { createElement } from "react"
import { FlatList, type FlatListProps } from "react-native"

/**
 * why: Legend List draws no rows until a device layout pass sizes it, so test/jestSetup.ts swaps in
 * FlatList for every test that finds rows by label.
 * FlatList rejects a one-column columnWrapperStyle and has no use for the size estimates.
 */
export function LegendList({
  anchoredEndSpace: _anchoredEndSpace,
  columnWrapperStyle: _gap,
  drawDistance: _drawDistance,
  estimatedItemSize: _size,
  getFixedItemSize: _getFixedItemSize,
  getItemType: _getItemType,
  initialScrollIndex: _initialScrollIndex,
  initialScrollOffset: _initialScrollOffset,
  recycleItems: _recycle,
  ...props
}: FlatListProps<unknown> & {
  anchoredEndSpace?: unknown
  drawDistance?: number
  estimatedItemSize?: number
  getFixedItemSize?: unknown
  getItemType?: unknown
  initialScrollIndex?: number | { index: number }
  initialScrollOffset?: number
  recycleItems?: boolean
}) {
  return createElement(FlatList, { initialNumToRender: 100, ...props })
}
