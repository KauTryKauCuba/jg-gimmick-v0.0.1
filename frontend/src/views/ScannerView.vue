<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRealtime } from '../lib/realtime'
import { useFullscreen } from '../lib/fullscreen'
import { useScanProgress } from '../lib/scanProgress'
import { scanSound } from '../lib/scanSound'
import jobgigaLogo from '../assets/jobgiga-logo-light.svg'
import hrgigaLogo from '../assets/hrgiga-logo-light.png'
import FullscreenButton from '../components/FullscreenButton.vue'
import ScanHud from '../components/scanner/ScanHud.vue'
import ResetHud from '../components/scanner/ResetHud.vue'
import LaunchCard from '../components/scanner/LaunchCard.vue'
import CircuitBackdrop from '../components/scanner/CircuitBackdrop.vue'

const fullscreen = useFullscreen({ portrait: true })

// How long the hand must stay on the screen.
const HOLD_MS = 3000
// Minimum time the "scan complete" state stays visible.
const SUCCESS_MS = 1200
// A palm doesn't press evenly: contact can drop for a moment. Only cancel
// after the screen has had no touch for this long.
const GRACE_MS = 500
// Design size of the stage (Sunmi Flex in portrait). It is scaled to fit any screen.
const STAGE_W = 1080
const STAGE_H = 1920
// After a video, the reset button unlocks after this many seconds.
const RESET_LOCK_S = 15

const { connected, presence, playing, settings, send } = useRealtime('scanner', {
  onMessage(msg) {
    if (msg.type === 'error') showError(msg.message)
    if (msg.type === 'reset') resetScreen()
    // Video played to the end: the TV now shows the after-video image.
    if (msg.type === 'state' && msg.finished && phase.value === 'showing') startResetting()
  },
})

// idle | hint | scanning | success | showing | resetting | error
const phase = ref('idle')
const message = ref('')
const shownItem = ref(null)

const pointers = new Set()
// Chrome on Android "palm-rejects" big contacts: it cancels the touch and then
// sends nothing more for it. Once that happens we treat the hand as held and
// let the scan finish.
let palmHeld = false
let graceTimer = 0
let successAt = 0
let phaseTimer = 0
let showTimer = 0

