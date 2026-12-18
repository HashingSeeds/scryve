import { useCallback, useEffect, useState } from "react"

const NOTICE_MS = 8_000

/** why: deck screens show short confirmations (copied, added, new list) that clear themselves; each show restarts the clock, and `false` or `undefined` clears it. */
export function useTimedNotice<T>() {
  const [notice, setNotice] = useState<{ value: T }>()
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(undefined), NOTICE_MS)
    return () => clearTimeout(timeout)
  }, [notice])
  const show = useCallback(
    (value: T | false | undefined) =>
      setNotice(value === undefined || value === false ? undefined : { value }),
    [],
  )
  return [notice?.value, show] as const
}
