const assert = require("node:assert/strict")
const { describe, it } = require("node:test")

const { auditLayoutShift, computeLayoutShiftScore } = require("./audit-shift.cjs")

describe("auditLayoutShift", () => {
  it("passes when matched elements stay put between loading and settled snapshots", () => {
    const beforeSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "filter-header",
          role: "statictext",
          label: "Filters",
          rect: { x: 16, y: 100, w: 361, h: 32 },
        },
        {
          index: 2,
          id: "apply-filters",
          role: "button",
          label: "Apply",
          rect: { x: 16, y: 760, w: 361, h: 48 },
        },
      ],
    }
    const afterSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "filter-header",
          role: "statictext",
          label: "Filters",
          rect: { x: 16, y: 100, w: 361, h: 32 },
        },
        {
          index: 2,
          id: "apply-filters",
          role: "button",
          label: "Apply",
          rect: { x: 16, y: 760, w: 361, h: 48 },
        },
        {
          index: 3,
          id: "set-chip-mh3",
          role: "button",
          label: "MH3",
          rect: { x: 16, y: 200, w: 72, h: 36 },
        },
      ],
    }

    const result = auditLayoutShift({ beforeSnapshot, afterSnapshot })
    assert.equal(result.ok, true)
    assert.equal(result.totalCls, 0)
    assert.equal(result.rootShiftCount, 0)
  })

  it("flags vertical layout shifts and deduplicates child nodes moving with a parent container", () => {
    const beforeSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "events-list",
          role: "group",
          label: "",
          rect: { x: 16, y: 140, w: 361, h: 400 },
        },
        {
          index: 2,
          parentIndex: 1,
          id: "event-row-1",
          role: "button",
          label: "FNM Draft",
          rect: { x: 16, y: 140, w: 361, h: 72 },
        },
      ],
    }
    const afterSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "events-list",
          role: "group",
          label: "",
          rect: { x: 16, y: 204, w: 361, h: 400 },
        },
        {
          index: 2,
          parentIndex: 1,
          id: "event-row-1",
          role: "button",
          label: "FNM Draft",
          rect: { x: 16, y: 204, w: 361, h: 72 },
        },
      ],
    }

    const result = auditLayoutShift({ beforeSnapshot, afterSnapshot })
    assert.equal(result.ok, false)
    assert.equal(result.rootShiftCount, 1)
    assert.equal(result.shifts[0].id, "events-list")
    assert.equal(result.shifts[0].dy, 64)
    assert.equal(result.shifts[0].inherited, false)
    assert.equal(result.shifts[1].id, "event-row-1")
    assert.equal(result.shifts[1].inherited, true)
    assert.ok(result.totalCls > 0)
    const expected = computeLayoutShiftScore(
      { x: 16, y: 140, w: 361, h: 400 },
      { x: 16, y: 204, w: 361, h: 400 },
      { w: 393, h: 852 },
    )
    assert.equal(result.totalCls, Number(expected.cls.toFixed(4)))
  })

  it("ignores duplicate labels so list items do not falsely cross-match", () => {
    const beforeSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 0,
          id: "screen-title",
          role: "statictext",
          label: "Decks",
          rect: { x: 16, y: 40, w: 200, h: 32 },
        },
        { index: 1, role: "button", label: "Edit", rect: { x: 16, y: 100, w: 60, h: 44 } },
        { index: 2, role: "button", label: "Edit", rect: { x: 16, y: 200, w: 60, h: 44 } },
      ],
    }
    const afterSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 0,
          id: "screen-title",
          role: "statictext",
          label: "Decks",
          rect: { x: 16, y: 40, w: 200, h: 32 },
        },
        { index: 1, role: "button", label: "Edit", rect: { x: 16, y: 200, w: 60, h: 44 } },
        { index: 2, role: "button", label: "Edit", rect: { x: 16, y: 300, w: 60, h: 44 } },
      ],
    }

    const result = auditLayoutShift({ beforeSnapshot, afterSnapshot })
    assert.equal(result.matchedNodes, 1)
    assert.equal(result.inconclusive, false)
    assert.equal(result.ok, true)
  })

  it("marks comparison inconclusive and fails when zero nodes match", () => {
    const beforeSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "loading-spinner",
          role: "other",
          label: "",
          rect: { x: 180, y: 400, w: 32, h: 32 },
        },
      ],
    }
    const afterSnapshot = {
      viewport: { w: 393, h: 852 },
      nodes: [
        {
          index: 1,
          id: "events-list",
          role: "group",
          label: "",
          rect: { x: 16, y: 120, w: 361, h: 400 },
        },
      ],
    }

    const result = auditLayoutShift({ beforeSnapshot, afterSnapshot })
    assert.equal(result.matchedNodes, 0)
    assert.equal(result.inconclusive, true)
    assert.equal(result.ok, false)
  })
})
