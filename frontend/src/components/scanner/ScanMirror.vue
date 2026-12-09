<script setup>
// Live mirror of the Sunmi scan on the main display (landscape). The scanner
// only sends "start" and "cancel"; the animation runs here, so it stays smooth.
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useScanProgress } from '../../lib/scanProgress'
import ScanHud from './ScanHud.vue'
import CircuitBackdrop from './CircuitBackdrop.vue'

// Quick taps never reach the screen: show only once the hand has been down this long.
const SHOW_AFTER_MS = 180
// How long "scan complete" stays up before the video takes over.
const SUCCESS_HOLD_MS = 1000
// Give up if the server never starts a video after a completed scan.
const NO_VIDEO_MS = 5000
const HINT_MS = 1300
// Design size (16:9), scaled to fit the screen.
const STAGE_W = 1920
const STAGE_H = 1080
// Ring centre on the stage (the HUD is 880px, placed at left 110 / top 100).
// Circuit lines come in from the left edge only.
const RING = { x: 550, y: 540 }
const LEFT_ONLY = [-1]
const NO_CORNERS = []

const visible = ref(false)
const phase = ref('idle') // idle | scanning | success | hint
const stageEl = ref(null)
const scan = useScanProgress(stageEl)
const { percent, litTips } = scan

let showTimer = 0
let hideTimer = 0
let successAt = 0

const scale = ref(1)
const fit = () => (scale.value = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H))
onMounted(() => {
  fit()
  window.addEventListener('resize', fit)
})

const clock = ref('')
const tickClock = () => (clock.value = new Date().toLocaleTimeString([], { hour12: false }))
tickClock()
const clockTimer = setInterval(tickClock, 1000)

onBeforeUnmount(() => {
  window.removeEventListener('resize', fit)
  clearInterval(clockTimer)
  clearTimeout(showTimer)
  clearTimeout(hideTimer)
  scan.stop()
})

const TEXT = {
  scanning: { title: 'Authorizing', label: 'Verifying launch authority', message: 'Launch sequence in progress' },
  success: { title: 'Go for launch', label: 'Launch authorized', message: 'Launching JobGiga & HRGiga' },
  hint: { title: 'Try again', label: 'Signal lost', message: 'Keep your hand on the scanner' },
  idle: { title: 'Authorizing', label: 'Awaiting authorization', message: '' },
}
const text = computed(() => TEXT[phase.value])
const percentText = computed(() => String(percent.value).padStart(3, '0'))

function clearTimers() {
  clearTimeout(showTimer)
  clearTimeout(hideTimer)
}

// A hand went down on the scanner.
function start(holdMs) {
  clearTimers()
  phase.value = 'scanning'
  scan.run(holdMs, succeed)
  if (!visible.value) showTimer = setTimeout(() => (visible.value = true), SHOW_AFTER_MS)
}

// The hand was lifted before the scan finished, or the server rejected the
// finished scan (e.g. no item set up).
function cancel() {
  if (phase.value !== 'scanning' && phase.value !== 'success') return
  clearTimers()
  if (!visible.value) return clear() // a quick tap: nothing was shown
  phase.value = 'hint'
  scan.retract()
  hideTimer = setTimeout(hide, HINT_MS)
}

function succeed() {
  clearTimers()
  phase.value = 'success'
  successAt = performance.now()
  hideTimer = setTimeout(hide, NO_VIDEO_MS)
}

// The server started the video. Resolves when the video may take over, after
// "scan complete" has had its moment (immediately if nothing was shown).
function complete() {
  clearTimeout(showTimer)
  if (!visible.value) {
    clear()
    return Promise.resolve()
  }
  if (phase.value !== 'success') {
    scan.stop()
    scan.set(1)
    succeed()
  }
  const wait = Math.max(0, SUCCESS_HOLD_MS - (performance.now() - successAt))
  return new Promise((resolve) => setTimeout(resolve, wait))
}

function hide() {
  clearTimers()
  visible.value = false
}

function clear() {
  phase.value = 'idle'
  scan.stop()
  scan.set(0)
}

// After fading out (unless a new scan already started).
function reset() {
  if (!visible.value && phase.value !== 'scanning') clear()
}

// Admin reset: drop everything now.
function abort() {
  clearTimers()
  visible.value = false
  clear()
}

defineExpose({ start, cancel, complete, hide, abort })
</script>

