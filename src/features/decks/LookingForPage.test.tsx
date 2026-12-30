import { render } from "@testing-library/react-native"

import { storeCatalogSetYears } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"

import { LookingForPage } from "./LookingForPage"

jest.mock("./useMagicCards", () => ({ useMagicCards: () => undefined }))

it("lists the newest sets first, a year's biggest set before its small ones, and next year's last", () => {
  const printing = (setCode: string, setName: string, collectorNumber: string) => ({
    game: "mtg",
    printingId: `${setCode}-${collectorNumber}`,
    cardId: "sol",
    name: "Sol Ring",
    nameNormalized: "sol ring",
    setCode,
    setName,
    collectorNumber,
    finishes: ["nonfoil"],
  })
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("lea", "Alpha", "1"),
      printing("lea", "Alpha", "2"),
      printing("lea", "Alpha", "3"),
      printing("afoo", "Art Series", "1"),
      printing("foo", "Reality Fracture", "1"),
      printing("foo", "Reality Fracture", "2"),
      printing("nxt", "Next Year", "1"),
      printing("nxt", "Next Year", "2"),
      printing("old", "Undated", "1"),
    ],
    "v1",
  )
  storeCatalogSetYears("mtg", {
    lea: 1993,
    afoo: 2026,
    foo: 2026,
    nxt: new Date().getFullYear() + 1,
  })
  const { getAllByTestId } = render(
    <ThemeProvider>
      <LookingForPage
        game="mtg"
        initialPicked={{}}
        closeRef={{ current: undefined }}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  const pills = getAllByTestId(/^card-filter-set-/).map(({ props }) => props.testID)
  expect([...new Set(pills)]).toEqual([
    "card-filter-set-Reality Fracture (FOO)",
    "card-filter-set-Art Series (AFOO)",
    "card-filter-set-Alpha (LEA)",
    "card-filter-set-Undated (OLD)",
    "card-filter-set-Next Year (NXT)",
  ])
})
