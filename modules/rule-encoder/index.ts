import { requireOptionalNativeModule } from "expo"

type AlternatingHashAndScore = number[]

type RuleEncoder = {
  nearest(tokens: number[], vectorsUri: string, limit: number): Promise<AlternatingHashAndScore>
}

/** why: null on web, Jest, and binaries built before the module existed, where rules search keeps its word-matching order. */
export const ruleEncoder = requireOptionalNativeModule<RuleEncoder>("RuleEncoder")
