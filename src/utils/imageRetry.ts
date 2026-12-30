export const imageRetryDelay = (failures: number) => Math.min(2_000 * 2 ** (failures - 1), 60_000)
