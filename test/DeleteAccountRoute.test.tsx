import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { localGameVisibleTo } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"

import { themed } from "./support/connectedHarness"
import DeleteAccountRoute from "../src/app/delete-account"

const mockSignOut = jest.fn(async () => undefined)

jest.mock("expo-router", () => ({ router: { back: jest.fn(), dismissTo: jest.fn() } }))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ configured: true, isSignedIn: true, userId: "user-1" }),
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  ...jest.requireActual("@/features/billing/RevenueCatContext"),
  useRevenueCat: () => ({ customerInfo: null }),
}))
jest.mock("@clerk/expo", () => ({
  useClerk: () => ({ signOut: mockSignOut }),
  useUser: () => ({ isLoaded: true, user: { id: "user-1" } }),
}))
jest.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => async () => ({ receiptToken: "a".repeat(64) }),
  useQuery: () => null,
}))

it("keeps the account's local games in History on the device that deletes the account", async () => {
  const game = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Ada", color: "#B85636" },
      { name: "Grace", color: "#41476E" },
    ],
  })
  localGameRepository.archiveGame(
    { ...game, status: "finished", finishedAt: game.createdAt },
    "game_menu",
    "user-1",
  )
  const visible = () =>
    localGameRepository.loadHistory().filter((saved) => localGameVisibleTo(saved))
  expect(visible()).toEqual([])
  mockSignOut.mockImplementationOnce(async () => {
    expect(visible().map(({ id }) => id)).toEqual([game.id])
  })

  const screen = await render(themed(<DeleteAccountRoute />))
  await fireEvent.changeText(screen.getByTestId("delete-confirmation-input"), "DELETE")
  await fireEvent.press(screen.getByTestId("confirm-account-deletion-button"))

  await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
  expect(visible().map(({ id }) => id)).toEqual([game.id])
})
