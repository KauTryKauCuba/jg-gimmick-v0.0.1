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
      bundles.push({ d: `M ${X(atStageEdge ? -60 : 0)} ${y} H ${sx}`, len: 1 })
      nodes.push({ x: X(46), y, r: 9 }, { x: X(74), y, r: 9 })
      continue
    }
    const k = Math.abs(i)
    const dir = Math.sign(i)
    const xv = 6 + k * 12 // vertical run, inner lines closer to the ring
    const xb = xv + 34
    const end = y + dir * (34 + 110 + (5 - k) * props.runStep)
    // Drawn from the far end towards the ring, so pulses flow into the scanner.
    bundles.push({ d: `M ${X(xv)} ${end} V ${y + dir * 34} L ${X(xb)} ${y} H ${sx}` })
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

// Pulses: one per bundle line, random speed and start offset.
const pulses = bundles.map((b) => ({
  d: b.d,
  dur: `${(3 + rand() * 2.5).toFixed(2)}s`,
  delay: `${(-rand() * 5).toFixed(2)}s`,
  fastDur: `${(1.1 + rand() * 0.7).toFixed(2)}s`,
}))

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
    <svg class="layer" :viewBox="`0 0 ${W} ${H}`">
      <g class="pulses">
        <g v-for="(p, i) in pulses" :key="i">
          <path class="pulse-glow" :d="p.d" pathLength="1000" :style="{ animationDuration: p.dur, animationDelay: p.delay }" />
          <path class="pulse" :d="p.d" pathLength="1000" :style="{ animationDuration: p.dur, animationDelay: p.delay }" />
        </g>
      </g>
      <g class="pulses fast">
        <path
          v-for="(p, i) in pulses" :key="i" class="pulse" :d="p.d" pathLength="1000"
          :style="{ animationDuration: p.fastDur, animationDelay: p.delay }"
        />
      </g>
    </svg>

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

.pulse, .pulse-glow {
  stroke-dasharray: 46 2000;
  stroke-dashoffset: 46;
  stroke-linecap: round;
  animation-name: travel;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
.pulse { stroke: #b9fff0; stroke-width: 3.5; }
.pulse-glow { stroke: #4ff5c8; stroke-width: 12; stroke-opacity: 0.25; }
.pulses.fast { opacity: 0; transition: opacity 0.4s; }
.active .pulses.fast { opacity: 1; }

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

@keyframes travel { to { stroke-dashoffset: -1000; } }
@keyframes twinkle {
  0%, 100% { opacity: 0; transform: scale(0.5); }
  50% { opacity: 0.9; transform: scale(1); }
}
</style>