// ---- stage scaling ----
const scale = ref(1)
function fit() {
  scale.value = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H)
}
// ---- "Tap to start" ----
// Browsers only allow sound after the page has been tapped, and a touch only
// counts when the finger lifts: a palm going down doesn't. So until the first
// tap the scanner shows "Tap to start" (palms can't start a scan under it).
// That tap turns on the sound and, on the Sunmi, fullscreen.
const hasAudio = !!(window.AudioContext || window.webkitAudioContext)
const started = ref(!hasAudio || !!navigator.userActivation?.hasBeenActive)
const UNLOCK_EVENTS = ['pointerup', 'touchend', 'click', 'keydown']
function onAnyTap(e) {
  scanSound.unlock()
  if (started.value) return
  started.value = true
  // A finger lift counts as a user gesture, so fullscreen is allowed here too.
  if (e.type === 'pointerup' && e.pointerType !== 'mouse' && fullscreen.supported && !fullscreen.isFullscreen.value) {
    fullscreen.toggle()
  }
}
onMounted(() => {
  fit()
  window.addEventListener('resize', fit)
  for (const ev of UNLOCK_EVENTS) window.addEventListener(ev, onAnyTap, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', fit)
  for (const ev of UNLOCK_EVENTS) window.removeEventListener(ev, onAnyTap, true)
})

// ---- scan progress (drives the animation via the --p CSS variable) ----
// --p goes only on the parts that use it (ring progress arc, palm reveal, beam,
// progress bar), not the whole stage: the Sunmi would otherwise restyle every
// element on screen each frame.
const hudEl = ref(null)
const segmentsEl = ref(null)
const scan = useScanProgress(() => [
  ...(hudEl.value?.$el.querySelectorAll('.progress, .reveal, .beam-scan') ?? []),
  segmentsEl.value,
])
const { percent, litTips } = scan

// ---- clock (footer) ----
const clock = ref('')
const tickClock = () => (clock.value = new Date().toLocaleTimeString([], { hour12: false }))
tickClock()
const clockTimer = setInterval(tickClock, 1000)

// ---- text ----
const displayOnline = computed(() => presence.value.some((c) => c.role === 'display'))

const statusText = computed(() => {
  if (!connected.value) return 'Connecting…'
  return displayOnline.value ? 'Ready' : 'Screen offline'
})

const title = computed(() => {
  switch (phase.value) {
    case 'scanning': return 'Authorizing'
    case 'success': return 'Go for launch'
    case 'error': return 'Try again'
    case 'showing': return "We're live!"
    case 'resetting': return 'Resetting system'
    default: return 'Ready to launch'
  }
})

const stateLabel = computed(() => {
  switch (phase.value) {
    case 'scanning': return 'Verifying launch authority'
    case 'success': return 'Launch authorized'
    case 'hint': return 'Signal lost'
    case 'error': return 'Scan error'
    default: return 'Awaiting authorization'
  }
})

const subtitle = computed(() => {
  switch (phase.value) {
    case 'scanning': return 'Keep your hand still'
    case 'success': return 'Launching JobGiga & HRGiga'
    case 'hint':
    case 'error': return message.value
    default: return 'Place your palm to launch JobGiga & HRGiga'
  }
})

// The number changes ~30 times a second while scanning. It lives in its own tiny
// component so only that text re-renders, not the whole scanner screen.
const PercentText = () => String(percent.value).padStart(3, '0')

// ---- state machine (unchanged behaviour) ----
function setPhase(p, ms) {
  clearTimeout(phaseTimer)
  phase.value = p
  if (ms) {
    phaseTimer = setTimeout(() => {
      phase.value = 'idle'
      message.value = ''
    }, ms)
  }
}

function showError(text) {
  clearTimeout(showTimer)
  scan.retract()
  message.value = text
  setPhase('error', 3000)
}

// ---- "Resetting system" (after a video, while the TV shows the after-video image) ----
// The reset button unlocks after RESET_LOCK_S; tapping it resets every screen.
// If nobody taps, the scanner goes back to ready when the TV image times out.
const resetLeft = ref(0)
let resetTick = 0
let resetEndTimer = 0

function startResetting() {
  const { endImageUrl, endImageSeconds } = settings.value
  if (!endImageUrl) return setPhase('idle') // no after-video image: nothing to reset
  setPhase('resetting')
  resetLeft.value = RESET_LOCK_S
  clearInterval(resetTick)
  resetTick = setInterval(() => {
    if (--resetLeft.value <= 0) clearInterval(resetTick)
  }, 1000)
  clearTimeout(resetEndTimer)
  resetEndTimer = setTimeout(() => {
    if (phase.value === 'resetting') resetScreen()
  }, endImageSeconds * 1000)
}

function stopResetting() {
  clearInterval(resetTick)
  clearTimeout(resetEndTimer)
  resetLeft.value = 0
}

function requestReset() {
  if (resetLeft.value > 0) return
  if (!send({ type: 'reset' })) showError('Not connected to server')
  // The server answers with "reset", which brings this screen back to ready.
}

// Reset (from admin or this screen): back to the ready state.
function resetScreen() {
  scanSound.stop()
  stopResetting()
  clearTimeout(phaseTimer)
  clearTimeout(showTimer)
  clearTimeout(graceTimer)
  palmHeld = false
  pointers.clear()
  scan.stop()
  scan.set(0)
  message.value = ''
  phase.value = 'idle'
}

// Only touches that land inside the scanner circle count as a palm. Anything
// else (corners, header, buttons) is ignored and can't start or hold a scan.
// Radius = the dotted outer ring of the scanner (402 of the HUD's 440 half-size).
const CIRCLE_R = 402 / 440
function inCircle(e) {
  const hud = hudEl.value?.$el
  if (!hud) return false
  const r = hud.getBoundingClientRect()
  const dx = e.clientX - (r.left + r.width / 2)
  const dy = e.clientY - (r.top + r.height / 2)
  return Math.hypot(dx, dy) <= (r.width / 2) * CIRCLE_R
}

function onDown(e) {
  if (!started.value) return debugLog(e, 'tap to start first')
  if (!inCircle(e)) return debugLog(e, 'outside circle: ignored')
  pointers.add(e.pointerId)
  clearTimeout(graceTimer) // hand came back in time: keep scanning
  if (phase.value === 'idle' || phase.value === 'hint') startScan()
  debugLog(e)
}

function onUp(e) {
  if (!pointers.delete(e.pointerId)) return // not a touch on the circle
  debugLog(e)
  if (pointers.size > 0 || palmHeld || phase.value !== 'scanning') return
  clearTimeout(graceTimer)
  graceTimer = setTimeout(() => {
    if (pointers.size === 0 && !palmHeld && phase.value === 'scanning') cancelScan()
  }, GRACE_MS)
}

// Palm rejection: not a lift. Keep the scan running.
function onCancel(e) {
  if (!pointers.delete(e.pointerId)) return // not a touch on the circle
  if (phase.value === 'scanning') palmHeld = true
  debugLog(e)
}

// ---- /scanner?debug: show what the device reports, to tune real palms ----
const debug = new URLSearchParams(location.search).has('debug')
const debugLines = ref([])
function debugLog(e, note = '') {
  if (!debug) return
  const t = new Date().toLocaleTimeString([], { hour12: false })
  const size = `${Math.round(e.width)}×${Math.round(e.height)}`
  const state = `touches=${pointers.size}${palmHeld ? ' palm-held' : ''} ${phase.value}`
  const line = `${t} ${e.type.replace('pointer', '')} #${e.pointerId} ${e.pointerType} ${size} p=${e.pressure.toFixed(2)} @${Math.round(e.clientX)},${Math.round(e.clientY)} → ${note || state}`
  debugLines.value = [line, ...debugLines.value].slice(0, 14)
}

// The display mirrors the scan live: it gets start/cancel and runs the same
// animation itself, so nothing is streamed while the hand is down.
function startScan() {
  palmHeld = false
  setPhase('scanning')
  scanSound.start(HOLD_MS)
  send({ type: 'scan_start', hold: HOLD_MS })
  scan.run(HOLD_MS, complete)
}

function cancelScan() {
  scanSound.cancel()
  scan.retract()
  send({ type: 'scan_cancel' })
  message.value = 'Keep your hand on the scanner'
  setPhase('hint', 2000)
}

function complete() {
  clearTimeout(graceTimer)
  palmHeld = false
  successAt = performance.now()
  setPhase('success')
  scanSound.success()
  navigator.vibrate?.(80)
  if (!send({ type: 'scan' })) return showError('Not connected to server')
  // If the server never answers, don't get stuck on "Scan complete".
  phaseTimer = setTimeout(() => {
    if (phase.value === 'success') showError('No response from server')
  }, 6000)
}

// The server tells every screen what is playing.
watch(playing, (p) => {
  clearTimeout(showTimer)
  if (p?.item) {
    const wait = phase.value === 'success' ? Math.max(0, SUCCESS_MS - (performance.now() - successAt)) : 0
    showTimer = setTimeout(() => {
      shownItem.value = p.item
      scan.stop()
      scan.set(0)
      setPhase('showing')
    }, wait)
  } else if (phase.value === 'showing') {
    setPhase('idle')
  }
})

onBeforeUnmount(() => {
  scanSound.stop()
  stopResetting()
  scan.stop()
  clearTimeout(graceTimer)
  clearTimeout(phaseTimer)
  clearTimeout(showTimer)
  clearInterval(clockTimer)
})
</script>

<template>
  <div
    class="scanner"
    :class="phase"
    @contextmenu.prevent
    @pointerdown="onDown"
    @pointerup="onUp"
    @pointercancel="onCancel"
  >
    <div v-if="debug" class="debug">
      <div>DEBUG · phase: {{ phase }}</div>
      <div v-for="(l, i) in debugLines" :key="i">{{ l }}</div>
    </div>
    <div class="stage" :style="{ transform: `translate(-50%, -50%) scale(${scale})` }">
      <CircuitBackdrop :active="phase === 'scanning'" />

      <header>
        <div class="status">
          <span class="dot" :class="{ on: connected && displayOnline, warn: connected && !displayOnline }"></span>
          {{ statusText }}
        </div>
        <FullscreenButton
          v-if="fullscreen.supported"
          :active="fullscreen.isFullscreen.value"
          @click="fullscreen.toggle"
        />
      </header>

      <div class="heading">
        <div class="logos">
          <img class="logo-jg" :src="jobgigaLogo" alt="JobGiga" />
          <img class="logo-hrg" :src="hrgigaLogo" alt="HRGiga" />
        </div>
        <Transition name="title" mode="out-in">
          <h1 :key="title" class="title">{{ title }}</h1>
        </Transition>
        <Transition name="title">
          <p v-if="phase === 'idle' || phase === 'hint'" class="guide">
            Please place your palm gently<br />on the circle and hold steady.
          </p>
        </Transition>
      </div>

      <Transition name="swap" mode="out-in">
        <div v-if="phase === 'resetting'" key="reset" class="scan-area">
          <ResetHud class="hud" :left="resetLeft" :total="RESET_LOCK_S" />

          <div class="readout">
            <div class="state-label" :class="{ ready: resetLeft <= 0 }">
              {{ resetLeft > 0 ? 'Reset available in ' + resetLeft + 's' : 'System ready to reset' }}
            </div>
            <button class="reset-btn" :disabled="resetLeft > 0" @click="requestReset">
              Reset system
            </button>
          </div>
        </div>

        <div v-else-if="phase !== 'showing'" key="scan" class="scan-area">
          <ScanHud ref="hudEl" class="hud" :phase="phase" :lit-tips="litTips" />

          <div class="readout">
            <div class="state-label">{{ stateLabel }}</div>
            <div class="percent"><PercentText /><small>%</small></div>
            <div ref="segmentsEl" class="segments">
              <i v-for="n in 36" :key="n" :style="{ '--i': n - 1 }"></i>
            </div>
            <p class="message">{{ subtitle }}</p>
          </div>
        </div>

        <div v-else key="item" class="item">
          <div class="item-frame">
            <span class="corner tl"></span><span class="corner tr"></span>
            <span class="corner bl"></span><span class="corner br"></span>
            <div class="card3d">
              <!-- 1080×1080 card (text, photo and name are set per item in Admin) -->
              <LaunchCard
                :size="792"
                :text="shownItem.cardText"
                :photo="shownItem.launcherUrl"
                :name="shownItem.launcherName"
              />
              <span class="holo"></span>
              <span class="glare"></span>
            </div>
          </div>
          <h2>{{ shownItem.name }}</h2>
          <div class="playing">
            <span class="eq"><i></i><i></i><i></i><i></i></span>
            Now live on the big screen
          </div>
        </div>
      </Transition>

      <footer>
        <span><i class="live"></i>Secure link</span>
        <span class="rule"></span>
        <span class="clock">{{ clock }}</span>
      </footer>
    </div>

    <!-- First tap: turns on sound (browser rule) and fullscreen. -->
    <Transition name="gate">
      <div v-if="!started" class="start-gate">
        <div class="gate-box">
          <h1>Palm scanner</h1>
          <p>Tap anywhere to start.<br />This turns on sound.</p>
          <small>Fullscreen turns on with the same tap.</small>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.scanner {
  --teal: #07bcca;
  --teal-dark: #008990;
  --mint: #4ff5c8;
  --pale: #e6f9fa;
  --gold: #ffe9a6;
  --coral: #ff7a8a;
  --mono: 'Roboto Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  --sans: Inter, Roboto, 'Segoe UI', system-ui, sans-serif;
  position: fixed;
  inset: 0;
  overflow: hidden;
  background:
    radial-gradient(ellipse 70% 55% at 50% 52%, rgba(0, 137, 144, 0.35), transparent 70%),
    radial-gradient(ellipse at 50% 50%, #04262a 0%, #021619 55%, #010b0d 100%);
  color: var(--pale);
  font-family: var(--sans);
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: none;
}
.debug {
  position: fixed;
  left: 8px;
  top: 8px;
  z-index: 50;
  max-width: calc(100% - 16px);
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.75);
  color: #fde68a;
  font: 12px/1.45 var(--mono);
  white-space: pre-wrap;
  pointer-events: none;
}
/* ---- "Tap to start" (until the first tap): same look as the TV's start screen ---- */
.start-gate {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.85);
}
.gate-box { text-align: center; color: #e5e7eb; }
.gate-box h1 { margin: 0 0 12px; font-size: 32px; }
.gate-box p { margin: 0 0 16px; font-size: 18px; line-height: 1.5; opacity: 0.85; }
.gate-box small { opacity: 0.5; }
.gate-leave-active { transition: opacity 0.35s ease; }
.gate-leave-to { opacity: 0; }

/* Faint full-screen grid (also fills any space around the stage). */
.scanner::before {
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
  width: 1080px;
  height: 1920px;
  transform-origin: center;
}

/* ---- header ---- */
header {
  position: absolute;
  left: 64px;
  right: 64px;
  top: 60px;
  display: flex;
  justify-content: space-between; /* status on the left, Fullscreen on the right */
  align-items: center;
  z-index: 2;
}
.status {
  display: flex;
  align-items: center;
  gap: 14px;
  font: 500 24px/1 var(--mono);
  letter-spacing: 0.08em;
  color: rgba(230, 249, 250, 0.85);
}
header :deep(.fs-btn) {
  min-height: 60px;
  padding: 0 24px;
  gap: 10px;
  font: 500 22px/1 var(--mono);
  border-color: rgba(7, 188, 202, 0.45);
  background: rgba(7, 188, 202, 0.08);
}
header :deep(.fs-btn svg) { width: 24px; height: 24px; }
.dot { width: 14px; height: 14px; border-radius: 50%; background: #5b6b75; }
.dot.on { background: var(--mint); box-shadow: 0 0 12px var(--mint); animation: pulse-dot 2s ease-in-out infinite; }
.dot.warn { background: var(--gold); box-shadow: 0 0 10px var(--gold); }

/* ---- heading ---- */
.heading {
  position: absolute;
  left: 0;
  right: 0;
  top: 210px; /* the logos are taller than the old text line: keeps the title in place */
  text-align: center;
  z-index: 2;
}
/* JobGiga + HRGiga logos above the title, same as the TV. */
.logos { display: flex; justify-content: center; align-items: center; gap: 48px; }
.logos img { display: block; width: auto; }
.logo-jg { height: 64px; }
.logo-hrg { height: 53px; }
.title {
  margin: 28px 0 0;
  font: 600 78px/1.1 var(--sans);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #eafdfd;
  text-shadow: 0 0 28px rgba(7, 188, 202, 0.75), 0 0 2px rgba(255, 255, 255, 0.6);
}
/* Instruction under "Ready to launch" for the person about to scan. */
.guide {
  margin: 22px 0 0;
  font: 400 32px/1.3 var(--sans);
  letter-spacing: 0.02em;
  color: rgba(230, 249, 250, 0.82);
}
.success .title { color: #eafff8; text-shadow: 0 0 30px rgba(79, 245, 200, 0.9); }
.error .title, .hint .title { text-shadow: 0 0 28px rgba(255, 122, 138, 0.75); }

/* ---- scanner ---- */
.scan-area { position: absolute; inset: 0; }
.hud { position: absolute; left: 100px; top: 560px; }

.readout {
  position: absolute;
  left: 0;
  right: 0;
  top: 1478px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
}
.state-label {
  font: 600 24px/1 var(--mono);
  letter-spacing: 0.4em;
  text-transform: uppercase;
  color: var(--teal);
}
.success .state-label { color: var(--mint); }
.error .state-label, .hint .state-label { color: var(--coral); }
.percent {
  font: 600 92px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: #eafdfd;
  text-shadow: 0 0 24px rgba(7, 188, 202, 0.7);
}
.percent small { font-size: 46px; margin-left: 6px; color: var(--teal); }
.segments { display: flex; gap: 6px; width: 680px; }
.segments i {
  flex: 1;
  height: 16px;
  border-radius: 2px;
  background: var(--mint);
  box-shadow: 0 0 8px rgba(79, 245, 200, 0.7);
  opacity: clamp(0.12, calc(var(--p, 0) * 36 - var(--i)), 1);
}
.message {
  margin: 8px 0 0;
  min-height: 1.3em;
  font: 400 34px/1.3 var(--sans);
  color: rgba(230, 249, 250, 0.8);
  text-align: center;
}

/* ---- resetting system (after a video): same ring and readout as the scan ---- */
.state-label.ready { color: var(--mint); }
.reset-btn {
  margin-top: 22px;
  min-width: 620px;
  padding: 40px 60px;
  border-radius: 999px;
  border: 3px solid var(--teal);
  background: rgba(7, 188, 202, 0.18);
  color: #eafff8;
  font: 700 52px/1 var(--sans);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  box-shadow: 0 0 40px rgba(7, 188, 202, 0.45);
  cursor: pointer;
}
.reset-btn:active { transform: scale(0.97); background: rgba(7, 188, 202, 0.35); }
.reset-btn:disabled {
  border-color: rgba(7, 188, 202, 0.3);
  background: rgba(7, 188, 202, 0.05);
  color: rgba(234, 255, 248, 0.35);
  box-shadow: none;
  cursor: not-allowed;
}

/* ---- item (after a scan) ---- */
.item {
  position: absolute;
  left: 0;
  right: 0;
  top: 540px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 40px;
}
.item-frame {
  position: relative;
  width: 880px;
  height: 880px;
  display: grid;
  place-items: center;
  padding: 44px;
  background: radial-gradient(circle, rgba(0, 137, 144, 0.25), transparent 70%);
}
.item-frame { perspective: 1600px; }
.card3d {
  position: relative;
  display: grid;
  max-width: 100%;
  max-height: 100%;
  border-radius: 18px;
  transform-style: preserve-3d;
  animation: rise 0.6s cubic-bezier(0.2, 0.9, 0.3, 1), tilt 5s ease-in-out 0.6s infinite;
}
.card3d > .launch-card {
  box-shadow:
    0 0 0 2px rgba(7, 188, 202, 0.5),
    0 30px 60px rgba(0, 0, 0, 0.55),
    0 0 60px rgba(7, 188, 202, 0.35);
}
/* Moving light sheen sells the 3D tilt. The sheen and the foil below are big
   gradient layers slid with transform (GPU only); animating background-position
   instead made the card repaint every frame. */
.glare, .holo {
  position: absolute;
  inset: 0;
  border-radius: 18px;
  overflow: hidden;
  pointer-events: none;
}
.glare { mix-blend-mode: soft-light; }
.glare::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  width: 250%;
  height: 100%;
  background: linear-gradient(135deg, transparent 30%, rgba(255, 255, 255, 0.35) 48%, transparent 66%);
  will-change: transform;
  animation: glare 5s ease-in-out 0.6s infinite backwards;
}
/* holographic foil: silver sheen that shifts as the card rocks, with fine foil lines on top */
.holo { mix-blend-mode: multiply; opacity: 0.55; }
.holo::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  width: 300%;
  height: 300%;
  background: linear-gradient(125deg,
    #9aa4b1 0%, #ffffff 15%, #c3ccd8 30%, #e9eef5 45%,
    #a7b1bf 60%, #ffffff 75%, #c9d0dc 90%, #9aa4b1 100%);
  will-change: transform;
  animation: holo 5s ease-in-out 0.6s infinite backwards;
}
.holo::after {
  content: '';
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.07) 0 2px, transparent 2px 5px);
}
/* Same motion as the old background-position 50% → 0% → 100% → 50% sweep. */
@keyframes holo {
  0%, 100% { transform: translate(-33.333%, -33.333%); }
  25% { transform: translate(0, 0); }
  75% { transform: translate(-66.667%, -66.667%); }
}
@keyframes tilt {
  /* rocks on the bottom-left/top-right diagonal: top-left corner, then bottom-right, comes forward */
  0%, 100% { transform: rotate3d(1, -1, 0, 0deg); }
  25% { transform: rotate3d(1, -1, 0, 3.5deg); }
  75% { transform: rotate3d(1, -1, 0, -3.5deg); }
}

