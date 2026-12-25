import {
  PLAYER_COLOR_CHOICES,
  PLAYER_MARK_SHAPES,
  type PlayerMarkShape,
  type ProMarkShape,
} from "../../../convex/lib/appearance"

export type SiteMarkShape = Exclude<PlayerMarkShape, ProMarkShape>

export function seatColor(seat: number): string {
  return PLAYER_COLOR_CHOICES[seat % PLAYER_COLOR_CHOICES.length] ?? PLAYER_COLOR_CHOICES[0]
}

export function seatShape(seat: number): SiteMarkShape {
  return PLAYER_MARK_SHAPES[seat % PLAYER_MARK_SHAPES.length] ?? PLAYER_MARK_SHAPES[0]
}

const SITE_LEAF =
  "M22 7.5C29.5 12 33.5 18.5 32.8 25.2 32.2 30.6 27.8 33.6 22.9 33.6V36.5A.9.9 0 0 1 21.1 36.5V33.6C16.2 33.6 11.8 30.6 11.2 25.2 10.5 18.5 14.5 12 22 7.5Z"

// The app's mark shapes (src/components/PlayerMark.tsx), drawn on a 44 unit box. "heart" draws a leaf and "triangle" a rosette, as in the app.
const APP_MARK_SHAPES: Record<SiteMarkShape, string> = {
  circle: '<circle cx="22" cy="22" r="12"/>',
  triangle:
    '<path d="M25.4 11.54A3.7 3.7 0 0 1 30.9 15.53 3.7 3.7 0 0 1 33 22 3.7 3.7 0 0 1 30.9 28.47 3.7 3.7 0 0 1 25.4 32.46 3.7 3.7 0 0 1 18.6 32.46 3.7 3.7 0 0 1 13.1 28.47 3.7 3.7 0 0 1 11 22 3.7 3.7 0 0 1 13.1 15.53 3.7 3.7 0 0 1 18.6 11.54 3.7 3.7 0 0 1 25.4 11.54Z"/>',
  square: '<rect x="11" y="11" width="22" height="22" rx="3"/>',
  diamond:
    '<path d="M20.23 9.77a2.5 2.5 0 0 1 3.54 0l10.46 10.46a2.5 2.5 0 0 1 0 3.54L23.77 34.23a2.5 2.5 0 0 1-3.54 0L9.77 23.77a2.5 2.5 0 0 1 0-3.54Z"/>',
  star: '<path d="M20.61 9.37a1.5 1.5 0 0 1 2.78 0l2.84 6.91a1 1 0 0 0 .85.62l7.45.57a1.5 1.5 0 0 1 .86 2.64l-5.69 4.84a1 1 0 0 0-.33 1l1.76 7.26a1.5 1.5 0 0 1-2.24 1.63l-6.37-3.92a1 1 0 0 0-1.04 0l-6.37 3.92a1.5 1.5 0 0 1-2.24-1.63l1.76-7.26a1 1 0 0 0-.33-1l-5.69-4.84a1.5 1.5 0 0 1 .86-2.64l7.45-.57a1 1 0 0 0 .85-.62Z"/>',
  hexagon:
    '<path d="M20.75 8.72a2.5 2.5 0 0 1 2.5 0l9.62 5.56a2.5 2.5 0 0 1 1.25 2.16v11.12a2.5 2.5 0 0 1-1.25 2.16l-9.62 5.56a2.5 2.5 0 0 1-2.5 0l-9.62-5.56a2.5 2.5 0 0 1-1.25-2.16V16.44a2.5 2.5 0 0 1 1.25-2.16Z"/>',
  plus: '<path d="M17 10.5A2.5 2.5 0 0 1 19.5 8h5a2.5 2.5 0 0 1 2.5 2.5V16a1 1 0 0 0 1 1h5.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5H28a1 1 0 0 0-1 1v5.5a2.5 2.5 0 0 1-2.5 2.5h-5a2.5 2.5 0 0 1-2.5-2.5V28a1 1 0 0 0-1-1h-5.5A2.5 2.5 0 0 1 8 24.5v-5a2.5 2.5 0 0 1 2.5-2.5H16a1 1 0 0 0 1-1Z"/>',
  shield:
    '<path d="M21.04 8.4a2.5 2.5 0 0 1 1.92 0l9.5 3.96A2.5 2.5 0 0 1 34 14.67V23c0 6-5 10-12 14-7-4-12-8-12-14v-8.33a2.5 2.5 0 0 1 1.54-2.31Z"/>',
  heart: `<path fill-rule="evenodd" d="${SITE_LEAF}M21.2 13.5h1.6v18.5h-1.6Z"/>`,
  moon: '<path d="M20.91 9.05A13 13 0 1 0 34.33 26.12 11 11 0 0 1 20.91 9.05Z"/>',
  ring: '<path fill-rule="evenodd" d="M34.5 22A12.5 12.5 0 1 1 9.5 22 12.5 12.5 0 1 1 34.5 22ZM27.5 22A5.5 5.5 0 1 0 16.5 22 5.5 5.5 0 1 0 27.5 22Z"/>',
  banner:
    '<path d="M10 8.5H34A1.5 1.5 0 0 1 34 11.5H10A1.5 1.5 0 0 1 10 8.5ZM12.5 11H31.5V35.5L22 29.5 12.5 35.5Z"/>',
  quatrefoil:
    '<path d="M28.6 14.6A6.6 6.6 0 1 1 15.4 14.6 6.6 6.6 0 1 1 28.6 14.6ZM36 22A6.6 6.6 0 1 1 22.8 22 6.6 6.6 0 1 1 36 22ZM28.6 29.4A6.6 6.6 0 1 1 15.4 29.4 6.6 6.6 0 1 1 28.6 29.4ZM21.2 22A6.6 6.6 0 1 1 8 22 6.6 6.6 0 1 1 21.2 22ZM15 15H29V29H15Z"/>',
  // Tabler's filled meeple and hourglass (MIT); its notice is in Tabler-MIT.txt.
  meeple:
    '<path transform="matrix(1.35 0 0 1.35 5.8 6.5)" d="M12 2c2.486 0 3.713 1.766 3.955 4.1l.01 .124l.129 .036c3.17 .928 5.754 2.487 5.9 4.556l.006 .184c0 1.427 -1.297 2.322 -2.871 2.733l-.201 .049l.026 .03c.244 .276 .532 .603 .7 .797l.057 .066c.49 .573 .884 1.073 1.216 1.56c.69 1.01 1.073 1.904 1.073 2.765a2 2 0 0 1 -2 2h-5c-1.043 0 -1.344 -.453 -2.394 -2.553c-.29 -.58 -.448 -.882 -.593 -1.118l-.013 -.022l-.013 .022c-.129 .21 -.268 .472 -.5 .935l-.093 .183c-1.05 2.1 -1.351 2.553 -2.394 2.553h-5a2 2 0 0 1 -2 -2c0 -.86 .384 -1.755 1.073 -2.765a18 18 0 0 1 1.216 -1.56c.152 -.178 .482 -.553 .757 -.863l.025 -.03l-.2 -.049c-1.506 -.393 -2.758 -1.23 -2.864 -2.55l-.007 -.183c0 -2.16 2.643 -3.785 5.906 -4.74l.128 -.036l.011 -.124c.235 -2.26 1.394 -3.99 3.726 -4.095z"/>',
  hourglass:
    '<path transform="matrix(1.35 0 0 1.35 5.8 5.8)" d="M17 2a2 2 0 0 1 1.995 1.85l.005 .15v2a6.996 6.996 0 0 1 -3.393 6a6.994 6.994 0 0 1 3.388 5.728l.005 .272v2a2 2 0 0 1 -1.85 1.995l-.15 .005h-10a2 2 0 0 1 -1.995 -1.85l-.005 -.15v-2a6.996 6.996 0 0 1 3.393 -6a6.994 6.994 0 0 1 -3.388 -5.728l-.005 -.272v-2a2 2 0 0 1 1.85 -1.995l.15 -.005h10z"/>',
}

