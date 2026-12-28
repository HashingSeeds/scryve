import { useState } from "react"
import type { ViewStyle } from "react-native"

import { PressableIcon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { readPublicCloudConfig } from "@/features/auth/config"
import { searchUrl } from "@/features/decks/shareLinks"
import { playSystemId, playSystemShortLabel } from "@/features/game/playSystems"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { shareLink } from "@/utils/shareLink"

export function ShareSearchButton({ game, query }: { game: string; query: string }) {
  const { theme } = useAppTheme()
  const [notice, setNotice] = useState<"linkCopied" | "shareFailed">()
  const config = readPublicCloudConfig()
  const url = config.configured
    ? searchUrl(config.value.inviteOrigin, game, query.trim())
    : undefined
  if (!url) return null

  async function share(link: string) {
    setNotice(undefined)
    try {
      const message = translate("decks:cardSearch.shareMessage", {
        game: playSystemShortLabel(playSystemId(game)),
        url: link,
      })
      if ((await shareLink(link, message)) === "copied") setNotice("linkCopied")
    } catch {
      setNotice("shareFailed")
    }
  }

  return (
    <>
      {notice ? (
        <Text
          size="meta"
          tone="dim"
          accessibilityLiveRegion="polite"
          tx={`decks:cardSearch.${notice}`}
        />
      ) : null}
      <PressableIcon
        testID="share-search"
        icon="share"
        size={20}
        color={theme.colors.tint}
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardSearch.share")}
        containerStyle={$button}
        onPress={() => void share(url)}
      />
    </>
  )
}

/** why: a 44pt touch target that leaves the heading row at its usual 32pt. */
const $button: ViewStyle = {
  width: 44,
  height: 44,
  marginVertical: -6,
  alignItems: "center",
  justifyContent: "center",
}
