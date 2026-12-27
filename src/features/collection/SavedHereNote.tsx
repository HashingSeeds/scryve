import { useMemo } from "react"
import { Platform, View } from "react-native"

import { Text } from "@/components/Text"

import { COLLECTION_GAMES } from "./collectionGames"
import { collectionTotals } from "./collectionView"
import { MAX_SYNC_RECORDS, MAX_VENDOR_SYNC_RECORDS } from "../../../convex/lib/syncLimits"

// why: Android backs up nothing at all once the app's files pass 25 MB. A card takes about 1.1 KB, and this leaves room for decks and saved card details in the same file.
const ANDROID_BACKUP_CARDS = 15_000

export function SavedHereNote({ revision }: { revision: number }) {
  // why: a phone backup and an account each hold every game together, whichever game is picked.
  const entries = useMemo(() => {
    void revision
    return collectionTotals(COLLECTION_GAMES).reduce((sum, place) => sum + place.entries, 0)
  }, [revision])
  if (entries === 0) return null
  if (Platform.OS === "web")
    return (
      <Text
        testID="collection-saved-here"
        size="xs"
        tone="dim"
        tx="decks:collection.savedInBrowser"
      />
    )
  const needsVendor = entries > MAX_SYNC_RECORDS
  return (
    <View testID="collection-saved-here">
      <Text
        size="xs"
        tone="dim"
        tx={
          Platform.OS !== "android"
            ? "decks:collection.savedOnDevice"
            : entries > ANDROID_BACKUP_CARDS
              ? "decks:collection.savedOnAndroidFull"
              : "decks:collection.savedOnAndroid"
        }
        txOptions={{ limit: ANDROID_BACKUP_CARDS }}
      />
      <Text
        size="xs"
        tone="dim"
        tx={needsVendor ? "decks:collection.vendorSyncs" : "decks:collection.proSyncs"}
        txOptions={{ limit: needsVendor ? MAX_VENDOR_SYNC_RECORDS : MAX_SYNC_RECORDS }}
      />
    </View>
  )
}
