<script setup>
// Circuit-board backdrop. Lines run from the sides into the scanner ring, with
// light pulses travelling along them (faster while scanning). Defaults fit the
// 1080 x 1920 scanner stage; the display's live mirror passes its own layout.
import { seeded } from '../../lib/palm'

const props = defineProps({
  active: { type: Boolean, default: false },
  width: { type: Number, default: 1080 },
  height: { type: Number, default: 1920 },
  centre: { type: Object, default: () => ({ x: 540, y: 1000 }) }, // scanner ring centre
  // Which side bundles to draw (-1 = left, 1 = right), and the x where they
  // start (default: the stage edges).
  sides: { type: Array, default: () => [-1, 1] },
  left: { type: Number, default: 0 },
  right: { type: Number, default: null },
  // How far the bundle lines run up and down (px per line).
  runStep: { type: Number, default: 80 },
  // Faint corner traces: [fromLeft, yMin, yMax, count, maxReach].
  corners: {
    type: Array,
    default: () => [
      // Top: between the header and the title, and between the title and the scanner.
      [true, 150, 205, 2], [false, 150, 205, 2], [true, 440, 530, 3], [false, 440, 530, 3],
      // Bottom: around the readout and footer.
      [true, 1560, 1800, 4, 260], [false, 1560, 1800, 4, 260],
    ],
  },
  particles: { type: Number, default: 30 },
})

const W = props.width
const H = props.height
const C = props.centre
const R = 424 // where lines meet the ring's side connectors
const rand = seeded(42)

// Side bundles: nested L-shaped traces hugging the ring, plus a straight centre line.
const bundles = []
const nodes = []
for (const side of props.sides) {
  const edge = side < 0 ? props.left : (props.right ?? W)
  const X = (x) => (side < 0 ? edge + x : edge - x) // mirror for the right side
  const atStageEdge = side < 0 ? edge <= 0 : edge >= W
  for (let i = -4; i <= 4; i++) {
    const dy = i * 44
    const y = C.y + dy
    const sx = C.x + side * Math.sqrt(R * R - dy * dy)
    if (i === 0) {
      const x0 = X(atStageEdge ? -60 : 0)
      bundles.push({ d: `M ${x0} ${y} H ${sx}`, pts: [[x0, y], [sx, y]] })
      nodes.push({ x: X(46), y, r: 9 }, { x: X(74), y, r: 9 })
      continue
    }
    const k = Math.abs(i)
    const dir = Math.sign(i)
    const xv = 6 + k * 12 // vertical run, inner lines closer to the ring
    const xb = xv + 34
    const end = y + dir * (34 + 110 + (5 - k) * props.runStep)
    // Drawn from the far end towards the ring, so pulses flow into the scanner.
    bundles.push({
      d: `M ${X(xv)} ${end} V ${y + dir * 34} L ${X(xb)} ${y} H ${sx}`,
      pts: [[X(xv), end], [X(xv), y + dir * 34], [X(xb), y], [sx, y]],
    })
    nodes.push({ x: X(xv), y: end, r: 6 })
  }
}

// Faint decorative traces in the four corners.
const traces = []
function corner(fromLeft, yMin, yMax, count, maxReach = 300) {
  for (let n = 0; n < count; n++) {
    const sgn = fromLeft ? 1 : -1
    const x0 = fromLeft ? -20 : W + 20
    let x = x0
    let y = yMin + rand() * (yMax - yMin)
    let d = `M ${x} ${y}`
    const steps = 2 + Math.floor(rand() * 3)
    for (let s = 0; s < steps; s++) {
      if (Math.abs(x - x0) > maxReach) break
      x += sgn * (40 + rand() * 80)
      d += ` H ${x}`
      if (s < steps - 1 && Math.abs(x - x0) < maxReach) {
        const dd = (rand() < 0.5 ? -1 : 1) * (14 + rand() * 30)
        x += sgn * Math.abs(dd)
        y += dd
        d += ` L ${x} ${y}`
      }
    }
    traces.push(d)
    nodes.push({ x, y, r: 4 + rand() * 3, faint: true })
  }
}
for (const c of props.corners) corner(...c)