// The sword covers the leaf's rib, as the app's solid marks do.
const SWORD_MARK_SHAPES: Partial<Record<SiteMarkShape, string>> = {
  heart: `<path d="${SITE_LEAF}"/>`,
  ring: '<circle cx="22" cy="22" r="12.5"/>',
}

// Each shape's drawn edges on its 44 unit box (PlayerMark's MARK_ART_BOUNDS).
const MARK_ART_BOUNDS: Record<
  SiteMarkShape,
  { top: number; bottom: number; left: number; right: number }
> = {
  circle: { top: 10, bottom: 34, left: 10, right: 34 },
  triangle: { top: 9.3, bottom: 34.7, left: 9.74, right: 34.26 },
  square: { top: 11, bottom: 33, left: 11, right: 33 },
  diamond: { top: 9.04, bottom: 34.96, left: 9.04, right: 34.96 },
  star: { top: 8.43, bottom: 35.06, left: 8.08, right: 35.92 },
  hexagon: { top: 8.39, bottom: 35.61, left: 9.88, right: 34.12 },
  plus: { top: 8, bottom: 36, left: 8, right: 36 },
  shield: { top: 8.21, bottom: 37, left: 10, right: 34 },
  heart: { top: 7.5, bottom: 37.4, left: 11.12, right: 32.88 },
  moon: { top: 9.05, bottom: 35, left: 9, right: 34.33 },
  ring: { top: 9.5, bottom: 34.5, left: 9.5, right: 34.5 },
  banner: { top: 8.5, bottom: 35.5, left: 8.5, right: 35.5 },
  quatrefoil: { top: 8, bottom: 36, left: 8, right: 36 },
  meeple: { top: 9.2, bottom: 34.85, left: 8.5, right: 35.5 },
  hourglass: { top: 8.5, bottom: 35.5, left: 12.55, right: 31.45 },
}

