export interface StartsAtFieldProps {
  label: string
  value: Date
  onChange: (date: Date) => void
}

export function nextHour(now = new Date()) {
  const date = new Date(now)
  date.setHours(date.getHours() + 1, 0, 0, 0)
  return date
}
