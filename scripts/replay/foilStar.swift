import CoreGraphics
import Foundation
import Vision

// Port of the foil-star check in modules/card-text-reader/ios/CardTextCameraView.swift.
//
// The camera samples a landscape buffer read with orientation .right; replay samples an upright
// gray image. Only the pixel lookup differs: the sampling and blob test below are a verbatim copy,
// and test/config/replayParity.test.ts fails when the two drift.

let defaultFoilLanguages = [
  "EN", "JA", "JP", "FR", "DE", "IT", "ES", "PT", "KO", "RU",
  "ZHS", "ZHT", "PH", "QYA", "GRC", "LA", "SA", "HE",
]
let baseIgnoredSetTokens: Set<String> = [
  "TM", "WOTC", "LLC", "INC", "USA", "CBS", "THE", "AND", "FOR", "ALL",
]

struct FoilMatcher {
  let regex: NSRegularExpression?
  let ignoredTokens: Set<String>

  static func make(languages: [String]) -> FoilMatcher {
    var unique: Set<String> = []
    for raw in languages {
      let code = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      let validLength = code.count >= 2 && code.count <= 4
      let validChars = code.allSatisfy { ch in ch.isASCII && (ch.isUppercase || ch.isNumber) }
      if validLength && validChars {
        unique.insert(code)
      }
    }
    let cleaned = unique.sorted { a, b in
      a.count != b.count ? a.count > b.count : a < b
    }
    let codes = cleaned.isEmpty ? defaultFoilLanguages : cleaned
    let alternation = codes.joined(separator: "|")
    let pattern = "\\b([A-Z0-9]{3,5})(\\s*[^A-Z0-9\\s]?\\s*)(\(alternation))(?:\\b|(?=[A-Z]))"
    return FoilMatcher(
      regex: try? NSRegularExpression(pattern: pattern),
      ignoredTokens: baseIgnoredSetTokens.union(codes)
    )
  }
}

typealias GrayImage = (bytes: [UInt8], width: Int, height: Int)

