import { requireOptionalNativeModule } from "expo"

type RuleEncoder = {
  /** why: returns alternating statement hash and score, closest first. */
  nearest(tokens: number[], vectorsUri: string, limit: number): Promise<number[]>
}

/** why: null on web, Jest, and binaries built before the module existed, where rules search keeps its word-matching order. */
export const ruleEncoder = requireOptionalNativeModule<RuleEncoder>("RuleEncoder")
