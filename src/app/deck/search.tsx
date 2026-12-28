import { Redirect, useLocalSearchParams } from "expo-router"

export default function SharedSearchRoute() {
  const { game, query } = useLocalSearchParams<{ game?: string; query?: string }>()
  return <Redirect href={{ pathname: "/cards", params: { game, query } }} />
}
