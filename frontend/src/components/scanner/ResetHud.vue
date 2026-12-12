<script setup>
// Countdown ring for the "Resetting system" screen. Same rings and motion as
// ScanHud, so both screens look alike; the centre shows the seconds left.
import { computed } from 'vue'

const props = defineProps({
  left: { type: Number, required: true }, // seconds until reset unlocks
  total: { type: Number, required: true },
  // Each digit slides down when it changes (TV countdown before the video).
  slide: { type: Boolean, default: false },
})

const ready = computed(() => props.left <= 0)
const fraction = computed(() => (ready.value ? 1 : props.left / props.total))
const digits = computed(() => String(Math.max(props.left, 0)).padStart(2, '0').split(''))
</script>

<template>
  <div class="hud" :class="{ ready }" :style="{ '--f': fraction }">
    <!-- Static base: side connectors, track and main ring. -->
    <svg class="layer" viewBox="0 0 880 880" aria-hidden="true">
      <defs>
        <filter id="reset-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="7" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <radialGradient id="reset-disc" cx="50%" cy="50%" r="50%">
          <stop offset="0" stop-color="#0a4a4f" stop-opacity="0.55" />
          <stop offset="0.7" stop-color="#03262a" stop-opacity="0.65" />
          <stop offset="1" stop-color="#021417" stop-opacity="0.9" />
        </radialGradient>
      </defs>
      <circle cx="440" cy="440" r="344" fill="url(#reset-disc)" />
      <g class="connector">
        <circle cx="440" cy="440" r="422" pathLength="360" stroke-dasharray="44 136 44 136" stroke-dashoffset="22" transform="rotate(180 440 440)" />
      </g>
      <circle class="track" cx="440" cy="440" r="362" />
      <g filter="url(#reset-glow)">
        <circle class="main" cx="440" cy="440" r="344" />
      </g>
      <circle class="main-thin" cx="440" cy="440" r="334" />
    </svg>

    <!-- Rotating rings. -->
    <svg class="layer spin spin-a" viewBox="0 0 880 880" aria-hidden="true">
      <circle class="dotted" cx="440" cy="440" r="402" />
    </svg>
    <svg class="layer spin spin-b" viewBox="0 0 880 880" aria-hidden="true">
      <circle class="arcs" cx="440" cy="440" r="382" pathLength="360" />
      <circle class="arcs-hi" cx="440" cy="440" r="382" pathLength="360" />
    </svg>
    <svg class="layer spin spin-c" viewBox="0 0 880 880" aria-hidden="true">
      <circle class="ticks" cx="440" cy="440" r="324" pathLength="360" />
      <circle class="ticks-long" cx="440" cy="440" r="320" pathLength="360" />
    </svg>

    <!-- Main ring turns mint when reset unlocks. -->
    <svg class="layer ring-ok" viewBox="0 0 880 880" aria-hidden="true">
      <g filter="url(#reset-glow)"><circle cx="440" cy="440" r="344" /></g>
    </svg>

    <!-- Countdown arc: full at the start, empties as the seconds run out. -->
    <svg class="layer progress" viewBox="0 0 880 880" aria-hidden="true">
      <circle class="arc-glow" cx="440" cy="440" r="362" pathLength="100" transform="rotate(-90 440 440)" />
      <circle class="arc" cx="440" cy="440" r="362" pathLength="100" transform="rotate(-90 440 440)" />
    </svg>

    <div class="inner">
      <div class="grid"></div>
      <div class="radar"></div>
      <div class="ripple"></div>
      <div class="ripple late"></div>

      <div class="count">
        <div class="num" :class="{ slide }">
          <span v-for="(d, i) in digits" :key="digits.length - i" class="digit">
            <Transition name="digit" :css="slide">
              <span :key="d">{{ d }}</span>
            </Transition>
          </span>
        </div>
        <div class="label">Seconds</div>
      </div>

      <div class="check">
        <svg viewBox="0 0 160 160" aria-hidden="true">
          <circle cx="80" cy="80" r="66" />
          <path d="M50 82 l20 20 l40 -44" />
        </svg>
        <div class="label">Ready</div>
      </div>
    </div>

    <div class="flash"></div>
  </div>
</template>

