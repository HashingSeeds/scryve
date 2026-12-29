import { useSyncExternalStore } from "react"
import { act, render } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"
import { ThemeProvider } from "@/theme/context"

import { CollectionEntryRow } from "./CollectionEntryRow"

const catalogVersions = new Map<string, number>()
const catalogListeners = new Set<() => void>()
const mockUseCatalogSync = jest.fn((_game: string, _enabled = true) => ({
  version: 0,
  syncing: false,
}))
const mockCardImage = jest.fn((_: { source?: string }) => null)

function bumpCatalogVersion(game: string) {
  catalogVersions.set(game, (catalogVersions.get(game) ?? 0) + 1)
  for (const listener of catalogListeners) listener()
}

jest.mock("./catalogSync", () => ({
  useCatalogSync: (game: string, enabled = true) => mockUseCatalogSync(game, enabled),
}))

jest.mock("@/components/CardImage", () => ({
  CardImage: (props: { source?: string }) => mockCardImage(props),
}))

const baseEntry: StoredCollectionEntry = {
  id: "entry-ja-pika",
  game: "pokemon",
  cardId: "pkm-pika",
  printingId: "sv1s-001",
  name: "Pikachu",
  setCode: "sv1s",
  collectorNumber: "001",
  finish: "nonfoil",
  condition: "NM",
  language: "ja",
  quantity: 1,
  createdAt: 1,
  updatedAt: 1,
}

describe("CollectionEntryRow thumbnail sync fallback", () => {
  beforeEach(() => {
    catalogDb.clearAll()
    catalogVersions.clear()
    catalogListeners.clear()
    mockUseCatalogSync.mockReset()
    mockUseCatalogSync.mockImplementation((game: string) => {
      const version = useSyncExternalStore(
        (listener) => {
          catalogListeners.add(listener)
          return () => catalogListeners.delete(listener)
        },
        () => catalogVersions.get(game) ?? 0,
        () => catalogVersions.get(game) ?? 0,
      )
      return { version, syncing: false }
    })
    mockCardImage.mockClear()
  })

  it("syncs missing localized and base catalogs and resolves the thumbnail without a parent rerender", () => {
    render(
      <ThemeProvider>
        <CollectionEntryRow entry={baseEntry} retailCents={100} otherCents={0} onPress={() => {}} />
      </ThemeProvider>,
    )

    expect(mockUseCatalogSync).toHaveBeenCalledWith("pokemon-ja", true)
    expect(mockUseCatalogSync).toHaveBeenCalledWith("pokemon", true)
    expect(mockCardImage).toHaveBeenLastCalledWith(expect.objectContaining({ source: undefined }))

    act(() => {
      catalogDb.replacePrintings(
        "pokemon-ja",
        [
          {
            game: "pokemon-ja",
            printingId: "sv1s-001",
            cardId: "pkm-pika",
            name: "Pikachu",
            nameNormalized: "pikachu",
            setCode: "sv1s",
            collectorNumber: "001",
            finishes: ["nonfoil"],
            imageUrl: "https://images.scryve.sow.care/pokemon-ja/sv1s-001.jpg",
            smallImageUrl: "https://images.scryve.sow.care/pokemon-ja/sv1s-001-sm.jpg",
          },
        ],
        "v1",
      )
      bumpCatalogVersion("pokemon-ja")
    })

    expect(mockCardImage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "https://images.scryve.sow.care/pokemon-ja/sv1s-001-sm.jpg",
      }),
    )
  })

  it("skips catalog sync hooks when the entry already has a stored or cached thumbnail", () => {
    render(
      <ThemeProvider>
        <CollectionEntryRow
          entry={{ ...baseEntry, smallImageUrl: "https://example.test/stored.jpg" }}
          retailCents={100}
          otherCents={0}
          onPress={() => {}}
        />
      </ThemeProvider>,
    )

    expect(mockUseCatalogSync).not.toHaveBeenCalled()
    expect(mockCardImage).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "https://example.test/stored.jpg" }),
    )
  })
})
