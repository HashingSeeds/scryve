import { cardNameIndex, nameFromCardTop } from "./cardNameMatch"
import {
  cardScanSpec,
  cardTextLinesTopFirst,
  cardTitleVariants,
  collectorHintFromCardBottom,
  collectorHintLines,
  flippedScanBands,
  mirrorScanBands,
  recoverCollectorCandidates,
  sameScanFrame,
  scanFrameKey,
  scanOcrBands,
} from "./cardScan"

describe("cardTextLinesTopFirst", () => {
  it("ranks a Magic card's name first and drops mana, numbers, and repeats", () => {
    expect(
      cardTextLinesTopFirst([
        "Sol Ring {1}",
        "Artifact\n{T}: Add {C}{C}.",
        "0217 C\nCMM • EN",
        "Sol Ring",
      ]),
    ).toEqual(["Sol Ring", "Artifact"])
  })

  it("keeps punctuation that card names use", () => {
    expect(
      cardTextLinesTopFirst([
        "Urza's Saga",
        "Circle of Protection: Red",
        "Blue-Eyes White Dragon!",
      ]),
    ).toEqual(["Urza's Saga", "Circle of Protection: Red", "Blue-Eyes White Dragon!"])
  })

  it("returns nothing when no line reads as words", () => {
    expect(cardTextLinesTopFirst(["", "12/24", "HP"])).toEqual([])
  })
})