<style scoped>
.hud {
  --teal: #07bcca;
  --teal-dark: #008990;
  --mint: #4ff5c8;
  position: relative;
  width: 880px;
  height: 880px;
}
.layer { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
circle { fill: none; }

/* ---- static rings (same as ScanHud) ---- */
.connector circle { stroke: var(--teal-dark); stroke-width: 8; stroke-linecap: round; }
.track { stroke: var(--teal); stroke-opacity: 0.16; stroke-width: 3; }
.main { stroke: var(--teal); stroke-width: 5; }
.main-thin { stroke: var(--teal); stroke-opacity: 0.45; stroke-width: 1.5; }

/* ---- rotating rings ---- */
.spin { will-change: transform; animation: spin linear infinite; }
.spin-a { animation-duration: 120s; }
.spin-b { animation-duration: 70s; animation-direction: reverse; }
.spin-c { animation-duration: 160s; }
.dotted { stroke: var(--teal); stroke-opacity: 0.4; stroke-width: 5; stroke-dasharray: 1.5 9; }
.arcs { stroke: var(--teal-dark); stroke-width: 12; stroke-dasharray: 64 16 28 40 90 22 18 82; }
.arcs-hi { stroke: var(--teal); stroke-width: 12; stroke-dasharray: 10 150 6 194; stroke-dashoffset: -70; }
.ticks { stroke: var(--teal); stroke-opacity: 0.35; stroke-width: 10; stroke-dasharray: 0.5 2.5; }
.ticks-long { stroke: var(--teal); stroke-opacity: 0.6; stroke-width: 18; stroke-dasharray: 0.8 14.2; }

.ring-ok { opacity: 0; transition: opacity 0.4s ease; }
.ring-ok circle { stroke: var(--mint); stroke-width: 6; }
.ready .ring-ok { opacity: 1; }

/* ---- countdown arc (driven by --f) ---- */
.progress circle {
  stroke-dasharray: 100;
  stroke-dashoffset: calc(100 - var(--f, 1) * 100);
  stroke-linecap: round;
  transition: stroke-dashoffset 1s linear, stroke 0.4s;
}
.arc { stroke: var(--teal); stroke-width: 6; }
.arc-glow { stroke: var(--teal); stroke-opacity: 0.3; stroke-width: 16; }
.ready .arc, .ready .arc-glow { stroke: var(--mint); }

/* ---- inner circle ---- */
.inner {
  position: absolute;
  left: 134px;
  top: 134px;
  width: 612px;
  height: 612px;
  border-radius: 50%;
  overflow: hidden;
}
.grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(7, 188, 202, 0.13) 1px, transparent 1px),
    linear-gradient(90deg, rgba(7, 188, 202, 0.13) 1px, transparent 1px);
  background-size: 34px 34px;
  background-position: center;
  -webkit-mask-image: radial-gradient(circle, #000 55%, transparent 72%);
  mask-image: radial-gradient(circle, #000 55%, transparent 72%);
}
.radar {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: conic-gradient(from 0deg, transparent 0deg 300deg, rgba(7, 188, 202, 0.12) 358deg, rgba(79, 245, 200, 0.28) 360deg);
  will-change: transform;
  animation: spin 5s linear infinite;
}
.ripple {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 2px solid rgba(7, 188, 202, 0.55);
  opacity: 0;
  will-change: transform, opacity;
  animation: ripple 3.2s ease-out infinite;
}
.ripple.late { animation-delay: 1.6s; }
.ready .ripple { border-color: rgba(79, 245, 200, 0.55); }

/* ---- centre: seconds, then a check when ready ---- */
.count, .check {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  transition: opacity 0.3s, transform 0.45s cubic-bezier(0.2, 1.6, 0.4, 1);
}
.num {
  font: 600 210px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  color: #eafdfd;
  text-shadow: 0 0 30px rgba(7, 188, 202, 0.8);
}
/* Slide down: the old digit drops out below as the new one drops in from above,
   inside a soft-edged window (padding leaves room for the glow) so the digits
   never cross the label. */
.num.slide {
  padding: 24px 40px;
  margin: -24px -40px;
  -webkit-mask-image: linear-gradient(transparent, #000 44px, #000 calc(100% - 44px), transparent);
  mask-image: linear-gradient(transparent, #000 44px, #000 calc(100% - 44px), transparent);
}
.digit { position: relative; display: inline-block; }
.digit > span { display: inline-block; }
.digit-enter-active, .digit-leave-active { transition: transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.4s ease; }
.digit-leave-active { position: absolute; left: 0; top: 0; }
.digit-enter-from { transform: translateY(-65%); opacity: 0; }
.digit-leave-to { transform: translateY(65%); opacity: 0; }
.label {
  padding: 8px 12px 8px 20px;
  border-radius: 6px;
  background: rgba(2, 22, 25, 0.62);
  font: 600 22px/1 var(--mono);
  letter-spacing: 0.38em;
  text-transform: uppercase;
  color: #d9fbff;
  text-shadow: 0 0 10px rgba(7, 188, 202, 0.9);
}
.ready .count { opacity: 0; transform: scale(0.8); }

.check { opacity: 0; transform: scale(0.5); }
.check svg { width: 200px; height: 200px; }
.check circle { fill: rgba(2, 30, 32, 0.78); stroke: var(--mint); stroke-width: 4; }
.check path {
  fill: none;
  stroke: #eafff8;
  stroke-width: 9;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 100;
  stroke-dashoffset: 100;
}
.check .label { color: #eafff8; text-shadow: 0 0 10px rgba(79, 245, 200, 0.9); }
.ready .check { opacity: 1; transform: scale(1); }
.ready .check path { animation: draw 0.45s 0.2s ease-out forwards; }

.flash {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 688px;
  height: 688px;
  margin: -344px 0 0 -344px;
  border-radius: 50%;
  border: 4px solid var(--mint);
  box-shadow: 0 0 40px rgba(79, 245, 200, 0.7), inset 0 0 40px rgba(79, 245, 200, 0.4);
  opacity: 0;
  pointer-events: none;
}
.ready .flash { animation: flash 1s ease-out; }

@keyframes spin { to { transform: rotate(360deg); } }
@keyframes ripple {
  0% { transform: scale(0.15); opacity: 0.7; }
  100% { transform: scale(1); opacity: 0; }
}
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes flash {
  0% { transform: scale(0.95); opacity: 1; }
  100% { transform: scale(1.3); opacity: 0; }
}
</style>
