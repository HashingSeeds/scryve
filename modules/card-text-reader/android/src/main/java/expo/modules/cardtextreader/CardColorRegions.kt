package expo.modules.cardtextreader

private const val MAX_COLOR_REGIONS = 16
private const val MAX_COLOR_REGION_CELLS = 4096

/** A named grid the app asks for. Edges may run past 0..1 to sample around the detected outline. */
internal data class ColorRegion(val key: String, val grid: EnergyGrid)

/** Reads the `colorRegions` prop, skipping regions that are malformed or past the cell budget. */
internal fun parseColorRegions(raw: List<Map<String, Any>>?): List<ColorRegion> {
  var cells = 0
  return raw.orEmpty().take(MAX_COLOR_REGIONS).mapNotNull { item ->
    fun number(name: String) = (item[name] as? Number)?.toDouble()?.takeIf(Double::isFinite)
    val key = item["key"] as? String ?: return@mapNotNull null
    val left = number("left") ?: return@mapNotNull null
    val right = number("right") ?: return@mapNotNull null
    val top = number("top") ?: return@mapNotNull null
    val bottom = number("bottom") ?: return@mapNotNull null
    val cols = number("cols") ?: return@mapNotNull null
    val rows = number("rows") ?: return@mapNotNull null
    if (
      minOf(left, top) < -1.0 || maxOf(right, bottom) > 2.0 || left >= right || top >= bottom ||
      cols !in 1.0..64.0 || rows !in 1.0..64.0 ||
      cells + cols.toInt() * rows.toInt() > MAX_COLOR_REGION_CELLS
    ) {
      return@mapNotNull null
    }
    cells += cols.toInt() * rows.toInt()
    val subsamples = (number("subsamples") ?: 2.0).coerceIn(1.0, 5.0).toInt()
    ColorRegion(key, EnergyGrid(left, right, top, bottom, cols.toInt(), rows.toInt(), subsamples))
  }
}

/** Each region's box-averaged YCbCr cells as hex, by key. The app decides what they mean. */
internal fun colorRegionCells(
  regions: List<ColorRegion>,
  corners: List<Point>,
  pixels: EnergyPixels,
): Map<String, String> = regions.associate { it.key to energyColorGridHex(it.grid, corners, pixels) }
