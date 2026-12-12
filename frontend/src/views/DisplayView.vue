<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRealtime } from '../lib/realtime'
import { useFullscreen } from '../lib/fullscreen'
import FullscreenButton from '../components/FullscreenButton.vue'
import ScanMirror from '../components/scanner/ScanMirror.vue'
import { scanSound } from '../lib/scanSound'

const fullscreen = useFullscreen()

// In fullscreen the button hides; moving the mouse shows it for a few seconds.
const mouseActive = ref(false)
let mouseTimer = 0
function onMouseMove() {
  mouseActive.value = true
  clearTimeout(mouseTimer)
  mouseTimer = setTimeout(() => (mouseActive.value = false), 2500)
}
onBeforeUnmount(() => clearTimeout(mouseTimer))
const showControls = computed(() => !fullscreen.isFullscreen.value || mouseActive.value)

// Live mirror of the scan on the Sunmi (shown over the standby image).
const mirror = ref(null)

// The Fullscreen button sits on the same 1920×1080 stage as the scan mirror,
// matching its "Live from scanner" pill in size and height. While the mirror
// is up, the button moves into the mirror's top bar, right of the pill.
const STAGE_W = 1920
const STAGE_H = 1080
const stageScale = ref(1)
const fitStage = () => (stageScale.value = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H))
onMounted(() => {
  fitStage()
  window.addEventListener('resize', fitStage)
})
onBeforeUnmount(() => window.removeEventListener('resize', fitStage))
const showFs = computed(() => fullscreen.supported && showControls.value)
const mirrorUp = computed(() => !!mirror.value?.visible)

const { connected, playing, activeItem, settings, send } = useRealtime('display', {
  onMessage(msg) {
    if (msg.type === 'reset') return resetScreen()
    if (msg.type !== 'scanning') return
    if (msg.state === 'start') mirror.value?.start(msg.hold)
    else mirror.value?.cancel()
  },
})

const video = ref(null)
const started = ref(false) // a click is needed once so the browser allows sound
const visible = ref(false)
const needsSound = ref(false)
let currentScan = null

// After-video image: shown for settings.endImageSeconds once a video finishes.
const showEnd = ref(false)
let endTimer = 0
function hideEnd() {
  clearTimeout(endTimer)
  showEnd.value = false
}
onBeforeUnmount(() => clearTimeout(endTimer))

// Keep the active item's video loaded in the background so it starts instantly.
function preload() {
  const v = video.value
  const src = activeItem.value?.videoUrl
  if (!v || !src || currentScan) return
  if (v.getAttribute('src') !== src) {
    v.src = src
    v.load()
  }
}
watch(activeItem, preload)
onMounted(preload)

// A scan finished: let the mirror show "scan complete" for a moment, count
// down (seconds set in Admin), then crossfade into the video.
let pendingScan = null
watch(playing, async (p) => {
  if (p?.item && p.scanId !== currentScan && p.scanId !== pendingScan) {
    pendingScan = p.scanId
    const stopped = () => pendingScan !== p.scanId || playing.value?.scanId !== p.scanId
    await mirror.value?.complete()
    if (stopped()) return
    await mirror.value?.countdown(settings.value.countdownSeconds ?? 10)
    if (stopped()) return // reset or stopped during the countdown
    pendingScan = null
    start(p)
    mirror.value?.hide()
  } else if (!p) {
    pendingScan = null
    mirror.value?.hide()
    if (currentScan) stop()
  }
})

async function start(p) {
  const v = video.value
  hideEnd()
  currentScan = p.scanId
  if (v.getAttribute('src') !== p.item.videoUrl) v.src = p.item.videoUrl
  v.currentTime = 0
  visible.value = true
  try {
    v.muted = false
    await v.play()
    needsSound.value = false
  } catch {
    // Browser blocked sound (no click yet): play muted instead of not at all.
    try {
      v.muted = true
      await v.play()
      needsSound.value = true
    } catch {
      finish()
    }
  }
}

// Tell the server the video is done so the Sunmi returns to the scan screen.
// When the video played to the end, show the after-video image (if one is set).
function finish(completed = false) {
  if (!currentScan) return
  send({ type: 'ended', scanId: currentScan, completed })
  const { endImageUrl, endImageSeconds } = settings.value
  if (completed && endImageUrl) {
    showEnd.value = true // appears under the video before it fades out: no flash
    clearTimeout(endTimer)
    endTimer = setTimeout(() => (showEnd.value = false), endImageSeconds * 1000)
  }
  stop()
}