// Where the sword sits inside each shape (PlayerMark's SWORD_INSET_THAT_FITS_SHAPE).
const SWORD_INSETS: Record<SiteMarkShape, { centerY: number; size: number }> = {
  circle: { centerY: 22, size: 14 },
  square: { centerY: 22, size: 15 },
  diamond: { centerY: 22, size: 14 },
  hexagon: { centerY: 22, size: 16 },
  triangle: { centerY: 22, size: 15 },
  star: { centerY: 23, size: 12 },
  plus: { centerY: 22, size: 12 },
  shield: { centerY: 21.5, size: 15 },
  heart: { centerY: 21.5, size: 14 },
  moon: { centerY: 25, size: 10 },
  ring: { centerY: 22, size: 14 },
  banner: { centerY: 20.5, size: 14 },
  quatrefoil: { centerY: 22, size: 15 },
  meeple: { centerY: 21.7, size: 14 },
  hourglass: { centerY: 22, size: 14 },
}

// The sword glyph from src/components/Sword.tsx, on a 24 unit box.
const SWORD_PATHS =
  '<path d="M12 2.5 14.1 6.4V14.4H9.9V6.4z"/><rect x="6.8" y="14.6" width="10.4" height="1.9" rx="0.9"/><rect x="11.05" y="16.9" width="1.9" height="4.6" rx="0.9"/>'

// A player's mark, with the sword cut into it in the `sword` color when it can deal commander damage.
function markArt(shape: SiteMarkShape, fill: string, sword?: string): string {
  if (!sword) return `<g fill="${fill}">${APP_MARK_SHAPES[shape]}</g>`
  const { centerY, size } = SWORD_INSETS[shape]
  const art = SWORD_MARK_SHAPES[shape] ?? APP_MARK_SHAPES[shape]
  return `<g fill="${fill}">${art}</g><g class="cmd-sword" fill="${sword}" transform="translate(${22 - size / 2} ${centerY - size / 2}) scale(${size / 24})">${SWORD_PATHS}</g>`
}

// A mark in the app's square box, whose art fills about 55% of it.
export function markSvg(shape: SiteMarkShape, fill: string, sword?: string): string {
  return `<svg viewBox="0 0 44 44" aria-hidden="true">${markArt(shape, fill, sword)}</svg>`
}

// A mark cropped to its drawn edges, so the shape itself, not its box, lines up with what sits
// beside it (SeatIdentity's seatMarkArt). Its width follows the shape.
export function croppedMarkSvg(shape: SiteMarkShape, fill: string, sword?: string): string {
  const { top, bottom, left, right } = MARK_ART_BOUNDS[shape]
  const width = (right - left).toFixed(2)
  const height = (bottom - top).toFixed(2)
  return `<svg viewBox="${left} ${top} ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${markArt(shape, fill, sword)}</svg>`
}

// The sword on its own, edged faintly so it shows on a seat of its own color.
export function swordSvg(color: string, outline: string): string {
  return `<svg viewBox="0 0 24 24" fill="${color}" aria-hidden="true"><g fill="none" stroke="${outline}" stroke-width="1.8" stroke-linejoin="round" opacity="0.4">${SWORD_PATHS}</g>${SWORD_PATHS}</svg>`
}
