// why: doubling the wait up to a minute keeps every blank card from hammering an image host that is down.
export const imageRetryDelay = (failures: number) => Math.min(2_000 * 2 ** (failures - 1), 60_000)
