import { router, Stack, useLocalSearchParams } from "expo-router"

import { CloudScreen } from "@/features/auth/CloudScreen"
import { AddDeckProvider } from "@/screens/AddDeckScreen"
import { captureAnalytics } from "@/utils/analytics"
import { goBack } from "@/utils/navigation"

const leaveAdd = () => goBack("/connected/decks")

export default function AddDeckLayout() {
  const { placeholderName, placeholderGame, placeholderFormat } = useLocalSearchParams<{
    placeholderName?: string
    placeholderGame?: string
    placeholderFormat?: string
  }>()
  const initial =
    typeof placeholderName === "string" && placeholderName.trim()
      ? {
          name: placeholderName,
          ...(typeof placeholderGame === "string" && placeholderGame
            ? { game: placeholderGame }
            : {}),
          ...(typeof placeholderFormat === "string" && placeholderFormat
            ? { format: placeholderFormat }
            : {}),
        }
      : undefined
  return (
    <CloudScreen onBack={leaveAdd}>
      {(access) => (
        <AddDeckProvider
          access={access}
          initial={initial}
          onBack={leaveAdd}
          onCreated={(deckId) => {
            captureAnalytics("deck_used", { feature: "saved" })
            router.replace({
              pathname: "/connected/decks/[deckId]",
              params: { deckId, mode: "build" },
            })
          }}
          onPreview={() => router.push("/connected/decks/add/preview")}
          onClosePreview={() => router.back()}
        >
          <Stack screenOptions={{ headerShown: false }} />
        </AddDeckProvider>
      )}
    </CloudScreen>
  )
}
