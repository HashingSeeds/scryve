import { requireOptionalNativeModule } from "expo"

type RuleEncoder = { encode(ids: number[]): Promise<number[]> }

/** why: null on web, Jest, and binaries built before the module existed, where rules search keeps its word-matching order. */
export const ruleEncoder = requireOptionalNativeModule<RuleEncoder>("RuleEncoder")
