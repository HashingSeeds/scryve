import { useEffect } from "react"
import { Redirect, router, useLocalSearchParams, type Href } from "expo-router"

import { applyDevNetworkParams } from "@/devtools/devNetwork"

function safeInternalPath(raw: string | undefined): Href {
  if (!raw || raw === "/") return "/"
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/"
  if (/[\\?#%\u0000-\u001F\u007F]/.test(raw)) return "/"
  return /^\/(?:[A-Za-z0-9_-]+\/?)+$/.test(raw) ? (raw as Href) : "/"
}

export default function DevNetRoute() {
  const params = useLocalSearchParams<Record<string, string | string[] | undefined>>()
  const serialized = JSON.stringify(params)

  useEffect(() => {
    if (!__DEV__) return
    const parsed = JSON.parse(serialized) as Record<string, string | string[] | undefined>
    applyDevNetworkParams(parsed)
    const rawTo = Array.isArray(parsed.to) ? parsed.to.at(-1) : parsed.to
    router.replace(safeInternalPath(rawTo))
  }, [serialized])

  if (!__DEV__) return <Redirect href="/" />
  return null
}
