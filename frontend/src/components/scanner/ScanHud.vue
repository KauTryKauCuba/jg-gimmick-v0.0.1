<script setup>
// The circular scanner. Scan progress comes from the CSS variable --p (0–1),
// set by the parent every frame, so moving parts update without re-rendering.
import PalmPrint from './PalmPrint.vue'
import { TIPS, PRINT_BOX } from '../../lib/palm'

defineProps({
  phase: { type: String, required: true }, // idle | hint | scanning | success | error
  litTips: { type: Array, default: () => [] }, // finger ids the beam has passed
})

const printStyle = {
  left: `${PRINT_BOX.left}px`,
  top: `${PRINT_BOX.top}px`,
  width: `${PRINT_BOX.width}px`,
  height: `${PRINT_BOX.height}px`,
}

const sparks = Array.from({ length: 18 }, (_, i) => ({
  angle: `${(360 / 18) * i + (i % 2 ? 6 : -6)}deg`,
  dist: `${250 + (i % 3) * 45}px`,
  gold: i % 3 === 0,
}))
</script>

<template>
  <div class="hud" :class="phase">
    <!-- Static base: side connectors, track and main ring (drawn once). -->
    <svg class="layer" viewBox="0 0 880 880" aria-hidden="true">
      <defs>
        <filter id="hud-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="7" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <radialGradient id="hud-disc" cx="50%" cy="50%" r="50%">
          <stop offset="0" stop-color="#0a4a4f" stop-opacity="0.55" />
          <stop offset="0.7" stop-color="#03262a" stop-opacity="0.65" />
          <stop offset="1" stop-color="#021417" stop-opacity="0.9" />
        </radialGradient>
      </defs>
      <circle cx="440" cy="440" r="344" fill="url(#hud-disc)" />
      <!-- side connectors where the circuit lines plug in -->
      <g class="connector">
        <circle cx="440" cy="440" r="422" pathLength="360" stroke-dasharray="44 136 44 136" stroke-dashoffset="22" transform="rotate(180 440 440)" />
      </g>
      <circle class="track" cx="440" cy="440" r="362" />
      <g filter="url(#hud-glow)">
        <circle class="main" cx="440" cy="440" r="344" />
      </g>
      <circle class="main-thin" cx="440" cy="440" r="334" />
    </svg>

    <!-- Rotating rings (GPU transforms only). -->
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
    <!-- Fast sweep while scanning. -->
    <svg class="layer spin spin-fast" viewBox="0 0 880 880" aria-hidden="true">
      <circle cx="440" cy="440" r="402" pathLength="360" />
    </svg>

    <!-- Main ring colour for success / error (faded in on top). -->
    <svg class="layer ring-state ring-ok" viewBox="0 0 880 880" aria-hidden="true">
      <g filter="url(#hud-glow)"><circle cx="440" cy="440" r="344" /></g>
    </svg>
    <svg class="layer ring-state ring-bad" viewBox="0 0 880 880" aria-hidden="true">
      <g filter="url(#hud-glow)"><circle cx="440" cy="440" r="344" /></g>
    </svg>

    <!-- Progress arc around the ring. -->
    <svg class="layer progress" viewBox="0 0 880 880" aria-hidden="true">
      <circle class="arc-glow" cx="440" cy="440" r="362" pathLength="100" transform="rotate(-90 440 440)" />
      <circle class="arc" cx="440" cy="440" r="362" pathLength="100" transform="rotate(-90 440 440)" />
    </svg>

    <!-- Inner circle: grid, palm print, beam. -->
    <div class="inner">
      <div class="grid"></div>
      <div class="radar"></div>
      <div class="ripple"></div>
      <div class="ripple late"></div>

      <PalmPrint variant="dim" class="print-pos" :style="printStyle" />
      <div class="reveal">
        <div class="reveal-inner">
          <div class="halo"></div>
          <PalmPrint variant="bright" class="print-pos" :style="printStyle" />
        </div>
      </div>

      <span
        v-for="(t, i) in TIPS" :key="t.id"
        class="tip" :class="{ lit: litTips.includes(t.id) }"
        :style="{ left: `${t.x}px`, top: `${t.y}px`, animationDelay: `${i * -0.45}s` }"
      ></span>

      <div class="beam beam-idle">
        <div class="beam-glow"></div>
        <div class="beam-line"></div>
        <div class="reticle"><i class="core"></i><i class="ring"></i><i class="spinner"></i></div>
        <div class="beam-label">Ready</div>
      </div>
      <div class="beam beam-scan">
        <div class="beam-trail"></div>
        <div class="beam-glow"></div>
        <div class="beam-line"></div>
        <div class="reticle"><i class="core"></i><i class="ring"></i><i class="spinner"></i></div>
        <div class="beam-label">Verifying<b>.</b><b>.</b><b>.</b></div>
      </div>

      <div class="check">
        <svg viewBox="0 0 160 160" aria-hidden="true">
          <circle cx="80" cy="80" r="66" />
          <path d="M50 82 l20 20 l40 -44" />
        </svg>
      </div>
    </div>

    <div class="flash"></div>
    <div class="sparks">
      <i
        v-for="(s, i) in sparks" :key="i" :class="{ gold: s.gold }"
        :style="{ '--a': s.angle, '--d': s.dist }"
      ></i>
    </div>
  </div>
