// why: an abuse guard against unbounded storage, not a product cap. Counts records that are not deleted.
export const MAX_SYNC_RECORDS = 100_000
export const MAX_VENDOR_SYNC_RECORDS = 500_000

const MAX_SYNC_ID_LENGTH = 128
// why: a real entry's text is a few hundred characters; this bounds bytes, which the row rate limit cannot.
const MAX_RECORD_TEXT = 4096

// why: devices check this before queueing, so one record sync.push refuses never stalls the rest of the queue.
export function syncRecordFits(record: { id: string }): boolean {
  const values = Object.values(record)
  const text = values.reduce<number>(
    (sum, value) => sum + (typeof value === "string" ? value.length : 0),
    0,
  )
  // why: a NaN or Infinity time would win or lose every later write.
  return (
    record.id.length >= 1 &&
    record.id.length <= MAX_SYNC_ID_LENGTH &&
    text <= MAX_RECORD_TEXT &&
    values.every((value) => typeof value !== "number" || Number.isFinite(value))
  )
}
