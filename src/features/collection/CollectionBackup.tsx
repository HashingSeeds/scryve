import { useMemo } from "react"
import { useMMKVBoolean } from "react-native-mmkv"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { storage } from "@/utils/storage"

import { COLLECTION_GAMES } from "./collectionGames"
import { CollectionPrompt } from "./CollectionPrompt"
import { collectionEntryCount } from "./collectionView"
import { MAX_SYNC_RECORDS, MAX_VENDOR_SYNC_RECORDS } from "../../../convex/lib/syncLimits"

// why: Android backs up nothing at all once the app's files pass 25 MB. A card takes about 1.1 KB, and this leaves room for decks and saved card details in the same file.
const ANDROID_BACKUP_CARDS = 15_000

export function AndroidBackupPrompt({
  revision,
  onExport,
}: {
  revision: number
  onExport: () => void
}) {
  const [dismissed, setDismissed] = useMMKVBoolean("collection.androidBackupDismissed", storage)
  // why: a phone backup holds every game together, whichever game is picked.
  const entries = useMemo(() => {
    void revision
    return collectionEntryCount(COLLECTION_GAMES)
  }, [revision])
  if (dismissed || entries <= ANDROID_BACKUP_CARDS) return null
  return (
    <CollectionPrompt
      testID="collection-backup-prompt"
      text={translate("decks:collection.androidBackupFull", { limit: ANDROID_BACKUP_CARDS })}
    >
      <TextAction
        testID="collection-backup-export"
        tx="decks:collection.androidBackupExport"
        onPress={onExport}
      />
      <TextAction
        testID="collection-backup-dismiss"
        tx="decks:collection.androidBackupDismiss"
        onPress={() => setDismissed(true)}
      />
    </CollectionPrompt>
  )
}

export function SyncLimitNote() {
  const needsVendor = useMemo(() => collectionEntryCount(COLLECTION_GAMES) > MAX_SYNC_RECORDS, [])
  return (
    <Text
      testID="collection-sync-limit"
      size="xs"
      tone="dim"
      tx={needsVendor ? "decks:collection.vendorSyncs" : "decks:collection.proSyncs"}
      txOptions={{ limit: needsVendor ? MAX_VENDOR_SYNC_RECORDS : MAX_SYNC_RECORDS }}
    />
  )
}