</template>

<style scoped>
.hud {
  --teal: #07bcca;
  --teal-dark: #008990;
  --mint: #4ff5c8;
  --gold: #ffe9a6;
  --coral: #ff7a8a;
  position: relative;
  width: 880px;
  height: 880px;
}
.layer { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
circle { fill: none; }

/* ---- static rings ---- */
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

.spin-fast { animation-duration: 2.2s; opacity: 0; transition: opacity 0.35s; }
.spin-fast circle { stroke: var(--mint); stroke-width: 5; stroke-linecap: round; stroke-dasharray: 34 86; }
.scanning .spin-fast { opacity: 0.9; }

.ring-state { opacity: 0; transition: opacity 0.4s ease; }
.ring-state circle { stroke-width: 6; }
.ring-ok circle { stroke: var(--mint); }
.ring-bad circle { stroke: var(--coral); }
.success .ring-ok, .scanning .ring-ok { opacity: 1; }
.scanning .ring-ok { opacity: 0.55; }
.error .ring-bad, .hint .ring-bad { opacity: 1; }

/* ---- progress arc (driven by --p) ---- */
.progress circle {
  stroke-dasharray: 100;
  stroke-dashoffset: calc(100 - var(--p, 0) * 100);
  stroke-linecap: round;
}
.arc { stroke: var(--mint); stroke-width: 6; }
.arc-glow { stroke: var(--mint); stroke-opacity: 0.3; stroke-width: 16; }
.progress { opacity: 0; transition: opacity 0.3s; }
.scanning .progress, .success .progress { opacity: 1; }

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
  transition: opacity 0.4s;
}
.scanning .radar, .success .radar { opacity: 0; }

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
.scanning .ripple, .success .ripple { display: none; }

.print-pos { position: absolute; }

/* Bright print is revealed bottom → top: outer box slides down, inner slides up. */
.reveal, .reveal-inner { position: absolute; inset: 0; overflow: hidden; will-change: transform; }
.reveal { transform: translateY(calc((1 - var(--p, 0)) * 100%)); }
.reveal-inner { transform: translateY(calc((var(--p, 0) - 1) * 100%)); }
.halo {
  position: absolute;
  inset: 8%;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 48%, rgba(79, 245, 200, 0.22), transparent 62%);
  opacity: 0;
  transition: opacity 0.5s;
}
.success .halo { opacity: 1; }

/* Fingertip glows: pulse while idle, light up as the beam passes. */
.tip {
  position: absolute;
  width: 70px;
  height: 70px;
  margin: -35px 0 0 -35px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(220, 255, 245, 0.95) 0, rgba(79, 245, 200, 0.6) 22%, rgba(7, 188, 202, 0) 68%);
  opacity: 0.25;
  will-change: transform, opacity;
  animation: tip 2.8s ease-in-out infinite;
  transition: opacity 0.3s, transform 0.3s;
}
.tip.lit { animation: none; opacity: 1; transform: scale(1.25); }

/* ---- beam ---- */
.beam {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 0;
  transition: opacity 0.3s;
}
.beam-scan { transform: translateY(calc((0.5 - var(--p, 0)) * 612px)); will-change: transform; opacity: 0; }
.scanning .beam-scan { opacity: 1; }
.beam-idle { opacity: 0.75; }
.scanning .beam-idle, .success .beam-idle { opacity: 0; }

