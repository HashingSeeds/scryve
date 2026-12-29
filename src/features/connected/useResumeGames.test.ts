import { renderHook } from "@testing-library/react-native"

import { ConnectedGameRepository, GUEST_OWNER_ID } from "./persistence"
import { useNewestResumeGame } from "./useResumeGames"

const mockAuth = { isLoaded: true, isSignedIn: false, userId: undefined as string | undefined }
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => mockAuth }))

it("brings a player without an account back to their running game, but not a signed-in one", async () => {
  const game = {
    publicId: "guest-running-game",
    status: "active" as const,
    isHost: false,
    playerCount: 2,
    ruleset: "commander",
    updatedAt: 10,
  }
  new ConnectedGameRepository(undefined, GUEST_OWNER_ID).syncResumeIndex([game], false)
  expect((await renderHook(useNewestResumeGame)).result.current?.publicId).toBe(game.publicId)

  Object.assign(mockAuth, { isSignedIn: true })
  expect((await renderHook(useNewestResumeGame)).result.current).toBeFalsy()
  Object.assign(mockAuth, { userId: "user-1" })
  expect((await renderHook(useNewestResumeGame)).result.current).toBeNull()
})
