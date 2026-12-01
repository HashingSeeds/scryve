import { useCallback } from "react"
import { useFocusEffect } from "expo-router"

import { scheduleStoreReview } from "@/utils/scheduleStoreReview"

export function useStoreReview(finished: boolean) {
  useFocusEffect(useCallback(() => (finished ? scheduleStoreReview() : undefined), [finished]))
}
