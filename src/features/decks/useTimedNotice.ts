import { useEffect, useState } from "react"

const NOTICE_MS = 8_000

/** why: deck screens show short confirmations (copied, added, new list) that clear themselves; `false` and `undefined` both mean no notice. */
export function useTimedNotice<T>(initial?: T) {
  const [notice, setNotice] = useState(initial)
  useEffect(() => {
    if (notice === undefined || notice === false) return
    const timeout = setTimeout(() => setNotice(initial), NOTICE_MS)
    return () => clearTimeout(timeout)
  }, [notice, initial])
  return [notice, setNotice] as const
}
