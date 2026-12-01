import type { ReactNode } from "react"

export interface SheetProps {
  visible: boolean
  onClose: () => void
  onDismissed?: () => void
  size?: "fit" | "full"
  expanded?: boolean
  /** why: iOS reports a drag between the sheet's heights here; elsewhere `expanded` changes only by tap. */
  onExpandedChange?: (expanded: boolean) => void
  dismissible?: boolean
  edgeToEdge?: boolean
  testID?: string
  children: ReactNode
}
