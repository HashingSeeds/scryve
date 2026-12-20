import { createScanDiagnostics } from "./scanDiagnostics"

const noRepeatCounts = {
  first_outline_sample_count: 0,
  first_band0_ocr_sample_count: 0,
  first_band1_ocr_sample_count: 0,
  accept_latency_sample_count: 0,
  same_card_readd_after_blank_count: 0,
  same_card_readd_after_blank_explicit_count: 0,
  same_card_repeat_tap_count: 0,
  same_card_readd_under_1s_count: 0,
  same_card_readd_1_to_3s_count: 0,
  same_card_readd_3_to_6s_count: 0,
  same_card_readd_over_6s_count: 0,
}

test("aggregates processing latency and sample count without growing state", () => {
  const diagnostics = createScanDiagnostics()
  expect(diagnostics.summary()).toEqual({ processing_sample_count: 0, ...noRepeatCounts })

  for (let sample = 0; sample < 10_000; sample += 1) diagnostics.recordProcessing(2)
  diagnostics.recordProcessing(0)
  diagnostics.recordProcessing(undefined)
  diagnostics.recordProcessing(-1)
  diagnostics.recordProcessing(Number.NaN)
  const state = Object.values(diagnostics)
  expect(
    state.some((value) => Array.isArray(value) || value instanceof Map || value instanceof Set),
  ).toBe(false)
  expect(state.length).toBeLessThanOrEqual(20)

  const summary = diagnostics.summary()
  expect(summary.processing_sample_count).toBe(10_001)
  expect(summary.processing_latency_ms).toBe(2)
})

test("tracks peak heat and state changes only while the camera reports heat", () => {
  const diagnostics = createScanDiagnostics()
  diagnostics.observeHeat(undefined)
  diagnostics.observeHeat("melting" as never)
  expect(diagnostics.summary()).not.toHaveProperty("peak_heat")
  expect(diagnostics.summary()).not.toHaveProperty("heat_change_count")

  diagnostics.observeHeat("nominal")
  expect(diagnostics.summary()).toEqual(
    expect.objectContaining({ peak_heat: "nominal", heat_change_count: 0 }),
  )
  diagnostics.observeHeat("nominal")
  diagnostics.observeHeat("fair")
  diagnostics.observeHeat("serious")
  diagnostics.observeHeat("fair")
  expect(diagnostics.summary()).toEqual(
    expect.objectContaining({ peak_heat: "serious", heat_change_count: 3 }),
  )
})

test("buckets automatic same-card re-adds after a blank reset by gap from the previous add", () => {
  const readd = (gapMs: number) => {
    const diagnostics = createScanDiagnostics()
    diagnostics.recordAccept({ name: "Sol Ring", at: 10_000 })
    diagnostics.noteBlankReset()
    diagnostics.recordAccept({ name: "Sol Ring", at: 10_000 + gapMs })
    return diagnostics.summary()
  }

  expect(readd(999)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_under_1s_count: 1,
      same_card_readd_1_to_3s_count: 0,
      same_card_readd_3_to_6s_count: 0,
      same_card_readd_over_6s_count: 0,
    }),
  )
  expect(readd(1_000)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_under_1s_count: 0,
      same_card_readd_1_to_3s_count: 1,
    }),
  )
  expect(readd(2_999)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_1_to_3s_count: 1,
    }),
  )
  expect(readd(3_000)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_3_to_6s_count: 1,
    }),
  )
  expect(readd(5_999)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_3_to_6s_count: 1,
    }),
  )
  expect(readd(6_000)).toEqual(
    expect.objectContaining({
      same_card_readd_after_blank_count: 1,
      same_card_readd_over_6s_count: 1,
    }),
  )
})

