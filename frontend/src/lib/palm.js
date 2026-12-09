// Hand-print placement for the scanner. The print itself is an image mask
// (src/assets/hand-print.png, made from scripts/hand-print-source.png by
// scripts/make-hand-mask.py); this file says where it sits in the inner scanner
// circle and where its fingertips are, for the fingertip glows (ScanHud.vue) and
// the "lit" state (ScannerView.vue).

// Size of hand-print.png in px (the script prints it).
export const IMG_W = 1000
export const IMG_H = 1181

// Fingertip pad centres in hand-print.png px (right hand, thumb on the left).
// Re-measure these if the source picture changes.
const TIP_POINTS = [
  { id: 'thumb', x: 108, y: 636 },
  { id: 'index', x: 337, y: 160 },
  { id: 'middle', x: 516, y: 95 },
  { id: 'ring', x: 693, y: 155 },
  { id: 'pinky', x: 925, y: 345 },
]

// Inner scanner circle (px) and where the print sits inside it.
export const INNER = 612
const WIDTH = 494
const NUDGE_X = 0 // shift right if the hand isn't centred in its image
const HEIGHT = Math.round((WIDTH * IMG_H) / IMG_W)
export const PRINT_BOX = { left: Math.round((INNER - WIDTH) / 2) + NUDGE_X, top: 30, width: WIDTH, height: HEIGHT }

// Fingertip positions inside the inner circle, and the scan progress (0–1)
// at which the beam (moving bottom → top) reaches each one.
export const TIPS = TIP_POINTS.map((t) => {
  const x = PRINT_BOX.left + (t.x * PRINT_BOX.width) / IMG_W
  const y = PRINT_BOX.top + (t.y * PRINT_BOX.height) / IMG_H
  return { id: t.id, x, y, p: 1 - y / INNER }
})

// Small deterministic random generator (used by the circuit backdrop).
export function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
