import { Dimensions, StyleSheet } from "react-native"
import { fireEvent, render, within } from "@testing-library/react-native"

import { PLAYER_COLORS } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"
import { accessibleForeground, contrastRatio } from "@/utils/colorContrast"

import {
  glyphSlide,
  LifeControls,
  lifeControlTestId,
  plantedPlacement,
  plantedPrimaryHitSlop,
  shouldStackPlantedPill,
  totalTargetBox,
} from "./LifeControls"

describe("LifeControls", () => {
  it("maps taps to one life and delegates long presses to custom amount editing", () => {
    const onChange = jest.fn()
    const onOpenEditor = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" onChange={onChange} onOpenEditor={onOpenEditor} />
      </ThemeProvider>,
    )
    for (const delta of [-1, 1] as const) {
      const button = view.getByTestId(`life-seat-1-${delta}`)
      const label = view.getByText(delta === -1 ? "−" : "+")
      expect(button.props.accessibilityRole).toBe("button")
      expect(button.props.accessibilityLabel).toContain("Seat 1, Ada")
      expect(button.props.accessibilityHint).toContain("Long press for more controls")
      expect(label.props.maxFontSizeMultiplier).toBe(1.3)
      expect(label.props.adjustsFontSizeToFit).toBeUndefined()
      expect(label.props.numberOfLines).toBe(1)
      fireEvent(button, "pressIn")
      fireEvent.press(button)
      fireEvent(button, "pressIn")
      fireEvent(button, "longPress")
      fireEvent.press(button)
    }
    expect(onChange.mock.calls.map(([delta]) => delta)).toEqual([-1, 1])
    expect(onOpenEditor).toHaveBeenCalledTimes(2)
  })

  it("outlines only the − in an armed attacker's ink, and only while it can be tapped", () => {
    const controls = (props: { targetInk?: string; disabled?: boolean }) => (
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" seatNumber={2} onChange={jest.fn()} {...props} />
      </ThemeProvider>
    )
    const view = render(controls({ targetInk: "#FFD60A" }))
    const minus = view.getByTestId(lifeControlTestId(2, -1))
    expect(within(minus).getByTestId("life-seat-2-outline")).toBeTruthy()
    expect(
      within(view.getByTestId(lifeControlTestId(2, 1))).queryByTestId("life-seat-2-outline"),
    ).toBeNull()

    view.rerender(controls({}))
    expect(view.queryByTestId("life-seat-2-outline")).toBeNull()

    view.rerender(controls({ targetInk: "#FFD60A", disabled: true }))
    expect(view.queryByTestId("life-seat-2-outline")).toBeNull()
  })

  it("lifts the Rubik − glyph in its upright space before turning so it sits centered in the target ring", () => {
    const upright = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" targetInk="#FFFFFF" onChange={jest.fn()} />
      </ThemeProvider>,
    )
    const uprightTransform = StyleSheet.flatten(upright.getByText("−").props.style).transform as {
      translateY?: number
    }[]
    expect(uprightTransform).toEqual([{ translateY: expect.any(Number) }])
    expect(uprightTransform[0].translateY).toBeLessThan(0)

    const sideways = render(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          contentRotation={90}
          targetInk="#FFFFFF"
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const sidewaysTransform = StyleSheet.flatten(sideways.getByText("−").props.style).transform as [
      { rotate: string },
      { translateY: number },
    ]
    expect(sidewaysTransform[0]).toEqual({ rotate: "90deg" })
    expect(sidewaysTransform[1].translateY).toBeLessThan(0)
  })

  it("opens the editor from a tap on the total without changing life", () => {
    const onChange = jest.fn()
    const onOpenEditor = jest.fn()
    const controls = (props: { disabled?: boolean; lockedReason?: string }) => (
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          totalInk={{ width: 154, height: 86, y: -5 }}
          onChange={onChange}
          onOpenEditor={onOpenEditor}
          {...props}
        />
      </ThemeProvider>
    )
    const view = render(controls({}))
    fireEvent(view.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 400, height: 300 } },
    })
    const total = view.getByTestId("life-total-target-seat-1")
    expect(total.props.accessibilityLabel).toBe("Seat 1, Ada, more life controls")
    fireEvent.press(total)
    expect(onOpenEditor).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()

    view.rerender(controls({ lockedReason: "Out" }))
    expect(view.queryByTestId("life-total-target-seat-1")).toBeNull()
    view.rerender(controls({ disabled: true }))
    expect(view.queryByTestId("life-total-target-seat-1")).toBeNull()
  })

  it.each([
    [0, { left: 113, top: 92, width: 174, height: 106 }],
    [180, { left: 113, top: 102, width: 174, height: 106 }],
    [90, { left: 152, top: 63, width: 106, height: 174 }],
    [-90, { left: 142, top: 63, width: 106, height: 174 }],
  ] as const)("covers a total turned %i° where it inks", (rotation, box) => {
    expect(
      totalTargetBox({ width: 154, height: 86, y: -5 }, { width: 400, height: 300 }, rotation, 1),
    ).toEqual(box)
  })

  it("keeps ±1 reachable as full card halves rather than small buttons", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" onChange={jest.fn()} />
      </ThemeProvider>,
    )
    for (const delta of [-1, 1] as const) {
      expect(
        StyleSheet.flatten(view.getByTestId(`life-seat-1-${delta}`).props.style),
      ).toMatchObject({ flex: 1 })
    }
  })

  it.each(PLAYER_COLORS)("inks the − and + readably on %s", (color) => {
    const foreground = accessibleForeground(color)
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          contrastCheckedForeground={foreground}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    for (const glyph of ["−", "+"]) {
      const { color: ink, opacity = 1 } = StyleSheet.flatten(view.getByText(glyph).props.style)
      expect(opacity).toBe(1)
      expect(contrastRatio(String(ink), color)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("marks every control disabled together", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" disabled onChange={jest.fn()} />
      </ThemeProvider>,
    )
    for (const delta of [-1, 1] as const) {
      expect(view.getByTestId(`life-seat-1-${delta}`).props.accessibilityState.disabled).toBe(true)
    }
  })

  it("keeps a wide sideways delta inside the card edge", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          system="ygo"
          contentRotation={90}
          recentDelta={{ get: () => 1000, subscribe: () => () => {} }}
          lifeFontSize={52}
          lifeDigits={4}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 193, height: 388 } },
    })
    const { transform } = StyleSheet.flatten(view.getByText("+1000").props.style)
    expect(transform[0].translateY).toBeLessThan(0)
    expect(transform[1]).toEqual({ rotate: "90deg" })
  })

  it("uses Yu-Gi-Oh! Life Point increments", () => {
    const onChange = jest.fn()
    const onOpenEditor = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeControls
          playerName="Yugi"

          system="ygo"
          onChange={onChange}
          onOpenEditor={onOpenEditor}
        />
      </ThemeProvider>,
    )

    const subtract = view.getByTestId("life-seat-1--1000")
    fireEvent.press(subtract)
    fireEvent(subtract, "pressIn")
    fireEvent(subtract, "longPress")

    expect(subtract.props.accessibilityLabel).toContain("subtract 1000 Life Points")
    expect(onChange).toHaveBeenCalledWith(-1000)
    expect(onOpenEditor).toHaveBeenCalledTimes(1)
  })

  it("uses the system's tap step", () => {
    const onChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeControls playerName="Seto" system="ygo" onChange={onChange} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("life-seat-1-1000"))
    expect(onChange).toHaveBeenCalledWith(1000)
  })

  it("uses Prize card language for Pokémon", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeControls playerName="Red" system="pokemon" onChange={jest.fn()} />
      </ThemeProvider>,
    )

    expect(view.getByTestId("life-seat-1--1").props.accessibilityLabel).toContain(
      "subtract 1 Prize card",
    )
  })

  it("turns sideways controls toward each player's outside edge", () => {
    const left = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" contentRotation={90} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(StyleSheet.flatten(left.getByTestId("life-control-zones").props.style)).toMatchObject({
      flexDirection: "column",
    })

    const right = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Grace" contentRotation={-90} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(StyleSheet.flatten(right.getByTestId("life-control-zones").props.style)).toMatchObject({
      flexDirection: "column-reverse",
    })
  })

  it("pins sideways glyphs to the outer edges clear of the rotated life total", () => {
    const left = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Ada" contentRotation={90} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(StyleSheet.flatten(left.getByTestId("life-seat-1--1").props.style)).toMatchObject({
      justifyContent: "flex-start",
      alignItems: "center",
    })
    expect(StyleSheet.flatten(left.getByTestId("life-seat-1-1").props.style)).toMatchObject({
      justifyContent: "flex-end",
      alignItems: "center",
    })

    const right = render(
      <ThemeProvider initialContext="light">
        <LifeControls playerName="Grace" contentRotation={-90} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(StyleSheet.flatten(right.getByTestId("life-seat-1--1").props.style)).toMatchObject({
      justifyContent: "flex-end",
      alignItems: "center",
    })
    expect(StyleSheet.flatten(right.getByTestId("life-seat-1-1").props.style)).toMatchObject({
      justifyContent: "flex-start",
      alignItems: "center",
    })
  })

  it("keeps the − centered beside a commander grid on a 4-player phone seat", () => {
    const window = Dimensions.get("window")
    Dimensions.set({ window: { ...window, fontScale: 1 } })
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          contentRotation={90}
          obstacle={{ edge: "top", bounds: { x: 12, y: 12, width: 62, height: 62 } }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 185, height: 404 } },
    })
    const style = StyleSheet.flatten(view.getByTestId("life-seat-1--1").props.style)
    Dimensions.set({ window })
    expect(style.paddingLeft).toBeUndefined()
    expect(style.paddingRight).toBeUndefined()
  })

  it.each([0, 90, -90, 180] as const)(
    "keeps the resting − unshifted on a %i° seat when no commander attack is planted",
    (contentRotation) => {
      const view = render(
        <ThemeProvider initialContext="light">
          <LifeControls
            playerName="Ada"
            contentRotation={contentRotation}
            lifeFontSize={64}
            lifeDigits={2}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      const layout =
        Math.abs(contentRotation) === 90 ? { width: 190, height: 420 } : { width: 380, height: 220 }
      fireEvent(view.getByTestId("life-control-zones"), "layout", {
        nativeEvent: { layout },
      })
      const minusZone = view.getByTestId("life-seat-1--1")
      let node = view.getByText("−").parent
      let checkedWrapper = false
      while (node && node !== minusZone) {
        if (String(node.type) === "View") {
          checkedWrapper = true
          const flat = StyleSheet.flatten(node.props?.style)
          if (Array.isArray(flat?.transform)) {
            for (const entry of flat.transform) {
              if ("translateX" in entry) expect(entry.translateX).toBe(0)
              if ("translateY" in entry) expect(entry.translateY).toBe(0)
            }
          }
        }
        node = node.parent
      }
      expect(checkedWrapper).toBe(true)
    },
  )

  it("reserves − for commander damage while flying, renders planted buttons outside any outer button, and hides ordinary controls when plantedOnly", () => {
    const onChange = jest.fn()
    const onHit = jest.fn()
    const onDismiss = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          plantedAttack={{
            attackerColor: "#E5484D",
            power: 4,
            flying: true,
            onHit,
            onDismiss,
          }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    const minus = view.getByTestId("life-seat-1--1")
    expect(minus.props.accessibilityActions).toBeUndefined()
    expect(minus.props.accessibilityLabel).toContain("4")
    fireEvent.press(minus)
    expect(onChange).not.toHaveBeenCalled()
    expect(onHit).toHaveBeenCalledWith(4)

    view.rerender(
      <ThemeProvider initialContext="light">
        <LifeControls
          playerName="Ada"
          disabled
          plantedOnly
          plantedAttack={{
            attackerColor: "#E5484D",
            power: 4,
            flying: false,
            onHit,
            onDismiss,
          }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("life-seat-1--1").props.accessibilityRole).toBeUndefined()
    expect(view.queryByTestId("life-seat-1-1")).toBeNull()
    fireEvent.press(view.getByTestId("life-seat-1-planted-primary"))
    expect(onHit).toHaveBeenLastCalledWith(4)
    fireEvent.press(view.getByTestId("life-seat-1-planted-one"))
    expect(onHit).toHaveBeenLastCalledWith(1)
    fireEvent.press(view.getByTestId("life-seat-1-planted-dismiss"))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe("glyphSlide", () => {
  const sidewaysSeat = { width: 200, height: 420 }

  it("slides a sideways glyph along its edge past a grid that reaches the middle of its end", () => {
    const grid = { x: 8, y: 8, width: 90, height: 70 }
    expect(glyphSlide({ edge: "top", bounds: grid }, sidewaysSeat, 50, 4)).toEqual({
      paddingLeft: 2 * (98 + 4 + 25) - 200,
    })
  })

  it("leaves the glyph alone when the grid stays in its corner", () => {
    const grid = { x: 8, y: 8, width: 60, height: 70 }
    expect(glyphSlide({ edge: "top", bounds: grid }, sidewaysSeat, 50, 4)).toBeUndefined()
  })
})

describe("plantedPlacement", () => {
  it("pulls inward cleanly on spacious upright and sideways seats without crowding the life total", () => {
    const upright = plantedPlacement({
      run: 380,
      edgeInset: 8,
      lifeWidth: 154,
      pillWidth: 68,
      clusterHeight: 96,
      sideways: false,
    })
    expect(upright).toEqual({
      pull: 19,
      scale: 1,
      outerEdge: 27,
      innerEdge: 95,
      clearance: 18,
    })
    expect(upright.innerEdge).toBeLessThanOrEqual((380 - 154) / 2 - 10)

    const sideways = plantedPlacement({
      run: 300,
      edgeInset: 8,
      lifeWidth: 96,
      pillWidth: 68,
      clusterHeight: 96,
      sideways: true,
    })
    expect(sideways).toEqual({
      pull: 13,
      scale: 1,
      outerEdge: 21,
      innerEdge: 89,
      clearance: 13,
    })
    expect(sideways.outerEdge).toBe(21)
    expect(sideways.innerEdge).toBeLessThanOrEqual((300 - 96) / 2 - 10)
  })

  it("stacks narrow 10-player seats cleanly without overlapping life or clipping short cards", () => {
    expect(
      shouldStackPlantedPill({
        run: 160,
        edgeInset: 8,
        lifeWidth: 77,
        horizontalPillWidth: 58,
        compact: true,
      }),
    ).toBe(true)

    const stacked = plantedPlacement({
      run: 160,
      crossRun: 120,
      edgeInset: 8,
      lifeWidth: 77,
      pillWidth: 32,
      clusterHeight: 102,
      sideways: true,
      compact: true,
    })
    expect(stacked.pull).toBe(0)
    expect(stacked.scale).toBe(1)
    expect(stacked.outerEdge).toBe(5.5)
    expect(stacked.clearance).toBe(4)
    expect(stacked.innerEdge).toBe(37.5)
    expect(stacked.outerEdge).toBeGreaterThanOrEqual(4)
    expect(stacked.innerEdge).toBeLessThanOrEqual((160 - 77) / 2 - 4)

    const scaledSlop = plantedPrimaryHitSlop({ width: 32, height: 32, scale: 0.72 })
    expect(scaledSlop).toBeDefined()
    expect((32 + scaledSlop!.top + scaledSlop!.bottom) * 0.72).toBeGreaterThanOrEqual(44)
    expect((32 + scaledSlop!.outer + scaledSlop!.inner) * 0.72).toBeGreaterThanOrEqual(44)
    expect(scaledSlop!.top).toBeLessThanOrEqual(6)

    const shortStackedSlop = plantedPrimaryHitSlop({
      width: 32,
      height: 42,
      scale: 0.5,
    })
    expect((42 + shortStackedSlop!.top + shortStackedSlop!.bottom) * 0.5).toBeGreaterThanOrEqual(44)

    const independentPrimarySlop = plantedPrimaryHitSlop({ width: 34, height: 42, scale: 1 })
    expect(34 + independentPrimarySlop!.outer + independentPrimarySlop!.inner).toBe(44)

    const clipped = totalTargetBox(
      { width: 77, height: 43, y: -2 },
      { width: 220, height: 160 },
      90,
      1,
      41.5,
    )
    expect(clipped.top).toBe(41.5)
    expect(clipped.top + clipped.height).toBeCloseTo(160 - 41.5 + 10, 2)
  })

  it("positions the planted cluster unconstrained on the full card, reaches 44dp on 10-player seats, and maps 180° padding to the inner side", () => {
    const window = Dimensions.get("window")
    Dimensions.set({ window: { ...window, fontScale: 1 } })
    try {
      const renderSeat = (contentRotation: 0 | 90 | 180, width: number, height: number) => {
        const view = render(
          <ThemeProvider initialContext="light">
            <LifeControls
              playerName="Ada"
              compact
              contentRotation={contentRotation}
              totalInk={{ width: 87, height: 48, y: -2 }}
              onOpenEditor={jest.fn()}
              plantedAttack={{
                attackerColor: "#E5484D",
                power: 4,
                flying: false,
                onHit: jest.fn(),
                onDismiss: jest.fn(),
              }}
              onChange={jest.fn()}
            />
          </ThemeProvider>,
        )
        fireEvent(view.getByTestId("life-control-zones"), "layout", {
          nativeEvent: { layout: { width, height } },
        })
        fireEvent(view.getByTestId("life-seat-1-planted-pill"), "layout", {
          nativeEvent: { layout: { width: 32, height: 42 } },
        })
        fireEvent(view.getByTestId("life-seat-1-planted-secondary"), "layout", {
          nativeEvent: { layout: { width: 34, height: 52 } },
        })
        return view
      }

      const tenPlayer = renderSeat(0, 148.8, 171)
      const tenPrimary = StyleSheet.flatten(
        tenPlayer.getByTestId("life-seat-1-planted-primary").props.style,
      )
      const tenLayout = plantedPlacement({
        run: 148.8,
        crossRun: 171,
        edgeInset: 8,
        lifeWidth: 87,
        pillWidth: 34,
        clusterHeight: 154,
        sideways: false,
        compact: true,
      })
      expect(
        (32 + Number(tenPrimary.paddingLeft) + Number(tenPrimary.paddingRight)) * tenLayout.scale,
      ).toBeGreaterThanOrEqual(44)
      expect(
        (42 + Number(tenPrimary.paddingTop) + Number(tenPrimary.paddingBottom)) * tenLayout.scale,
      ).toBeGreaterThanOrEqual(44)
      expect(StyleSheet.flatten(tenPlayer.getByTestId("life-seat-1--1").props.style)).toMatchObject(
        { position: "absolute" },
      )
      const tenCluster = StyleSheet.flatten(
        tenPlayer.getByTestId("life-seat-1-planted").props.style,
      )
      expect(Number(tenCluster.paddingHorizontal)).toBeGreaterThanOrEqual(
        Math.max(Number(tenPrimary.paddingLeft), Number(tenPrimary.paddingRight)),
      )
      tenPlayer.unmount()

      const sideways = renderSeat(90, 120, 170)
      const sidewaysPrimary = StyleSheet.flatten(
        sideways.getByTestId("life-seat-1-planted-primary").props.style,
      )
      const sidewaysAnchor = StyleSheet.flatten(sideways.getByTestId("life-seat-1--1").props.style)
      const sidewaysScale = 120 / 154
      expect(
        (32 + Number(sidewaysPrimary.paddingLeft) + Number(sidewaysPrimary.paddingRight)) *
          sidewaysScale,
      ).toBeGreaterThanOrEqual(44)
      expect(Number(sidewaysAnchor.width)).toBeGreaterThanOrEqual(154)
      expect(
        StyleSheet.flatten(sideways.getByTestId("life-seat-1-planted").props.style),
      ).toMatchObject({ paddingVertical: 56 })
      expect(sideways.getByTestId("life-seat-1-planted-dismiss")).toBeTruthy()
      sideways.unmount()

      const inverted = renderSeat(180, 174, 120)
      const invertedPrimary = StyleSheet.flatten(
        inverted.getByTestId("life-seat-1-planted-primary").props.style,
      )
      const invertedTarget = StyleSheet.flatten(
        inverted.getByTestId("life-total-target-seat-1").props.style,
      )
      const invertedLayout = plantedPlacement({
        run: 174,
        crossRun: 120,
        edgeInset: 8,
        lifeWidth: 87,
        pillWidth: 34,
        clusterHeight: 154,
        sideways: false,
        compact: true,
      })
      const primaryInnerEdge = invertedLayout.innerEdge - ((34 - 32) / 2) * invertedLayout.scale
      const buttonInnerEdge =
        primaryInnerEdge + Number(invertedPrimary.paddingLeft) * invertedLayout.scale
      expect(Number(invertedTarget.left)).toBeGreaterThanOrEqual(buttonInnerEdge - 1e-6)
      expect(Number(invertedTarget.left)).toBeLessThanOrEqual(174 / 2)
      inverted.unmount()
    } finally {
      Dimensions.set({ window })
    }
  })
})