.beam-line, .beam-glow, .beam-trail {
  position: absolute;
  left: 0;
  right: 0;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
  mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
}
.beam-line {
  top: -1.5px;
  height: 3px;
  background: linear-gradient(90deg, var(--mint), #ffffff 50%, var(--mint));
}
.beam-glow {
  top: -16px;
  height: 32px;
  background: linear-gradient(180deg, transparent, rgba(79, 245, 200, 0.45) 50%, transparent);
}
.beam-trail {
  top: 0;
  height: 170px;
  background: linear-gradient(180deg, rgba(79, 245, 200, 0.24), transparent);
}
.beam-idle .beam-line { background: linear-gradient(90deg, var(--teal), #d9fbff 50%, var(--teal)); }
.beam-idle .beam-glow { background: linear-gradient(180deg, transparent, rgba(7, 188, 202, 0.35) 50%, transparent); }
.beam-idle .beam-line, .beam-idle .beam-glow { animation: breathe 3s ease-in-out infinite; }

.reticle {
  position: absolute;
  left: 50%;
  top: 0;
  width: 64px;
  height: 64px;
  margin: -32px 0 0 -32px;
}
.reticle i { position: absolute; border-radius: 50%; }
.reticle .core {
  inset: 22px;
  background: #e9fffa;
  box-shadow: 0 0 14px 4px rgba(79, 245, 200, 0.8);
}
.reticle .ring { inset: 12px; border: 2px solid rgba(233, 255, 250, 0.85); }
.reticle .spinner {
  inset: 2px;
  border: 2px solid transparent;
  border-top-color: var(--mint);
  border-right-color: var(--mint);
  will-change: transform;
  animation: spin 1.2s linear infinite;
}
.beam-label {
  position: absolute;
  left: 50%;
  top: 40px;
  transform: translateX(-50%);
  padding: 7px 10px 7px 16px;
  border-radius: 6px;
  background: rgba(2, 22, 25, 0.62);
  white-space: nowrap;
  font: 600 17px/1 var(--mono);
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: #d9fbff;
  text-shadow: 0 0 10px rgba(7, 188, 202, 0.9);
}
.beam-label b { font-weight: 600; animation: blink 1.2s infinite; }
.beam-label b:nth-child(2) { animation-delay: 0.2s; }
.beam-label b:nth-child(3) { animation-delay: 0.4s; }

/* ---- success ---- */
.check {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 160px;
  height: 160px;
  margin: -80px 0 0 -80px;
  opacity: 0;
  transform: scale(0.5);
  transition: opacity 0.3s, transform 0.45s cubic-bezier(0.2, 1.6, 0.4, 1);
}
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
.success .check { opacity: 1; transform: scale(1); }
.success .check path { animation: draw 0.45s 0.2s ease-out forwards; }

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
.success .flash { animation: flash 1s ease-out; }

.sparks { position: absolute; left: 50%; top: 50%; }
.sparks i {
  position: absolute;
  width: 10px;
  height: 10px;
  margin: -5px;
  border-radius: 50%;
  background: var(--mint);
  box-shadow: 0 0 12px var(--mint);
  opacity: 0;
}
.sparks i.gold { background: var(--gold); box-shadow: 0 0 12px var(--gold); }
.success .sparks i { animation: spark 0.95s cubic-bezier(0.1, 0.7, 0.3, 1) forwards; }

/* ---- error / hint ---- */
.error, .hint { animation: shake 0.45s ease-in-out; }
.error .beam-idle .beam-line, .hint .beam-idle .beam-line { background: linear-gradient(90deg, var(--coral), #ffe3e7 50%, var(--coral)); }

@keyframes spin { to { transform: rotate(360deg); } }
@keyframes ripple {
  0% { transform: scale(0.15); opacity: 0.7; }
  100% { transform: scale(1); opacity: 0; }
}
@keyframes tip {
  0%, 100% { opacity: 0.2; transform: scale(0.85); }
  50% { opacity: 0.7; transform: scale(1); }
}
@keyframes breathe { 50% { opacity: 0.4; } }
@keyframes blink { 0%, 100% { opacity: 0.2; } 50% { opacity: 1; } }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes flash {
  0% { transform: scale(0.95); opacity: 1; }
  100% { transform: scale(1.3); opacity: 0; }
}
@keyframes spark {
  0% { transform: rotate(var(--a)) translateX(40px) scale(1); opacity: 1; }
  100% { transform: rotate(var(--a)) translateX(var(--d)) scale(0.3); opacity: 0; }
}
@keyframes shake {
  20% { transform: translateX(-14px); }
  40% { transform: translateX(12px); }
  60% { transform: translateX(-8px); }
  80% { transform: translateX(4px); }
}
</style>
