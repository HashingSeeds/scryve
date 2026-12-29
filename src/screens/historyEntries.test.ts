import { asGameId, createLocalGame } from "@/features/game/domain"
import type { LocalGameSummary } from "@/features/game/types"
import { i18n } from "@/i18n"
import { translate, translateForStorage } from "@/i18n/translate"

import {
  connectedHistoryEntry,
  historySections,
  namedPlayers,
  whenLabel,
  withDeviceGames,
} from "./historyEntries"

it("shows the account's record over a guest's phone copy, but keeps the phone's copy of its own games", () => {
  const { players } = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Ada", color: "#B85636" },
      { name: "Grace", color: "#41476E" },
    ],
  })
  const game = (id: string, ownerId?: string): LocalGameSummary => ({
    schemaVersion: 1,
    id: asGameId(id),
    status: "finished",
    startingLife: 20,
    players,
    eventCount: 0,
    createdAt: 1,
    finishedAt: 2,
    ...(ownerId ? { account: { ownerId } } : {}),
  })
  const saved = (publicId: string, source: "local" | "connected") =>
    connectedHistoryEntry({
      publicId,
      source,
      eventCount: 3,
      finishedAt: 2,
      players: [{ displayName: "Ada", deckNameAtFinish: "Burn" }],
    })

  const entries = withDeviceGames(
    [
      saved("nearby", "local"),
      saved("cloud", "connected"),
      saved("older-cloud", "connected"),
      saved("mine", "local"),
    ],
    [
      game("nearby", "device_1"),
      game("cloud", "device_1"),
      game("older-cloud"),
      game("mine", "user_1"),
      game("offline", "device_1"),
    ],
  )

  expect(
    entries.map(({ routeId, onAccount, eventCount }) => [routeId, onAccount, eventCount]),
  ).toEqual([
    ["nearby", true, 3],
    ["cloud", true, 3],
    ["older-cloud", true, 3],
    ["mine", undefined, 0],
    ["offline", undefined, 0],
  ])
})

const connectedGame = (finishedAt: Date, names: string[] = []) =>
  connectedHistoryEntry({
    publicId: finishedAt.toISOString(),
    eventCount: 0,
    finishedAt: finishedAt.getTime(),
    players: names.map((displayName) => ({ displayName })),
  })

it("heads the past week by day and older games by month, dating the rows a month holds", () => {
  const now = new Date(2026, 11, 29, 12).getTime()
  const sections = historySections(
    [
      new Date(2026, 11, 29, 8, 45),
      new Date(2026, 11, 28, 8, 45),
      new Date(2026, 11, 23, 0, 5),
      new Date(2026, 11, 22, 23, 55),
      new Date(2026, 11, 2, 8, 45),
      new Date(2026, 10, 14, 19, 10),
      new Date(2025, 10, 14, 19, 10),
    ].map((date) => connectedGame(date)),
    now,
  )

  expect(
    sections.map(({ label, data }) => [
      label,
      ...data.map((entry) => whenLabel(entry, now)?.replace(/\s/g, " ")),
    ]),
  ).toEqual([
    ["Today", "8:45 AM"],
    ["Yesterday", "8:45 AM"],
    ["Wednesday", "12:05 AM"],
    ["December", "Dec 22, 11:55 PM", "Dec 2, 8:45 AM"],
    ["November", "Nov 14, 7:10 PM"],
    ["November 2025", "Nov 14, 7:10 PM"],
  ])
})

it("keeps only the players somebody named", () => {
  const entry = connectedGame(new Date(2026, 11, 29), ["Ada", "Player 2", "Player 3", "Grace"])
  expect(namedPlayers(entry).map(({ name }) => name)).toEqual(["Ada", "Grace"])
})

it("recognizes default names as an Arabic board saves them", async () => {
  await i18n.changeLanguage("ar")
  try {
    const names = [1, 2].map((number) => translate("board:playerNames.default", { number }))
    expect(names[0]).not.toBe(translateForStorage("board:playerNames.default", { number: 1 }))
    expect(namedPlayers(connectedGame(new Date(2026, 11, 29), names))).toEqual([])
  } finally {
    await i18n.changeLanguage("en-US")
  }
})
