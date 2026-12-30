import { useEffect, useRef, useState } from "react"
import { Image, type ImageProps } from "expo-image"

import { isSharedOnline, useSharedOnline } from "@/features/connected/sharedOnline"
import { imageRetryDelay } from "@/utils/imageRetry"

/** why: iOS never retries a failed image while it stays mounted, so this unmounts it until the next try. Put its stand-in beneath it. */
export function RetryImage({ source, ...props }: Omit<ImageProps, "source"> & { source: string }) {
  const online = useSharedOnline()
  const [failed, setFailed] = useState<string>()
  const onlineFailures = useRef(0)
  useEffect(() => {
    onlineFailures.current = 0
  }, [source, online])
  useEffect(() => {
    if (!online || failed !== source) return
    const timer = setTimeout(
      () => setFailed(undefined),
      imageRetryDelay(Math.max(1, onlineFailures.current)),
    )
    return () => clearTimeout(timer)
  }, [online, failed, source])
  if (failed === source) return null
  return (
    <Image
      {...props}
      source={source}
      recyclingKey={source}
      onLoad={() => {
        onlineFailures.current = 0
      }}
      onError={() => {
        if (isSharedOnline()) onlineFailures.current += 1
        setFailed(source)
      }}
    />
  )
}