test("separates explicit repeat taps from automatic blank-reset re-adds", () => {
  const diagnostics = createScanDiagnostics()
  diagnostics.recordAccept({ name: "Sol Ring", at: 1_000 })

  diagnostics.recordAccept({ name: "Sol Ring", at: 1_500 })
  expect(diagnostics.summary().same_card_readd_after_blank_count).toBe(0)

  diagnostics.noteRepeatTap()
  diagnostics.recordAccept({ name: "Sol Ring", at: 2_000 })
  diagnostics.noteRepeatTap()
  diagnostics.recordAccept({ name: "Arcane Signet", at: 2_400 })
  expect(diagnostics.summary()).toEqual(
    expect.objectContaining({
      same_card_repeat_tap_count: 1,
      same_card_readd_after_blank_count: 0,
      same_card_readd_after_blank_explicit_count: 0,
    }),
  )

  diagnostics.recordAccept({ name: "Sol Ring", at: 3_000 })
  diagnostics.noteBlankReset()
  diagnostics.recordAccept({ name: "Sol Ring", at: 3_500, explicitRepeat: true })
  diagnostics.noteBlankReset()
  diagnostics.recordAccept({ name: "Sol Ring", at: 5_000 })

  expect(diagnostics.summary()).toEqual(
    expect.objectContaining({
      same_card_repeat_tap_count: 2,
      same_card_readd_after_blank_count: 1,
      same_card_readd_after_blank_explicit_count: 1,
      same_card_readd_1_to_3s_count: 1,
      same_card_readd_under_1s_count: 0,
    }),
  )
})

test("keeps separate diagnostics instances isolated", () => {
  const first = createScanDiagnostics()
  const second = createScanDiagnostics()

  first.recordProcessing(50)
  first.observeHeat("critical")
  first.recordAccept({ name: "Sol Ring", at: 0 })
  first.noteBlankReset()
  first.recordAccept({ name: "Sol Ring", at: 4_000 })

  second.recordProcessing(5)
  second.observeHeat("nominal")

  expect(first.summary()).toEqual(
    expect.objectContaining({
      processing_latency_ms: 50,
      processing_sample_count: 1,
      peak_heat: "critical",
      same_card_readd_after_blank_count: 1,
      same_card_readd_3_to_6s_count: 1,
    }),
  )
  expect(second.summary()).toEqual({
    processing_latency_ms: 5,
    processing_sample_count: 1,
    peak_heat: "nominal",
    heat_change_count: 0,
    ...noRepeatCounts,
  })
})

test("aggregates acquisition timing and accept latency separately from processingMs", () => {
  const diagnostics = createScanDiagnostics()
  diagnostics.recordAcquisition(undefined)
  diagnostics.recordProcessing(42)
  diagnostics.recordAcquisition({
    startSignal: "active",
    firstOutlineMs: 120,
    firstBandOcrMs: [180, null],
  })
  diagnostics.recordAcquisition({
    startSignal: "active",
    firstBandOcrMs: [null, 360],
  })
  diagnostics.recordAcquisition({
    startSignal: "sceneChanged",
    firstOutlineMs: 60,
    firstBandOcrMs: [100, 140],
  })
  diagnostics.recordAcquisition({
    startSignal: "active",
    firstOutlineMs: -5,
    firstBandOcrMs: [Number.NaN, Number.POSITIVE_INFINITY],
  })
  diagnostics.recordAccept({ name: "Pikachu", at: 1_000, acceptLatencyMs: 250 })
  diagnostics.recordAccept({ name: "Charmander", at: 2_000, acceptLatencyMs: 350 })

  expect(diagnostics.summary()).toEqual(
    expect.objectContaining({
      processing_latency_ms: 42,
      processing_sample_count: 1,
      first_outline_latency_ms: 90,
      first_outline_sample_count: 2,
      first_band0_ocr_latency_ms: 140,
      first_band0_ocr_sample_count: 2,
      first_band1_ocr_latency_ms: 250,
      first_band1_ocr_sample_count: 2,
      accept_latency_ms: 300,
      accept_latency_sample_count: 2,
    }),
  )
})