@keyframes glare {
  0%, 100% { transform: translateX(-30%); }
  25% { transform: translateX(-60%); }
  75% { transform: translateX(0); }
}

.corner { position: absolute; width: 90px; height: 90px; border: 6px solid var(--teal); filter: drop-shadow(0 0 8px rgba(7, 188, 202, 0.8)); }
.tl { left: 0; top: 0; border-right: 0; border-bottom: 0; border-top-left-radius: 20px; }
.tr { right: 0; top: 0; border-left: 0; border-bottom: 0; border-top-right-radius: 20px; }
.bl { left: 0; bottom: 0; border-right: 0; border-top: 0; border-bottom-left-radius: 20px; }
.br { right: 0; bottom: 0; border-left: 0; border-top: 0; border-bottom-right-radius: 20px; }
.item h2 { margin: 0; font: 600 64px/1.15 var(--sans); text-align: center; padding: 0 60px; }
.playing {
  display: flex;
  align-items: center;
  gap: 18px;
  font: 600 26px/1 var(--mono);
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: var(--mint);
}
.eq { display: flex; align-items: flex-end; gap: 5px; height: 30px; }
.eq i { width: 6px; height: 100%; background: var(--mint); transform-origin: bottom; animation: eq 0.9s ease-in-out infinite; }
.eq i:nth-child(2) { animation-delay: -0.3s; }
.eq i:nth-child(3) { animation-delay: -0.6s; }
.eq i:nth-child(4) { animation-delay: -0.15s; }

