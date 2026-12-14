import { zlibSync } from "fflate"

import { extractPdfText, extractPdfTextSliced } from "./pdfText"
import { runInSlices } from "./slices"

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function streamObj(num: number, dictEntries: string, body: Uint8Array): Uint8Array {
  return concat(
    ascii(`${num} 0 obj\n<< ${dictEntries} /Length ${body.length} >>\nstream\n`),
    body,
    ascii("\nendstream\nendobj\n"),
  )
}

function buildPdf(objects: Uint8Array[]): Uint8Array {
  return concat(ascii("%PDF-1.7\n"), ...objects, ascii("%%EOF\n"))
}

describe("extractPdfText", () => {
  it("extracts text from FlateDecode streams, skips Artifact footers, and keeps line order", async () => {
    const content = [
      "/Artifact <</Subtype/Footer>> BDC BT /F1 10 Tf 1 0 0 1 500 40 Tm [(1)] TJ ET EMC",
      "BT /F1 10.5 Tf 1 0 0 1 72 720 Tm [(1. )-20(Game Overview)] TJ ET",
      "BT /F1 10.5 Tf 1 0 0 1 72 700 Tm [(1-2-1-1-1.) -220 (When you have 0 Life)] TJ ET",
    ].join("\n")

    const pdf = buildPdf([
      ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      ascii(
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
      ),
      ascii("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"),
      streamObj(5, "/Filter /FlateDecode", zlibSync(ascii(content))),
    ])

    const expected = "1. Game Overview\n1-2-1-1-1. When you have 0 Life"
    expect(extractPdfText(pdf)).toBe(expected)
    expect(await runInSlices(extractPdfTextSliced(pdf))).toBe(expected)
  })

  it("decodes 2-byte CID hex strings using ToUnicode CMap and compressed ObjStm", () => {
    const cmap = [
      "begincmap",
      "1 begincodespacerange",
      "<0000> <FFFF>",
      "endcodespacerange",
      "1 beginbfrange",
      "<0001> <0003> <0041>",
      "endbfrange",
      "1 beginbfchar",
      "<0010> <3010>",
      "<0011> <3011>",
      "endbfchar",
      "endcmap",
    ].join("\n")

    const content = "BT /F1 10 Tf 1 0 0 1 72 720 Tm <00100001000200030011> Tj ET"
    const obj3 =
      "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>"
    const obj4 = "<< /Type /Font /Subtype /Type0 /ToUnicode 5 0 R >>"
    const header = `3 0 4 ${obj3.length + 1} `
    const objStmBody = ascii(`${header}${obj3} ${obj4}`)

    const pdf = buildPdf([
      ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      streamObj(5, "/Filter /FlateDecode", zlibSync(ascii(cmap))),
      streamObj(6, "/Filter /FlateDecode", zlibSync(ascii(content))),
      streamObj(
        7,
        `/Type /ObjStm /N 2 /First ${header.length} /Filter /FlateDecode`,
        zlibSync(objStmBody),
      ),
    ])

    expect(extractPdfText(pdf)).toBe("【ABC】")
  })

  it("rejects non-PDF input", () => {
    expect(() => extractPdfText(ascii("<html>not a pdf</html>"))).toThrow(/not a PDF/i)
  })

  it("indexes object headers separated by arbitrary PDF whitespace", () => {
    const content = "BT /F1 10 Tf 1 0 0 1 72 720 Tm (Whitespace OK) Tj ET"
    const compressed = zlibSync(ascii(content))
    const pdf = buildPdf([
      ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      ascii("2  0\tobj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      ascii(
        "3\n0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
      ),
      ascii("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"),
      concat(
        ascii(`5  0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`),
        compressed,
        ascii("\nendstream\nendobj\n"),
      ),
    ])

    expect(extractPdfText(pdf)).toBe("Whitespace OK")
  })

  it("throws when a page content stream cannot be decoded", () => {
    const pdf = buildPdf([
      ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      ascii("3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n"),
      streamObj(4, "/Filter /ASCII85Decode", ascii("not-flate")),
    ])

    expect(() => extractPdfText(pdf)).toThrow(/cannot be decoded/i)
  })

  it("derives line grouping tolerance from the spans on the line rather than the final font size", () => {
    const content = [
      "BT /F1 10 Tf 1 0 0 1 72 720 Tm (1-1-1. First rule) Tj ET",
      "BT /F1 10 Tf 1 0 0 1 72 708 Tm (1-1-2. Second rule) Tj ET",
      "BT /F1 60 Tf 1 0 0 1 72 600 Tm (BIG TITLE) Tj ET",
    ].join("\n")

    const pdf = buildPdf([
      ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      ascii("3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n"),
      streamObj(4, "/Filter /FlateDecode", zlibSync(ascii(content))),
    ])

    expect(extractPdfText(pdf)).toBe("1-1-1. First rule\n1-1-2. Second rule\nBIG TITLE")
  })
})