<template>
  <Transition name="mirror" @after-leave="reset">
    <div v-show="visible" class="mirror" :class="phase">
      <div ref="stageEl" class="stage" :style="{ transform: `translate(-50%, -50%) scale(${scale})` }">
        <CircuitBackdrop
          :active="phase === 'scanning'"
          :width="STAGE_W" :height="STAGE_H" :centre="RING"
          :sides="LEFT_ONLY" :run-step="60" :corners="NO_CORNERS" :particles="34"
        />
        <header>
          <div class="brand"><span class="mark"></span>JobGiga × HRGiga</div>
          <div class="live"><i></i>Live from scanner</div>
        </header>

        <ScanHud class="hud" :phase="phase" :lit-tips="litTips" />

        <div class="info">
          <div class="eyebrow"><i></i>JobGiga × HRGiga Launch</div>
          <Transition name="title" mode="out-in">
            <h1 :key="text.title" class="title">{{ text.title }}</h1>
          </Transition>
          <div class="state-label">{{ text.label }}</div>
          <div class="percent">{{ percentText }}<small>%</small></div>
          <div class="segments">
            <i v-for="n in 36" :key="n" :style="{ '--i': n - 1 }"></i>
          </div>
          <p class="message">{{ text.message }}</p>
        </div>

        <footer>
          <span><i class="dot"></i>Secure link</span>
          <span class="rule"></span>
          <span class="clock">{{ clock }}</span>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.mirror {
  --teal: #07bcca;
  --mint: #4ff5c8;
  --pale: #e6f9fa;
  --gold: #ffe9a6;
  --coral: #ff7a8a;
  --mono: 'Roboto Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  --sans: Inter, Roboto, 'Segoe UI', system-ui, sans-serif;
  position: absolute;
  inset: 0;
  overflow: hidden;
  background:
    radial-gradient(ellipse 55% 75% at 30% 50%, rgba(0, 137, 144, 0.35), transparent 70%),
    radial-gradient(ellipse at 50% 50%, #04262a 0%, #021619 55%, #010b0d 100%);
  color: var(--pale);
  font-family: var(--sans);
  cursor: none;
}
.mirror::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(7, 188, 202, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(7, 188, 202, 0.05) 1px, transparent 1px);
  background-size: 48px 48px;
  background-position: center;
}
.stage {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 1920px;
  height: 1080px;
  transform-origin: center;
}

header {
  position: absolute;
  left: 72px;
  right: 72px;
  top: 52px;
  display: flex;
  align-items: center;
  gap: 40px; /* all on the left: the display's Fullscreen button lives top right */
  font: 600 26px/1 var(--mono);
  letter-spacing: 0.3em;
  text-transform: uppercase;
}
.brand { display: flex; align-items: center; gap: 16px; text-transform: none; } /* keep JobGiga's casing */
.mark {
  width: 20px;
  height: 20px;
  border: 3px solid var(--teal);
  transform: rotate(45deg);
  box-shadow: 0 0 12px rgba(7, 188, 202, 0.7);
}
.live {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 18px;
  border: 1px solid rgba(79, 245, 200, 0.35);
  border-radius: 999px;
  background: rgba(79, 245, 200, 0.06);
  font-size: 18px;
  color: var(--mint);
}
.live i, .dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--mint);
  box-shadow: 0 0 10px var(--mint);
  animation: pulse 1.6s ease-in-out infinite;
}

.hud { position: absolute; left: 110px; top: 100px; }

.info {
  position: absolute;
  left: 1110px;
  top: 0;
  bottom: 0;
  width: 740px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 22px;
}
.eyebrow {
  display: flex;
  align-items: center;
  gap: 20px;
  font: 600 24px/1 var(--mono);
  letter-spacing: 0.45em;
  text-transform: uppercase;
  color: var(--gold);
}
.eyebrow i { width: 56px; height: 2px; background: linear-gradient(90deg, transparent, var(--gold)); }
.title {
  margin: 4px 0 6px;
  font: 600 80px/1.05 var(--sans);
  letter-spacing: 0.05em;
  white-space: nowrap;
  text-transform: uppercase;
  color: #eafdfd;
  text-shadow: 0 0 28px rgba(7, 188, 202, 0.75), 0 0 2px rgba(255, 255, 255, 0.6);
}
.success .title { color: #eafff8; text-shadow: 0 0 30px rgba(79, 245, 200, 0.9); }
.hint .title { text-shadow: 0 0 28px rgba(255, 122, 138, 0.75); }
.state-label {
  font: 600 26px/1 var(--mono);
  letter-spacing: 0.38em;
  text-transform: uppercase;
  color: var(--teal);
}
.success .state-label { color: var(--mint); }
.hint .state-label { color: var(--coral); }
.percent {
  font: 600 150px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  color: #eafdfd;
  text-shadow: 0 0 28px rgba(7, 188, 202, 0.7);
}
.percent small { font-size: 64px; margin-left: 8px; color: var(--teal); }
.segments { display: flex; gap: 6px; width: 640px; }
.segments i {
  flex: 1;
  height: 18px;
  border-radius: 2px;
  background: var(--mint);
  box-shadow: 0 0 8px rgba(79, 245, 200, 0.7);
  opacity: clamp(0.12, calc(var(--p, 0) * 36 - var(--i)), 1);
}
.message {
  margin: 6px 0 0;
  min-height: 1.3em;
  font: 400 38px/1.3 var(--sans);
  color: rgba(230, 249, 250, 0.8);
}

footer {
  position: absolute;
  left: 72px;
  right: 72px;
  bottom: 48px;
  display: flex;
  align-items: center;
  gap: 24px;
  font: 500 18px/1 var(--mono);
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(7, 188, 202, 0.75);
}
footer span:first-child { display: flex; align-items: center; gap: 12px; }
.dot { width: 10px; height: 10px; }
.rule { flex: 1; height: 2px; background: linear-gradient(90deg, rgba(7, 188, 202, 0.5), rgba(7, 188, 202, 0.05) 50%, rgba(7, 188, 202, 0.5)); }
.clock { font-variant-numeric: tabular-nums; letter-spacing: 0.15em; }

.mirror-enter-active { transition: opacity 0.35s ease; }
.mirror-leave-active { transition: opacity 0.6s ease; }
.mirror-enter-from, .mirror-leave-to { opacity: 0; }
.title-enter-active, .title-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.title-enter-from { opacity: 0; transform: translateY(10px); }
.title-leave-to { opacity: 0; transform: translateY(-10px); }

@keyframes pulse { 50% { opacity: 0.4; } }
</style>