/* ---- footer ---- */
footer {
  position: absolute;
  left: 64px;
  right: 64px;
  bottom: 56px;
  display: flex;
  align-items: center;
  gap: 24px;
  font: 500 20px/1 var(--mono);
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(7, 188, 202, 0.75);
}
footer span:first-child { display: flex; align-items: center; gap: 12px; }
.live { width: 10px; height: 10px; border-radius: 50%; background: var(--mint); box-shadow: 0 0 8px var(--mint); animation: pulse-dot 2s ease-in-out infinite; }
.rule { flex: 1; height: 2px; background: linear-gradient(90deg, rgba(7, 188, 202, 0.5), rgba(7, 188, 202, 0.05) 50%, rgba(7, 188, 202, 0.5)); }
.clock { font-variant-numeric: tabular-nums; letter-spacing: 0.15em; }

/* ---- transitions ---- */
.swap-enter-active, .swap-leave-active { transition: opacity 0.45s ease, transform 0.45s ease; }
.swap-enter-from { opacity: 0; transform: scale(0.96); }
.swap-leave-to { opacity: 0; transform: scale(1.03); }
.title-enter-active, .title-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.title-enter-from { opacity: 0; transform: translateY(10px); }
.title-leave-to { opacity: 0; transform: translateY(-10px); }

@keyframes pulse-dot { 50% { opacity: 0.45; } }
@keyframes rise { from { transform: translateY(40px) scale(0.96); opacity: 0; } }
@keyframes eq { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
</style>
