import { readPublicCloudConfig } from "@/features/auth/config"
import { shareUrl } from "@/features/decks/shareLinks"

export function tradeUrl(token: string) {
  const config = readPublicCloudConfig()
  return config.configured ? shareUrl(config.value.inviteOrigin, token) : undefined
}
