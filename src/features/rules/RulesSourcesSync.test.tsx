import { render } from "@testing-library/react-native"

import { applyLiveRulesPointers } from "./rulesSource"
import { RulesSourcesSync } from "./RulesSourcesSync"

let mockConfigured = false
const mockUseQuery = jest.fn()

jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ configured: mockConfigured }),
}))
jest.mock("convex/react", () => ({
  useQuery_experimental: (...args: unknown[]) => mockUseQuery(...args),
}))
jest.mock("./rulesSource", () => ({
  applyLiveRulesPointers: jest.fn(),
}))

describe("RulesSourcesSync", () => {
  beforeEach(() => {
    mockConfigured = false
    mockUseQuery.mockReset()
    jest.mocked(applyLiveRulesPointers).mockReset()
  })

  it("renders nothing without calling Convex hooks when cloud config is absent", () => {
    render(<RulesSourcesSync />)
    expect(mockUseQuery).not.toHaveBeenCalled()
    expect(applyLiveRulesPointers).not.toHaveBeenCalled()
  })

  it("forwards validated Convex rules pointers when cloud config is present", () => {
    mockConfigured = true
    mockUseQuery.mockReturnValue({
      status: "success",
      data: [
        {
          game: "mtg",
          url: "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt",
          version: "20261218",
        },
        {
          game: "mtg",
          url: "https://evil.example/MagicCompRules%2020261218.txt",
          version: "20261218",
        },
      ],
    })
    render(<RulesSourcesSync />)
    expect(applyLiveRulesPointers).toHaveBeenCalledWith([
      {
        source: expect.objectContaining({ cacheKey: "scryve.rules" }),
        pointer: {
          url: "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt",
          version: "20261218",
        },
      },
    ])
  })
})