func detectFoilStar(
  _ gray: GrayImage,
  region: CGRect,
  candidate: VNRecognizedText,
  accurate: Bool,
  foilMatcher: FoilMatcher
) -> Bool {
  let text = candidate.string
  guard let regex = foilMatcher.regex else { return false }
  let nsRange = NSRange(text.startIndex..<text.endIndex, in: text)
  guard
    let match = regex.firstMatch(in: text, range: nsRange),
    let setRange = Range(match.range(at: 1), in: text),
    let sepRange = Range(match.range(at: 2), in: text),
    let langRange = Range(match.range(at: 3), in: text),
    !foilMatcher.ignoredTokens.contains(String(text[setRange])),
    let setRel = try? candidate.boundingBox(for: setRange)?.boundingBox,
    let langRel = try? candidate.boundingBox(for: langRange)?.boundingBox
  else { return false }

  // why: in replay, a separator only the pixels called a star was a nonfoil dot about twice as often
  // as a real star, so Vision must read the star itself and the pixels only veto misreads.
  let sep = text[sepRange]
  guard accurate, sep.contains("*") || sep.contains("★") || sep.contains("☆") else { return false }

  let toFull: (CGRect) -> CGRect = { r in
    CGRect(
      x: region.minX + r.minX * region.width,
      y: region.minY + r.minY * region.height,
      width: r.width * region.width,
      height: r.height * region.height
    )
  }
  let setBox = toFull(setRel)
  let langBox = toFull(langRel)
  guard langBox.minX > setBox.maxX else { return false }

  // why: the camera's landscape buffer is the upright image turned on its side, so its width is
  // the upright height. Naming them as the camera does keeps the copied block below verbatim.
  let bufW = gray.height
  let bufH = gray.width
  let capH = Double(setBox.height) * Double(bufW)
  guard capH >= 12.0 else { return false }

  func lumaAt(vx: CGFloat, vy: CGFloat) -> Int {
    let ux = max(0, min(gray.width - 1, Int((vx * CGFloat(gray.width - 1)).rounded())))
    let uy = max(0, min(gray.height - 1, Int(((1 - vy) * CGFloat(gray.height - 1)).rounded())))
    return Int(gray.bytes[uy * gray.width + ux])
  }

  // begin verbatim camera block
  var refSamples: [Int] = []
  let refMinX = max(0, setBox.minX - setBox.width * 0.1)
  let refMaxX = min(1, setBox.maxX + setBox.width * 0.1)
  let refMinY = max(0, setBox.minY - setBox.height * 0.25)
  let refMaxY = min(1, setBox.maxY + setBox.height * 0.25)
  let refStepsX = min(24, max(6, Int((refMaxX - refMinX) * CGFloat(bufH))))
  let refStepsY = min(16, max(6, Int((refMaxY - refMinY) * CGFloat(bufW))))
  for iy in 0..<refStepsY {
    let vy = refMinY + (refMaxY - refMinY) * CGFloat(iy) / CGFloat(max(1, refStepsY - 1))
    for ix in 0..<refStepsX {
      let vx = refMinX + (refMaxX - refMinX) * CGFloat(ix) / CGFloat(max(1, refStepsX - 1))
      refSamples.append(lumaAt(vx: vx, vy: vy))
    }
  }
  refSamples.sort()
  guard !refSamples.isEmpty else { return false }
  let bg = refSamples[refSamples.count / 6]
  let ink = refSamples[(refSamples.count * 9) / 10]
  let contrast = ink - bg
  guard contrast >= 18 else { return false }
  let thresh = bg + Int(Double(contrast) * 0.45)

  let gx0 = setBox.maxX
  let gx1 = langBox.minX
  let gy0 = max(0, min(setBox.minY, langBox.minY))
  let gy1 = min(1, max(setBox.maxY, langBox.maxY))
  let gapW = max(3, min(28, Int(((gx1 - gx0) * CGFloat(bufH)).rounded())))
  let gapH = max(3, min(28, Int(((gy1 - gy0) * CGFloat(bufW)).rounded())))
  var mask = [Bool](repeating: false, count: gapW * gapH)
  for r in 0..<gapH {
    let vy = gy1 - (gy1 - gy0) * CGFloat(r) / CGFloat(max(1, gapH - 1))
    for c in 0..<gapW {
      let vx = gx0 + (gx1 - gx0) * CGFloat(c) / CGFloat(max(1, gapW - 1))
      mask[r * gapW + c] = lumaAt(vx: vx, vy: vy) >= thresh
    }
  }

  var visited = [Bool](repeating: false, count: gapW * gapH)
  var bestDist = Double.greatestFiniteMagnitude
  var bestArea = 0
  var bestH = 0

  for r in 0..<gapH {
    for c in 0..<gapW {
      let start = r * gapW + c
      if !mask[start] || visited[start] { continue }
      var queue = [start]
      var head = 0
      visited[start] = true
      var minR = r
      var maxR = r
      var minC = c
      var maxC = c
      var area = 0
      while head < queue.count {
        let pos = queue[head]
        head += 1
        let cr = pos / gapW
        let cc = pos % gapW
        area += 1
        if cr < minR { minR = cr }
        if cr > maxR { maxR = cr }
        if cc < minC { minC = cc }
        if cc > maxC { maxC = cc }
        if cr > 0, mask[pos - gapW], !visited[pos - gapW] {
          visited[pos - gapW] = true
          queue.append(pos - gapW)
        }
        if cr + 1 < gapH, mask[pos + gapW], !visited[pos + gapW] {
          visited[pos + gapW] = true
          queue.append(pos + gapW)
        }
        if cc > 0, mask[pos - 1], !visited[pos - 1] {
          visited[pos - 1] = true
          queue.append(pos - 1)
        }
        if cc + 1 < gapW, mask[pos + 1], !visited[pos + 1] {
          visited[pos + 1] = true
          queue.append(pos + 1)
        }
      }
      if minR == 0 || maxR == gapH - 1 || minC == 0 || maxC == gapW - 1 { continue }
      let cy = Double(minR + maxR) / 2.0
      let dist = abs(cy - Double(gapH) / 2.0)
      if dist < bestDist {
        bestDist = dist
        bestArea = area
        bestH = maxR - minR + 1
      }
    }
  }

  let hasBlob = bestArea > 0
  let hRatio = hasBlob ? Double(bestH) / capH : 0.0
  let areaRatio = hasBlob ? Double(bestArea) / (capH * capH) : 0.0
  // why: a gap blob too small for a star means the `*` Vision read was a dot or glare.
  return !hasBlob || gapW <= 5 || (hRatio >= 0.30 && areaRatio >= 0.06)
  // end verbatim camera block
}
