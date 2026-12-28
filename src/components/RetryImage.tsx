import { useState } from "react"
import { Image, type ImageProps } from "expo-image"

import { useSharedOnline } from "@/features/connected/sharedOnline"

/** why: iOS never retries a failed image while it stays mounted, so this unmounts it until the connection returns. Put its stand-in beneath it. */
export function RetryImage({ source, ...props }: Omit<ImageProps, "source"> & { source: string }) {
  const online = useSharedOnline()
  const [failed, setFailed] = useState<string>()
  if (failed === source && !online) return null
  return (
    <Image
      {...props}
      source={source}
      recyclingKey={source}
      onLoad={() => setFailed(undefined)}
      onError={() => setFailed(source)}
    />
  )
}