describe("collectorHintFromCardBottom", () => {
  it("parses M15 set code, language, and collector ratio", () => {
    expect(collectorHintFromCardBottom(["0123/0280 R", "FDN • EN  Artist Name"])).toEqual({
      setCode: "fdn",
      collectorNumber: "123",
      language: "en",
    })
  })

  it("detects foil star and 4-digit Commander collector numbers", () => {
    expect(collectorHintFromCardBottom(["0412 U", "CMM ★ EN"])).toEqual({
      setCode: "cmm",
      collectorNumber: "412",
      language: "en",
      isFoilStar: true,
    })
  })

  it("reads an unpadded collector number on its own line once the set is known", () => {
    expect(collectorHintFromCardBottom(["505", "CMR • EN TINGTING YEH"])).toEqual({
      setCode: "cmr",
      collectorNumber: "505",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["505 L", "CMR • EN"])).toMatchObject({
      collectorNumber: "505",
    })
    expect(collectorHintFromCardBottom(["2", "until end of turn"])).toEqual({})
    expect(collectorHintFromCardBottom(["189", "C 0051", "NCC • EN"])).toMatchObject({
      collectorNumber: "51",
    })
  })

  it("handles non-English codes and ignores copyright tokens", () => {
    expect(collectorHintFromCardBottom(["TM & © 2026 WOTC", "BLB · JA 0014"])).toEqual({
      setCode: "blb",
      collectorNumber: "14",
      language: "ja",
    })
  })

  it("ignores same-line copyright years and preserves alphabetic collector suffixes", () => {
    expect(collectorHintFromCardBottom(["BLB EN 0014 © 2024"])).toEqual({
      setCode: "blb",
      collectorNumber: "14",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["BLB EN © 2024"])).toEqual({
      setCode: "blb",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["BLB EN 14a"])).toEqual({
      setCode: "blb",
      collectorNumber: "14a",
      language: "en",
    })
  })

  it("parses glued set+language OCR and exposes standalone uppercase set candidates", () => {
    expect(collectorHintFromCardBottom(["TRK ENZoLIAN Bonos"])).toEqual({
      setCode: "trk",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["Stop tn", "with", "TRK"])).toEqual({
      candidateSetCodes: ["trk"],
    })
  })

  it("ignores lowercase English rules text and creature power/toughness", () => {
    expect(
      collectorHintFromCardBottom([
        "will defend",
        "stop it",
        "cards from",
        "2/3",
        "4/4",
        "2026 Wizards of the Coast",
      ]),
    ).toEqual({})
  })

  it("parses fictional language codes and zero-padded promo ratios", () => {
    expect(
      collectorHintFromCardBottom(["001/001 P Commander Party", "PRM ★ PH STEPHAN MARTINIERE"]),
    ).toEqual({
      setCode: "prm",
      collectorNumber: "1",
      language: "ph",
      isFoilStar: true,
    })
    expect(collectorHintFromCardBottom(["0408 R", "LTC ★ QYA"])).toEqual({
      setCode: "ltc",
      collectorNumber: "408",
      language: "qya",
      isFoilStar: true,
    })
  })

  it("marks token collector lines without flagging normal cards", () => {
    expect(collectorHintFromCardBottom(["008/023 T", "40K • EN XAVIER RIBEIRO"])).toMatchObject({
      setCode: "40k",
      collectorNumber: "8",
      language: "en",
      isToken: true,
    })
    expect(collectorHintFromCardBottom(["T 0008", "FDN • EN"])).toMatchObject({
      setCode: "fdn",
      collectorNumber: "8",
      isToken: true,
    })
    expect(collectorHintFromCardBottom(["L 0281", "TRK • EN"]).isToken).toBeUndefined()
  })

  it("preserves digits that belong in card titles while offering mana-stripped variants", () => {
    expect(cardTitleVariants("Earth, Sector 001")).toEqual(["Earth, Sector 001", "Earth, Sector"])
    expect(cardTitleVariants("Vault 13 3")).toEqual(["Vault 13 3", "Vault 13", "Vault"])
    expect(cardTitleVariants("Sol Ring 1")).toEqual(["Sol Ring 1", "Sol Ring"])
    expect(cardTitleVariants("0217 C")).toEqual([])
    expect(cardTitleVariants("FDN EN")).toEqual([])
    expect(cardTitleVariants("ELEMENTAL HERO DARKBRIGHT", "yugioh")).toEqual([
      "ELEMENTAL HERO DARKBRIGHT",
    ])
    expect(cardTitleVariants("TOON DARK MAGICIAN GIRL", "yugioh")).toEqual([
      "TOON DARK MAGICIAN GIRL",
    ])
  })

  it("returns empty object for empty or unreadable lines", () => {
    expect(collectorHintFromCardBottom(["", "Artist Name"])).toEqual({})
  })

  it("parses Pokémon collector ratios with denominator, SV set codes, subset numbers, illustrator, copyright year, and strips stage/HP/Mega noise", () => {
    expect(
      collectorHintFromCardBottom(
        ["OBF EN 125/197", "Illus. 5ban Graphics", "©2023 Pokémon"],
        "pokemon_tcg",
      ),
    ).toEqual({
      setCode: "obf",
      collectorNumber: "125",
      collectorDenominator: "197",
      language: "en",
      copyrightYear: 2023,
      artist: "5ban Graphics",
    })
    expect(
      collectorHintFromCardBottom(["TG01/TG30", "Illus. HYOGONOSUKE"], "pokemon_tcg"),
    ).toMatchObject({
      collectorNumber: "tg01",
      collectorDenominator: "30",
      artist: "HYOGONOSUKE",
    })
    expect(collectorHintFromCardBottom(["SWSH001"], "pokemon_tcg")).toMatchObject({
      collectorNumber: "swsh001",
    })
    expect(
      collectorHintFromCardBottom(
        [
          "Illus. PLANETA Mochizuki",
          "H SVP EN 198 ★",
          "©2025 Pokémon / Nintendo / Creatures / GAME FREAK",
        ],
        "pokemon_tcg",
      ),
    ).toEqual({
      setCode: "svp",
      collectorNumber: "198",
      language: "en",
      copyrightYear: 2025,
      artist: "PLANETA Mochizuki",
    })
    expect(
      collectorHintFromCardBottom(
        ["Illus. Hataya", "F 060/189", "2022 Pokémon / Nintendo / Creatures / GAME FREAK"],
        "pokemon_tcg",
      ),
    ).toEqual({
      collectorNumber: "60",
      collectorDenominator: "189",
      copyrightYear: 2022,
      artist: "Hataya",
    })
    expect(
      collectorHintFromCardBottom(
        ["Froco/189", "B2022 Pokémon / Nintendo / Creatures / GAME FREAX"],
        "pokemon_tcg",
      ),
    ).toEqual({
      collectorDenominator: "189",
      copyrightYear: 2022,
    })
    expect(
      collectorHintFromCardBottom(
        ["Zacian", "Po*•nMex rul6", "liiy> PiANETA", "198 *4"],
        "pokemon_tcg",
      ),
    ).toMatchObject({
      ruleBoxSuffix: "ex",
    })
    expect(
      collectorHintFromCardBottom(["Pokemonexrule'", "SVPY4", "196 •V4"], "pokemon_tcg"),
    ).toMatchObject({
      ruleBoxSuffix: "ex",
      candidateSetCodes: expect.arrayContaining(["svp"]),
    })
    expect(
      collectorHintFromCardBottom(
        ["VSTAR rule", "When your Pokémon VSTAR is Knocked Out", "02022 Poke"],
        "pokemon_tcg",
      ),
    ).toMatchObject({
      ruleBoxSuffix: "vstar",
      copyrightYear: 2022,
    })
    expect(
      collectorHintFromCardBottom(["Illus. 5ban Grophic:", "112/00+ %"], "pokemon_tcg"),
    ).toMatchObject({
      collectorNumber: "112",
      artist: "5ban Grophic",
    })
    expect(collectorHintFromCardBottom(["H SVPEN", "198"], "pokemon_tcg")).toEqual({
      setCode: "svp",
      collectorNumber: "198",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["svp", "198 •4"], "pokemon_tcg")).toEqual({
      setCode: "svp",
      collectorNumber: "198",
    })
    expect(collectorHintFromCardBottom(["RULES", "F O60/189"], "pokemon_tcg")).toMatchObject({
      collectorNumber: "60",
      collectorDenominator: "189",
    })
    expect(
      collectorHintFromCardBottom(["RULES", "F O60/189"], "pokemon_tcg").language,
    ).toBeUndefined()
    expect(cardTitleVariants("STAGE 2 Charizard ex HP 330", "pokemon_tcg")).toContain(
      "Charizard ex",
    )
    expect(cardTitleVariants("BASIC Pikachu 60 HP", "pokemon_tcg")).toContain("Pikachu")
    expect(cardTitleVariants("TRAINER SUPPORTER Iono", "pokemon_tcg")).toContain("Iono")
    expect(cardTitleVariants("MEGA MGardevoirEX HP 210", "pokemon_tcg")).toContain("M Gardevoir EX")
    expect(cardTitleVariants("Mega Gardevoir ex HP 340", "pokemon_tcg")).toContain(
      "Mega Gardevoir ex",
    )
  })

  it("drops garbled Basic Energy icon titles while preserving real R Energy, Basic Energy types, and Special Energy", () => {
    for (const garbled of [
      "Basic 6 Energy",
      "Basic O Energy",
      "Basic b Energy",
      "Basic h Energy",
      "Basic R Energy",
      "Basic R Energy 1",
      "Basic • Energy",
      "Basic *4 Energy",
      "Basic •4 Energy",
      "Basic è EnErgy",
      "6 Energy",
      "O Energy",
      "b Energy",
      "è EnErgy",
    ]) {
      expect(cardTitleVariants(garbled, "pokemon_tcg")).toEqual([])
    }
    expect(cardTitleVariants("R Energy", "pokemon_tcg")).toContain("R Energy")
    expect(cardTitleVariants("Basic Fire Energy", "pokemon_tcg")).toContain("Fire Energy")
    expect(cardTitleVariants("Basic Darkness Energy", "pokemon_tcg")).toContain("Darkness Energy")
    expect(cardTitleVariants("Double Turbo Energy", "pokemon_tcg")).toContain("Double Turbo Energy")
    expect(cardTitleVariants("V Guard Energy", "pokemon_tcg")).toContain("V Guard Energy")
    expect(cardTitleVariants("Jet Energy", "pokemon_tcg")).toContain("Jet Energy")
  })

  it("recovers SVE Basic Energy set/number when SVE + EN glue into SVEN or split across lines", () => {
    expect(collectorHintFromCardBottom(["SVEN 002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["SVEN 007"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "7",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["SVEN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["SVE", "EN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["sve", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVE FR 002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "fr",
    })
    expect(collectorHintFromCardBottom(["EVEN 002"], "pokemon_tcg").language).toBeUndefined()
    expect(collectorHintFromCardBottom(["OPEN 002"], "pokemon_tcg").language).toBeUndefined()
  })

  it("recovers SVE pill-border OCR noise without swallowing language or coercing other sets", () => {
    expect(collectorHintFromCardBottom(["SVEIN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVE IN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVEB: 002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVEM 002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVED 002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVE øN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVEN002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVEBI002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["ISVE EN", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["(SVE EN", "29", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["(SVE FR", "002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
      language: "fr",
    })
    expect(collectorHintFromCardBottom(["ISVEBI", "1002"], "pokemon_tcg")).toEqual({
      setCode: "sve",
      collectorNumber: "2",
    })
    expect(collectorHintFromCardBottom(["SVP", "1002"], "pokemon_tcg")).toEqual({
      setCode: "svp",
      collectorNumber: "1002",
    })
    expect(collectorHintFromCardBottom(["SVEI 002/198"], "pokemon_tcg").setCode).toBeUndefined()
    expect(collectorHintFromCardBottom(["SVEI", "002/198"], "pokemon_tcg")).toMatchObject({
      collectorNumber: "2",
      collectorDenominator: "198",
    })
    expect(collectorHintFromCardBottom(["SVEI", "002/198"], "pokemon_tcg").setCode).toBeUndefined()
  })

  it("parses Yu-Gi-Oh! set codes, 8-digit passcodes, copyright year, and 1st Edition markers without matching stats", () => {
    expect(
      collectorHintFromCardBottom(
        ["RA01-EN008", "1st Edition", "14558127 ©2020 Studio Dice/SHUEISHA, TV TOKYO, KONAMI"],
        "yugioh",
      ),
    ).toEqual({
      setCode: "ra01",
      collectorNumber: "ra01-en008",
      passcode: "14558127",
      copyrightYear: 2020,
      isFirstEdition: true,
    })
    expect(
      collectorHintFromCardBottom(["LEHD-ENA15", "01234567", "ATK/3000 DEF/2500"], "yugioh"),
    ).toEqual({
      setCode: "lehd",
      collectorNumber: "lehd-ena15",
      passcode: "1234567",
    })
    expect(collectorHintFromCardBottom(["O1234567", "lst Edition"], "yugioh")).toEqual({
      passcode: "1234567",
      isFirstEdition: true,
    })
    expect(collectorHintFromCardBottom(["64182380 1* Edition"], "yugioh")).toEqual({
      passcode: "64182380",
      isFirstEdition: true,
    })
    expect(
      collectorHintFromCardBottom(
        ["ATK/3000 DEF/2500", "1996-2020 ©1996 KAZUKI TAKAHASHI"],
        "yugioh",
      ),
    ).toEqual({
      copyrightYear: 1996,
    })
  })

  it("parses rarity-prefixed 4-digit Magic collector numbers without matching misread copyright years", () => {
    expect(collectorHintFromCardBottom(["R 2030", "SLD ★ EN"], "magic")).toEqual({
      setCode: "sld",
      collectorNumber: "2030",
      language: "en",
      isFoilStar: true,
    })
    expect(collectorHintFromCardBottom(["r 2030", "SLD ★ EN"], "magic")).toEqual({
      setCode: "sld",
      collectorNumber: "2030",
      language: "en",
      isFoilStar: true,
    })
    expect(
      collectorHintFromCardBottom(["M 0127 EOE Special Guest", "SPG ★ EN WARREN MAHY"], "magic"),
    ).toEqual({
      setCode: "spg",
      collectorNumber: "127",
      language: "en",
      isFoilStar: true,
    })
    expect(
      collectorHintFromCardBottom(["SLD ★ EN", "C 2025 Wizards of the Coast"], "magic"),
    ).toEqual({
      setCode: "sld",
      language: "en",
      isFoilStar: true,
    })
    expect(collectorHintFromCardBottom(["SLD ★ EN", "C 2025 WOTC"], "magic")).toEqual({
      setCode: "sld",
      language: "en",
      isFoilStar: true,
    })
  })
})

describe("scanOcrBands", () => {
  it("reads Gundam names and collector codes from their respective bands", () => {
    const spec = cardScanSpec("gundam")
    expect(spec.ocrBands).toEqual([
      { top: 0.56, bottom: 0.8 },
      { top: 0, bottom: 0.08 },
    ])
    expect(cardTitleVariants("Armed Intervention", "gundam")).toContain("Armed Intervention")
    expect(collectorHintFromCardBottom(["OP07-013", "STO7-O13 C"], "gundam")).toEqual({
      setCode: "st07",
      collectorNumber: "ST07-013",
    })
    expect(collectorHintFromCardBottom(["OP07-013"], "gundam")).toEqual({})
  })

  it.each([
    ["GD05-073 LR+", "gd05", "GD05-073"],
    ["R-001", "r", "R-001"],
    ["EXB-001", "exb", "EXB-001"],
    ["EXR-001", "exr", "EXR-001"],
  ])("parses Gundam collector code %s", (line, setCode, collectorNumber) => {
    expect(collectorHintFromCardBottom([line], "gundam")).toEqual({ setCode, collectorNumber })
  })

  it("keeps Android's wider Magic crop and sends Yu-Gi-Oh!'s three bands to both platforms", () => {
    const magic = cardScanSpec("magic")
    expect(scanOcrBands(magic, "ios")).toEqual([
      { top: 0, bottom: 0.24, level: "fast", fallback: true },
      { top: 0.8, bottom: 1, level: "accurate" },
    ])
    expect(scanOcrBands(magic, "android")).toEqual([
      { top: 0, bottom: 0.3, level: "fast", fallback: true },
      { top: 0.78, bottom: 1, level: "accurate" },
    ])
    expect(scanOcrBands(cardScanSpec("yugioh"), "android")).toHaveLength(3)
    expect(scanOcrBands(cardScanSpec("yugioh"), "ios")).toEqual(
      scanOcrBands(cardScanSpec("yugioh"), "android"),
    )
  })

  it("mirrors bands around the card's middle so the same printed regions are read upside down", () => {
    const [mirrored] = mirrorScanBands([{ top: 0.82, bottom: 0.93 }])
    expect(mirrored?.top).toBeCloseTo(0.07)
    expect(mirrored?.bottom).toBeCloseTo(0.18)
    expect(mirrorScanBands(mirrorScanBands([{ top: 0, bottom: 0.25 }]))).toEqual([
      { top: 0, bottom: 0.25 },
    ])
    expect(
      mirrorScanBands([{ top: 0, bottom: 0.24, level: "fast", fallback: true }])[0],
    ).toMatchObject({ level: "fast", fallback: true })
  })

  it("adds the other card end when a flipped profile's bands sit at one end", () => {
    const bands = flippedScanBands([
      { top: 0.82, bottom: 0.93 },
      { top: 0.93, bottom: 1 },
    ])
    expect(bands).toHaveLength(4)
    expect(bands[0]?.top).toBeCloseTo(0.07)
    expect(bands[0]?.bottom).toBeCloseTo(0.18)
    expect(bands[2]).toEqual({ top: 0.82, bottom: 0.93 })
    expect(bands[3]).toEqual({ top: 0.93, bottom: 1 })
    // why: Magic's bands already reach both ends, so the mirrored pair alone covers them.
    expect(
      flippedScanBands([
        { top: 0, bottom: 0.24 },
        { top: 0.8, bottom: 1 },
      ]),
    ).toHaveLength(2)
    expect(
      flippedScanBands([
        { top: 0, bottom: 0.1 },
        { top: 0.2, bottom: 0.3 },
        { top: 0.4, bottom: 0.5 },
        { top: 0.6, bottom: 0.7 },
      ]),
    ).toHaveLength(8)
  })

  it("reads an One Piece card code from the bottom and hashes the art", () => {
    const spec = cardScanSpec("onepiece")
    expect(spec.ocrBands[0]).toEqual({ top: 0.82, bottom: 0.93 })
    expect(spec.artBand).toEqual({ top: 0.12, bottom: 0.45 })
    expect(scanOcrBands(spec, "ios")).toEqual(scanOcrBands(spec, "android"))
    expect(scanFrameKey("onepiece", "Monkey.D.Luffy", { collectorNumber: "OP01-003" })).not.toBe(
      scanFrameKey("onepiece", "Monkey.D.Luffy", { collectorNumber: "OP01-024" }),
    )
    expect(
      sameScanFrame(
        "onepiece",
        "Monkey.D.Luffy",
        scanFrameKey("onepiece", "Monkey.D.Luffy", { collectorNumber: "OP01-024" }),
      ),
    ).toBe(true)
    expect(
      sameScanFrame(
        "onepiece",
        scanFrameKey("onepiece", "Monkey.D.Luffy", { collectorNumber: "OP01-003" }),
        scanFrameKey("onepiece", "Monkey.D.Luffy", { collectorNumber: "OP01-024" }),
      ),
    ).toBe(false)
    expect(collectorHintFromCardBottom(["OP01-002"], "onepiece")).toEqual({
      setCode: "op01",
      collectorNumber: "OP01-002",
    })
    expect(collectorHintFromCardBottom(["0PO1-OO2L"], "onepiece")).toEqual({
      setCode: "op01",
      collectorNumber: "OP01-002",
    })
    expect(cardTitleVariants("Monkey.D.Luffy", "onepiece")).toContain("Monkey.D.Luffy")
  })
})

describe("One Piece code OCR confusions", () => {
  it("reads a 0 misread as D in the set prefix", () => {
    expect(collectorHintFromCardBottom(["STD1-012E1C"], "onepiece")).toEqual({
      setCode: "st01",
      collectorNumber: "ST01-012",
    })
  })
})

describe("collectorHintLines", () => {
  it("feeds every framed line to the hint for code-based profiles", () => {
    expect(
      collectorHintLines("onepiece", [["EVENT"], ["Fight and Die with Me!!!"]], ["EB05-009 5"]),
    ).toEqual(["EB05-009 5", "EVENT", "Fight and Die with Me!!!"])
    expect(collectorHintLines("gundam", [["Altron Gundam (EW)"]], ["GD05-073"])).toEqual([
      "GD05-073",
      "Altron Gundam (EW)",
    ])
  })

  it("keeps Magic and Pokemon hints on the collector band", () => {
    expect(collectorHintLines("magic", [["Sol Ring"]], ["0217 C", "CMM • EN"])).toEqual([
      "0217 C",
      "CMM • EN",
    ])
  })
})

describe("recoverCollectorCandidates", () => {
  it("repairs Cyrillic homoglyphs, trailing print marks, and lookalike set letters as candidates", () => {
    const candidates = recoverCollectorCandidates(
      ["P-ОO1", "OP17-1184", "OP0S-067", "ST0l-012", "E805-009"],
      "onepiece",
    ).map((identity) => identity.collectorNumber)
    expect(candidates).toContain("P-001")
    expect(candidates).toContain("OP17-1184")
    expect(candidates).toContain("OP17-118")
    expect(candidates).toContain("OP05-067")
    expect(candidates).toContain("ST01-012")
    expect(candidates).toContain("EB05-009")
  })

  it("leaves lines the strict parser already handles untouched", () => {
    const candidates = recoverCollectorCandidates(["OP01-002"], "onepiece").map(
      (identity) => identity.collectorNumber,
    )
    expect(candidates).toEqual(["OP01-002"])
  })
})

describe("Lorcana scan profile", () => {
  it("uses the calibrated title and collector bands", () => {
    const spec = cardScanSpec("lorcana")
    expect(spec.ocrBands).toEqual([
      { top: 0.48, bottom: 0.68 },
      { top: 0.9, bottom: 1 },
    ])
    expect(scanOcrBands(spec, "ios")).toEqual([
      { top: 0.48, bottom: 0.68, level: "fast", fallback: true },
      { top: 0.9, bottom: 1, level: "accurate" },
    ])
  })

  it("reads the standard collector strip with set number, language, and separators", () => {
    expect(collectorHintFromCardBottom(["78/204 • EN • 14"], "lorcana")).toEqual({
      setCode: "14",
      collectorNumber: "78",
      collectorDenominator: "204",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["32/204 - EN - 14"], "lorcana")).toEqual({
      setCode: "14",
      collectorNumber: "32",
      collectorDenominator: "204",
      language: "en",
    })
    expect(
      collectorHintFromCardBottom(["• Grzegorz Krysiński", "166/204. EN. 14"], "lorcana"),
    ).toMatchObject({
      setCode: "14",
      collectorNumber: "166",
      collectorDenominator: "204",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["78/204 • en • 14"], "lorcana")).toEqual({
      setCode: "14",
      collectorNumber: "78",
      collectorDenominator: "204",
      language: "en",
    })
  })

  it("prefers a complete collector row over an earlier stray fraction", () => {
    expect(collectorHintFromCardBottom(["2/10", "13/PD1 - EN - 14"], "lorcana")).toEqual({
      collectorNumber: "13",
      collectorDenominator: "pd1",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["2/10", "13/204 • EN • 14"], "lorcana")).toEqual({
      setCode: "14",
      collectorNumber: "13",
      collectorDenominator: "204",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["2/10", "13/PD1", "EN • 14"], "lorcana")).toEqual({
      collectorNumber: "13",
      collectorDenominator: "pd1",
      language: "en",
    })
    expect(collectorHintFromCardBottom(["2/10", "13/204", "EN • 14"], "lorcana")).toEqual({
      setCode: "14",
      collectorNumber: "13",
      collectorDenominator: "204",
      language: "en",
    })
  })

  it("keeps a promo denominator for name matching without a standalone resolving set code", () => {
    const judyPromo = collectorHintFromCardBottom(["13/PD1 - EN - 14|"], "lorcana")
    expect(judyPromo).toEqual({
      collectorNumber: "13",
      collectorDenominator: "pd1",
      language: "en",
    })
    expect(judyPromo.setCode).toBeUndefined()
    expect(collectorHintFromCardBottom(["13/D23 • EN • 14"], "lorcana")).toEqual({
      collectorNumber: "13",
      collectorDenominator: "d23",
      language: "en",
    })
  })

  it("does not read rules text or fractions as collector codes", () => {
    expect(
      collectorHintFromCardBottom(
        ["Storyborn • Hero • Detective", "2/3", "Support (Whenever this character quests)"],
        "lorcana",
      ),
    ).toEqual({})
    expect(collectorHintFromCardBottom(["EN • 14"], "lorcana")).toEqual({})
  })

  it("matches separate character and subtitle rows before the type line", () => {
    const index = cardNameIndex([
      "The Queen - Devious Disguise",
      "Judy Hopps - Day Camp Instructor",
      "Judy Hopps - Helpful Officer",
      "Olaf - Helping Hand",
      "Helping Hand",
      "Belle's House - Maurice's Workshop",
      "Maurice's Workshop",
    ])
    expect(
      nameFromCardTop(
        index,
        [["THE QUEEN"], ["Devious Disguise"], ["Storyborn • Villain • Queen • Sorcerer"]],
        "lorcana",
      )?.name,
    ).toBe("The Queen - Devious Disguise")
    expect(
      nameFromCardTop(
        index,
        [["JUDY HOPPS"], ["Day Camp Instructor"], ["Storyborn • Hero • Detective"]],
        "lorcana",
      )?.name,
    ).toBe("Judy Hopps - Day Camp Instructor")
    expect(
      nameFromCardTop(index, [["OLAF"], ["Helping Hand"], ["Storyborn • Hero • Ally"]], "lorcana")
        ?.name,
    ).toBe("Olaf - Helping Hand")
    expect(
      nameFromCardTop(index, [["BELLE'S HOUSE"], ["Maurice's Workshop"], ["Location"]], "lorcana")
        ?.name,
    ).toBe("Belle's House - Maurice's Workshop")
  })

  it("matches single-row item and action titles", () => {
    const index = cardNameIndex(["Speaker Stack", "Swing into Action", "The Mob Song"])
    expect(nameFromCardTop(index, [["Speaker Stack"], ["Item"]], "lorcana")?.name).toBe(
      "Speaker Stack",
    )
    expect(nameFromCardTop(index, [["Swing into Action"], ["Action"]], "lorcana")?.name).toBe(
      "Swing into Action",
    )
    expect(nameFromCardTop(index, [["The Mob Song"], ["Action"]], "lorcana")?.name).toBe(
      "The Mob Song",
    )
  })

  it("refuses to guess a character version from a bare title or a lone subtitle", () => {
    const index = cardNameIndex([
      "Judy Hopps - Day Camp Instructor",
      "Judy Hopps - Helpful Officer",
      "Ed - Hysterical Partygoer",
      "Magical Maid - Feather Duster",
      "Magical Aid",
      "Helping Hand",
    ])
    expect(
      nameFromCardTop(index, [["JUDY HOPPS"], ["Storyborn • Hero • Detective"]], "lorcana"),
    ).toBeUndefined()
    expect(nameFromCardTop(index, [["JUDY HOPPS"]], "lorcana")).toBeUndefined()
    expect(
      nameFromCardTop(index, [["Hysterical Partygoer"], ["Storyborn • Hero"]], "lorcana"),
    ).toBeUndefined()
    expect(
      nameFromCardTop(index, [["MAGICAL MAID"], ["Storyborn • Hero"]], "lorcana"),
    ).toBeUndefined()
    expect(
      nameFromCardTop(index, [["MAGICAL MAID 4"], ["Storyborn • Hero"]], "lorcana"),
    ).toBeUndefined()
    expect(
      nameFromCardTop(
        index,
        [["MAGICAL MAID 4"], ["Feather Duster"], ["Storyborn • Hero"]],
        "lorcana",
      )?.name,
    ).toBe("Magical Maid - Feather Duster")
  })
})
