import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react"

function createPortalHost() {
  let content: ReactNode = null
  const listeners = new Set<() => void>()
  return {
    read: () => content,
    show(next: ReactNode) {
      content = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export type PortalHandle = ReturnType<typeof createPortalHost>

export function usePortalHost(): PortalHandle {
  const [host] = useState(createPortalHost)
  return host
}

export function PortalHost({ host }: { host: PortalHandle }) {
  return useSyncExternalStore(host.subscribe, host.read, host.read)
}

/**
 * why: iOS refuses to present a Modal while another is leaving, so a dialog inside a view that
 * remounts would close for good. Shown through a host above that view, it stays mounted.
 */
export function Portal({ host, children }: { host: PortalHandle; children: ReactNode }) {
  useLayoutEffect(() => host.show(children), [host, children])
  useLayoutEffect(() => () => host.show(null), [host])
  return null
}