// Admin pressed "Reset screens": drop the scan mirror, video and after-video
// image, back to the standby image.
function resetScreen() {
  pendingScan = null
  hideEnd()
  mirror.value?.abort()
  if (currentScan) stop()
}

function stop() {
  currentScan = null
  visible.value = false
  const v = video.value
  v.pause()
  v.currentTime = 0
  preload()
}

function onError() {
  if (currentScan) finish(false)
}

function begin() {
  started.value = true
  scanSound.unlock() // the click also turns on the scan sounds
}

function unmute() {
  video.value.muted = false
  needsSound.value = false
}
</script>

<template>
  <div class="display" :class="{ 'show-cursor': showControls }" @mousemove="onMouseMove">
    <!-- Layers, bottom to top: standby image → after-video image → video. -->
    <Transition name="fade">
      <img
        v-if="settings.standbyImageUrl"
        :key="settings.standbyImageUrl"
        class="layer"
        :src="settings.standbyImageUrl"
        alt=""
      />
    </Transition>
    <!-- Always in the page (when set) so it's already loaded when the video ends. -->
    <img
      v-if="settings.endImageUrl"
      class="layer end"
      :class="{ show: showEnd }"
      :src="settings.endImageUrl"
      alt=""
    />

    <video
      ref="video"
      :class="{ show: visible }"
      playsinline
      preload="auto"
      @ended="finish(true)"
      @error="onError"
    ></video>

    <ScanMirror ref="mirror">
      <template #controls>
        <FullscreenButton
          v-if="showFs && mirrorUp"
          class="fs"
          :active="fullscreen.isFullscreen.value"
          @click="fullscreen.toggle"
        />
      </template>
    </ScanMirror>

    <div v-if="!started" class="start" @click="begin">
      <div class="start-box">
        <h1>Video display</h1>
        <p>Click anywhere to start.<br />This turns on sound.</p>
        <small>Use the Fullscreen button (top right) for fullscreen.</small>
      </div>
    </div>

    <div
      v-if="showFs && !mirrorUp"
      class="fs-stage"
      :style="{ transform: `translate(-50%, -50%) scale(${stageScale})` }"
    >
      <FullscreenButton class="fs" :active="fullscreen.isFullscreen.value" @click="fullscreen.toggle" />
    </div>

    <button v-if="needsSound && visible" class="sound" @click.stop="unmute">🔊 Tap for sound</button>

    <div v-if="!connected" class="offline">● Reconnecting to server…</div>
  </div>
</template>

<style scoped>
.display {
  position: fixed;
  inset: 0;
  background: #000;
  overflow: hidden;
  cursor: none;
}
.display.show-cursor { cursor: default; }
/* Fullscreen button: same height (40px) and text size (18px) as the scan
   mirror's "Live from scanner" pill, on the same scaled stage. */
.fs-stage {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 1920px;
  height: 1080px;
  transform-origin: center;
  pointer-events: none;
  z-index: 10;
}
.fs-stage .fs {
  position: absolute;
  top: 52px; /* the pill's top bar */
  right: 72px;
  pointer-events: auto;
}
.display .fs {
  height: 40px;
  min-height: 0;
  padding: 0 18px;
  gap: 10px;
  font: 600 18px/1 'Roboto Mono', ui-monospace, 'SF Mono', Menlo, monospace; /* the pill's font */
  letter-spacing: 0.04em;
  text-transform: none;
  color: #fff;
  background: rgba(0, 0, 0, 0.5);
}
.display .fs :deep(svg) { width: 20px; height: 20px; }
video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #000;
  opacity: 0;
  transition: opacity 0.25s;
}
video.show { opacity: 1; }
.layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.layer.end { opacity: 0; transition: opacity 0.4s; }
.layer.end.show { opacity: 1; transition: none; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.4s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

.start {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.85);
  cursor: pointer;
}
.start-box { text-align: center; color: #e5e7eb; }
.start-box h1 { margin: 0 0 12px; font-size: 32px; }
.start-box p { margin: 0 0 16px; font-size: 18px; line-height: 1.5; opacity: 0.85; }
.start-box small { opacity: 0.5; }

.sound {
  position: absolute;
  right: 24px;
  bottom: 24px;
  padding: 12px 18px;
  border-radius: 999px;
  border: 0;
  background: rgba(255, 255, 255, 0.9);
  cursor: pointer;
}
.offline {
  position: absolute;
  top: 16px;
  left: 16px;
  color: #fb7185;
  font-size: 14px;
}
</style>
