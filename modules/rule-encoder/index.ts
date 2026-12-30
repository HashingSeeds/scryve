import { requireOptionalNativeModule } from "expo"

type AlternatingHashAndScore = number[]

type RuleEncoder = {
  /** why: on iPhone this folder stays out of iCloud backups and isn't cleared when storage runs low. */
  folder: string
  nearest(
    tokens: number[],
    modelUri: string,
    vectorsUri: string,
    limit: number,
  ): Promise<AlternatingHashAndScore>
}

/** why: null on web, Jest, and binaries built before the module existed, where rules search keeps its word-matching order. */
export const ruleEncoder = requireOptionalNativeModule<RuleEncoder>("RuleEncoder")
