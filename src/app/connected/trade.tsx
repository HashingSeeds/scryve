import { useLocalSearchParams } from "expo-router"

import { CloudScreen } from "@/features/auth/CloudScreen"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import { TradeOfferScreen } from "@/screens/TradeOfferScreen"
import { goBack } from "@/utils/navigation"

const leave = () => goBack("/connected/decks")

export default function TradeOfferRoute() {
  const { game } = useLocalSearchParams<{ game?: string }>()
  const system = COLLECTION_GAMES.find((id) => id === game) ?? "mtg"
  return (
    <CloudScreen onBack={leave}>
      {(access) => <TradeOfferScreen key={system} game={system} access={access} onBack={leave} />}
    </CloudScreen>
  )
}
