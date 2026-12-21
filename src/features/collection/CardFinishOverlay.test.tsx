import { render } from "@testing-library/react-native"

import { CardFinishOverlay, finishMarkKind } from "./CardFinishOverlay"

describe("finishMarkKind", () => {
  it("returns undefined for nonfoil without a foil treatment variant", () => {
    expect(finishMarkKind("nonfoil")).toBeUndefined()
    expect(finishMarkKind(undefined)).toBeUndefined()
    expect(finishMarkKind("nonfoil", "Borderless")).toBeUndefined()
  })

  it("maps every core, Magic, Pokémon, and One Piece finish to a distinct icon kind", () => {
    const cases: [Parameters<typeof finishMarkKind>, ReturnType<typeof finishMarkKind>][] = [
      [["foil"], "foil"],
      [["etched"], "etched"],
      [["reverse_holo"], "reverse_holo"],
      [["first_ed"], "first_ed"],
      [["foil", "Surge Foil"], "surge"],
      [["foil", "Galaxy Foil"], "galaxy"],
      [["foil", "Silver Foil"], "silver"],
      [["foil", "Ripple Foil"], "ripple"],
      [["foil", "Rainbow Foil"], "rainbow"],
      [["foil", "Double Rainbow Foil"], "double_rainbow"],
      [["foil", "Halo Foil"], "halo"],
      [["foil", "First-Place Foil"], "first_place"],
      [["foil", "Textured Foil"], "textured"],
      [["foil", "Step-and-Compleat Foil"], "compleat"],
      [["foil", "Fracture Foil"], "fracture"],
      [["foil", "Mana Foil"], "mana"],
      [["foil", "Gilded Foil"], "gilded"],
      [["foil", "Raised Foil"], "raised"],
      [["foil", "Confetti Foil"], "confetti"],
      [["foil", "Neon Ink Foil"], "neon"],
      [["foil", "Oil Slick Foil"], "oilslick"],
      [["foil", "Dragonscale Foil"], "dragonscale"],
      [["foil", "Cosmic Foil"], "cosmic"],
      [["foil", "Singularity Foil"], "singularity"],
      [["foil", "Cosmos Holo"], "cosmos"],
      [["foil", "Poké Ball Pattern"], "pokeball"],
      [["foil", "Master Ball Pattern"], "masterball"],
      [["foil", "Great Ball Pattern"], "greatball"],
      [["foil", "Ultra Ball Pattern"], "ultraball"],
      [["foil", "Dusk Ball"], "duskball"],
      [["foil", "Love Ball"], "loveball"],
      [["foil", "Friend Ball"], "friendball"],
      [["foil", "Quick Ball"], "quickball"],
      [["foil", "Energy Symbol Pattern"], "energy"],
      [["foil", "Cracked Ice Holo"], "cracked_ice"],
      [["foil", "Water Web Holo"], "water_web"],
      [["foil", "Line Holo"], "line_holo"],
      [["foil", "Sheen Holo"], "sheen_holo"],
      [["foil", "Mirage Holo"], "mirage"],
      [["foil", "Sparkle Holo"], "sparkle_holo"],
      [["foil", "Tinsel Holo"], "tinsel"],
      [["foil", "Pixel Holo"], "pixel"],
      [["foil", "Pirate Foil"], "pirate"],
      [["foil", "Jolly Roger Foil"], "jolly_roger"],
      [["foil", "Future Foil"], "special_foil"],
    ]

    for (const [args, expected] of cases) {
      expect(finishMarkKind(...args)).toBe(expected)
    }
  })
})

describe("CardFinishOverlay", () => {
  it("renders nothing for nonfoil cards", () => {
    const { queryByTestId } = render(
      <CardFinishOverlay finish="nonfoil" width={150} height={210} />,
    )
    expect(queryByTestId(/^card-finish-mark-/, { includeHiddenElements: true })).toBeNull()
  })

  it("renders a decorative finish mark for Surge Foil, Reverse Holo, Cracked Ice, Water Web, and Mirage", () => {
    for (const [finish, variant, kind] of [
      ["foil", "Surge Foil", "surge"],
      ["reverse_holo", undefined, "reverse_holo"],
      ["foil", "Cracked Ice Holo", "cracked_ice"],
      ["foil", "Water Web Holo", "water_web"],
      ["foil", "Mirage Holo", "mirage"],
      ["foil", "Step-and-Compleat Foil", "compleat"],
    ] as const) {
      const { getByTestId, unmount } = render(
        <CardFinishOverlay finish={finish} variant={variant} width={150} height={210} />,
      )
      const mark = getByTestId(`card-finish-mark-${kind}`, { includeHiddenElements: true })
      expect(mark.props.accessible).toBe(false)
      expect(mark.props.pointerEvents).toBe("none")
      unmount()
    }
  })
})