// Pulses: one per bundle line, random speed and start offset. Each pulse is a
// small dash moved along its line's straight segments with transform keyframes,
// which the GPU runs on its own. (Animating SVG stroke dashes, as before, made
// the whole screen repaint every frame, which lagged on the Sunmi.)
const PULSE_H = 3.5
function pulseKeyframes(pts, w) {
  const segs = []
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[i + 1]
    const len = Math.hypot(x2 - x1, y2 - y1)
    let ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
    if (segs.length) { // turn the short way round at corners
      const prev = segs[segs.length - 1].ang
      while (ang - prev > 180) ang -= 360
      while (ang - prev < -180) ang += 360
    }
    segs.push({ x1, y1, x2, y2, len, ang })
    total += len
  }
  const at = (x, y, ang) => `translate(${(x - w / 2).toFixed(1)}px, ${(y - PULSE_H / 2).toFixed(1)}px) rotate(${ang.toFixed(1)}deg)`
  const frames = []
  let d = 0
  segs.forEach((sg, i) => {
    // Corner: turn to the next segment's direction straight away.
    frames.push({ offset: i === 0 ? 0 : Math.min(1, d / total + 0.0005), transform: at(sg.x1, sg.y1, sg.ang) })
    d += sg.len
    frames.push({ offset: i === segs.length - 1 ? 1 : d / total, transform: at(sg.x2, sg.y2, sg.ang) })
  })
  return frames
}
// Fade in as it leaves the far end, fade out as it reaches the scanner ring.
const PULSE_FADE = [
  { offset: 0, opacity: 0 },
  { offset: 0.03, opacity: 1 },
  { offset: 0.96, opacity: 1 },
  { offset: 1, opacity: 0 },
]
const pulses = bundles.map((b) => {
  const length = b.pts.slice(1).reduce((s, [x, y], i) => s + Math.hypot(x - b.pts[i][0], y - b.pts[i][1]), 0)
  const w = length * 0.046 + PULSE_H // same length as the old 46/1000 stroke dash, round ends
  const dur = Number((3 + rand() * 2.5).toFixed(2))
  const delay = Number((-rand() * 5).toFixed(2))
  const fastDur = Number((1.1 + rand() * 0.7).toFixed(2))
  const frames = pulseKeyframes(b.pts, w)
  const timing = (s) => ({ duration: s * 1000, delay: delay * 1000, iterations: Infinity, easing: 'linear' })
  return { width: `${w.toFixed(1)}px`, frames, timing: timing(dur), fastTiming: timing(fastDur) }
})

// v-pulse: start a pulse's motion and fade when its element is added.
const vPulse = {
  mounted(el, { value }) {
    el.animate(value.frames, value.timing)
    el.animate(PULSE_FADE, value.timing)
  },
}

// Twinkling particles.
const particles = Array.from({ length: props.particles }, () => ({
  x: rand() * W,
  y: 120 + rand() * (H - 200),
  size: 3 + rand() * 5,
  dur: `${(2.4 + rand() * 3).toFixed(2)}s`,
  delay: `${(-rand() * 5).toFixed(2)}s`,
  gold: rand() < 0.18,
}))
</script>

<template>
  <div class="backdrop" :class="{ active }" aria-hidden="true">
    <!-- Static traces: drawn once. -->
    <svg class="layer" :viewBox="`0 0 ${W} ${H}`">
      <g class="faint"><path v-for="(d, i) in traces" :key="i" :d="d" /></g>
      <g class="bundle"><path v-for="(b, i) in bundles" :key="i" :d="b.d" /></g>
      <g class="nodes">
        <circle
          v-for="(n, i) in nodes" :key="i" :cx="n.x" :cy="n.y" :r="n.r"
          :class="{ faint: n.faint }"
        />
      </g>
    </svg>

    <!-- Light pulses travelling into the scanner. -->
    <div class="pulses">
      <i
        v-for="(p, i) in pulses" :key="i" class="pulse"
        :style="{ width: p.width }" v-pulse="{ frames: p.frames, timing: p.timing }"
      ></i>
    </div>
    <!-- Faster pulses only while scanning (not in the page otherwise, so they cost nothing). -->
    <Transition name="fast">
      <div v-if="active" class="pulses fast">
        <i
          v-for="(p, i) in pulses" :key="i" class="pulse"
          :style="{ width: p.width }" v-pulse="{ frames: p.frames, timing: p.fastTiming }"
        ></i>
      </div>
    </Transition>

    <i
      v-for="(p, i) in particles" :key="i" class="particle" :class="{ gold: p.gold }"
      :style="{
        left: `${p.x}px`, top: `${p.y}px`, width: `${p.size}px`, height: `${p.size}px`,
        animationDuration: p.dur, animationDelay: p.delay,
      }"
    ></i>
  </div>
</template>

<style scoped>
.backdrop { position: absolute; inset: 0; pointer-events: none; }
.layer { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
path, circle { fill: none; }

.bundle path { stroke: #008990; stroke-width: 3; stroke-opacity: 0.75; stroke-linejoin: round; }
.faint path { stroke: #07bcca; stroke-width: 2; stroke-opacity: 0.16; stroke-linejoin: round; }
.nodes circle { stroke: #07bcca; stroke-width: 3; fill: #021a1d; }
.nodes circle.faint { stroke-opacity: 0.3; stroke-width: 2; }

.pulses { position: absolute; inset: 0; }
/* A rounded dash (3.5 px core) with a soft 12 px band around it, as the old strokes. */
.pulse {
  position: absolute;
  left: 0;
  top: 0;
  height: 3.5px;
  border-radius: 2px;
  background: #b9fff0;
  box-shadow: 0 0 0 4.25px rgba(79, 245, 200, 0.25);
  opacity: 0;
  will-change: transform, opacity;
}
/* The fast set (no glow) fades in while scanning. */
.pulses.fast .pulse { box-shadow: none; }
.fast-enter-active, .fast-leave-active { transition: opacity 0.4s; }
.fast-enter-from, .fast-leave-to { opacity: 0; }

.particle {
  position: absolute;
  border-radius: 50%;
  background: #4ff5c8;
  box-shadow: 0 0 10px 2px rgba(79, 245, 200, 0.7);
  opacity: 0;
  will-change: opacity, transform;
  animation: twinkle ease-in-out infinite;
}
.particle.gold { background: #ffe9a6; box-shadow: 0 0 10px 2px rgba(255, 233, 166, 0.7); }


@keyframes twinkle {
  0%, 100% { opacity: 0; transform: scale(0.5); }
  50% { opacity: 0.9; transform: scale(1); }
}
</style>
