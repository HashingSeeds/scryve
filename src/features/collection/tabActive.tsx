import { createContext, useContext, type ReactNode } from "react"

/** why: a context, not a prop, so switching tabs re-renders only what reads it, not the whole collection. */
export const TabActiveContext = createContext(true)

/** why: tabs stay mounted behind other screens, and a native modal in one would show over them. */
export function WhenTabActive({ children }: { children: ReactNode }) {
  return useContext(TabActiveContext) ? children : null
}
