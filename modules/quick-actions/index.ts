import { NativeModule, requireOptionalNativeModule } from "expo"

export interface QuickActionItem {
  id: string
  title: string
  icon?: string
}

declare class ScryveQuickActions extends NativeModule<{
  onQuickAction: (event: { id: string }) => void
}> {
  setItems(items: QuickActionItem[]): Promise<void>
  consumeInitialAction(): string | null
}

/** why: null on web, Jest, and binaries built before this native module existed. */
const native = requireOptionalNativeModule<ScryveQuickActions>("ScryveQuickActions")

export const quickActionsAvailable = native !== null

export function setQuickActions(items: QuickActionItem[]): Promise<void> {
  return native?.setItems(items) ?? Promise.resolve()
}

export function consumeInitialQuickAction(): string | null {
  return native?.consumeInitialAction() ?? null
}

export function addQuickActionListener(listener: (id: string) => void): () => void {
  const subscription = native?.addListener("onQuickAction", ({ id }) => listener(id))
  return () => subscription?.remove()
}
