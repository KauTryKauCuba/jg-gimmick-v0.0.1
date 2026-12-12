<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRealtime } from '../lib/realtime'
import ImageSlot from '../components/ImageSlot.vue'
import FilePick from '../components/FilePick.vue'
import LaunchCard from '../components/scanner/LaunchCard.vue'
import { fmtDur } from '../lib/format'

const logs = ref([])
const items = ref([])

const { connected, presence, playing, settings, rtt, send } = useRealtime('admin', {
  onMessage(msg) {
    if (msg.type === 'log') logs.value = [msg, ...logs.value].slice(0, 100)
    if (msg.type === 'items_changed') loadItems()
  },
})

// Clock for "last seen" / "connected for" labels.
const now = ref(Date.now())
const clock = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(clock))

const scanners = computed(() => presence.value.filter((c) => c.role === 'scanner'))
const displays = computed(() => presence.value.filter((c) => c.role === 'display'))
const linkOk = computed(() => connected.value && scanners.value.length > 0 && displays.value.length > 0)

const devices = computed(() => [
  { label: 'Sunmi scanner', path: '/scanner', clients: scanners.value },
  { label: 'Video display', path: '/display', clients: displays.value },
])

function ago(t) {
  const s = Math.max(0, Math.round((now.value - new Date(t).getTime()) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function deviceName(ua) {
  if (/sunmi/i.test(ua)) return 'Sunmi'
  if (/android/i.test(ua)) return 'Android'
  if (/iphone|ipad/i.test(ua)) return 'iOS'
  if (/mac os/i.test(ua)) return 'Mac'
  if (/windows/i.test(ua)) return 'Windows'
  if (/linux/i.test(ua)) return 'Linux'
  return 'Browser'
}

function time(t) {
  return new Date(t).toLocaleTimeString()
}

// ---- items ----
async function loadItems() {
  const res = await fetch('/api/items')
  if (res.ok) items.value = await res.json()
}
onMounted(loadItems)

// Multipart upload with progress. Resolves to an error message, or '' on success.
function sendForm(method, url, fd, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve('')
      try { resolve(JSON.parse(xhr.responseText).error) } catch { resolve(`Upload failed (HTTP ${xhr.status})`) }
    }
    xhr.onerror = () => resolve('Upload failed: cannot reach server.')
    xhr.send(fd)
  })
}

// A local preview URL for a picked photo (freed when replaced or on leave).
function usePickedUrl(getFile) {
  const url = ref('')
  watch(getFile, (f) => {
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = f ? URL.createObjectURL(f) : ''
  })
  onBeforeUnmount(() => url.value && URL.revokeObjectURL(url.value))
  return url
}

const DEFAULT_CARD_TEXT = 'Thank you'
const emptyForm = () => ({ name: '', video: null, cardText: DEFAULT_CARD_TEXT, launcherName: '', launcher: null })
const form = reactive(emptyForm())
const formPhoto = usePickedUrl(() => form.launcher)
const formKey = ref(0)
const uploading = ref(false)
const uploadPct = ref(0)
const uploadError = ref('')

async function upload() {
  uploadError.value = ''
  if (!form.name.trim() || !form.video) {
    uploadError.value = 'Name and video are required.'
    return
  }
  const fd = new FormData()
  fd.append('name', form.name.trim())
  fd.append('video', form.video)
  fd.append('cardText', form.cardText.trim())
  if (form.launcherName.trim()) fd.append('launcherName', form.launcherName.trim())
  if (form.launcher) fd.append('launcher', form.launcher)

  uploading.value = true
  uploadPct.value = 0
  const err = await sendForm('POST', '/api/items', fd, (p) => (uploadPct.value = p))
  uploading.value = false
  if (err) {
    uploadError.value = err
    return
  }
  Object.assign(form, emptyForm())
  formKey.value++ // remount the form: clears file inputs and previews
  loadItems()
}

// ---- edit an item (one at a time) ----
const editId = ref(null)
const edit = reactive({
  name: '', video: null, cardText: '', launcherName: '', launcher: null, removeLauncher: false,
  busy: false, pct: 0, error: '',
})
const editPhoto = usePickedUrl(() => edit.launcher)

function startEdit(it) {
  Object.assign(edit, {
    name: it.name, video: null, cardText: it.cardText ?? DEFAULT_CARD_TEXT, launcherName: it.launcherName ?? '',
    launcher: null, removeLauncher: false, busy: false, pct: 0, error: '',
  })
  editId.value = it.id
}

// What the card will look like after saving.
const editPreviewPhoto = (it) => (edit.launcher ? editPhoto.value : edit.removeLauncher ? '' : it.launcherUrl)

async function saveEdit(it) {
  edit.error = ''
  const name = edit.name.trim()
  if (!name) {
    edit.error = 'Name cannot be empty.'
    return
  }
  // Only send what changed.
  const fd = new FormData()
  if (name !== it.name) fd.append('name', name)
  if (edit.video) fd.append('video', edit.video)
  const cardText = edit.cardText.trim()
  if (cardText !== it.cardText) fd.append('cardText', cardText)
  const launcherName = edit.launcherName.trim()
  if (launcherName !== it.launcherName) fd.append('launcherName', launcherName)
  if (edit.launcher) fd.append('launcher', edit.launcher)
  else if (edit.removeLauncher) fd.append('removeLauncher', '1')
  if (![...fd.keys()].length) {
    editId.value = null
    return
  }
  edit.busy = true
  edit.pct = 0
  const err = await sendForm('PATCH', `/api/items/${it.id}`, fd, (p) => (edit.pct = p))
  edit.busy = false
  if (err) {
    edit.error = err
    return
  }
  editId.value = null
  loadItems()
}

async function activate(it) {
  await fetch(`/api/items/${it.id}/activate`, { method: 'POST' })
  loadItems()
}

async function remove(it) {
  if (!confirm(`Delete "${it.name}"? Its image and video will be removed.`)) return
  await fetch(`/api/items/${it.id}`, { method: 'DELETE' })
  loadItems()
}

const previewId = ref(null)
const activeItem = computed(() => items.value.find((i) => i.active))

// Video length per item id, read from the thumbnail's metadata.
const durations = reactive({})

// ---- display images / timings ----
// A number-of-seconds setting, kept in sync with the server (and other admin tabs).
function useSecondsSetting(key, url) {
  const value = ref(0)
  const error = ref('')
  watch(() => settings.value[key], (v) => (value.value = v), { immediate: true })
  async function save() {
    error.value = ''
    // An emptied box isn't 0 (that would turn the countdown off): put the saved value back.
    if (value.value === '' || !Number.isFinite(Number(value.value))) {
      value.value = settings.value[key]
      return
    }
    const seconds = Math.round(Number(value.value))
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seconds }),
    })
    if (!res.ok) {
      error.value = (await res.json().catch(() => ({}))).error || 'Could not save'
      value.value = settings.value[key]
    }
  }
  return { value, error, save }
}
const { value: endSeconds, error: endSecondsError, save: saveEndSeconds } =
  useSecondsSetting('endImageSeconds', '/api/settings/end-image-seconds')
const { value: countdownSeconds, error: countdownError, save: saveCountdown } =
  useSecondsSetting('countdownSeconds', '/api/settings/countdown-seconds')
</script>

<template>
  <div class="admin">
    <header>
      <div>
        <h1>Gimmick control</h1>
        <p class="muted">Screen 3: check connections and manage items</p>
      </div>
      <nav>
        <a href="/scanner" target="_blank">Open scanner ↗</a>
        <a href="/display" target="_blank">Open display ↗</a>
      </nav>
    </header>

    <!-- Connection -->
    <section class="card">
      <div class="card-head">
        <h2>Connection</h2>
        <span class="pill" :class="linkOk ? 'ok' : 'bad'">
          {{ linkOk ? 'Sunmi ↔ Display connected' : 'Not fully connected' }}
        </span>
      </div>

      <div class="devices">
        <div class="device">
          <div class="device-top">
            <span class="dot" :class="{ on: connected }"></span>
            <strong>Server</strong>
          </div>
          <div class="muted small">
            {{ connected ? `Online · ${rtt ?? '–'} ms` : 'Offline. Reconnecting…' }}
          </div>
        </div>

        <div v-for="d in devices" :key="d.label" class="device">
          <div class="device-top">
            <span class="dot" :class="{ on: d.clients.length > 0 }"></span>
            <strong>{{ d.label }}</strong>
            <span v-if="d.clients.length > 1" class="tag">{{ d.clients.length }} open</span>
          </div>
          <div v-if="d.clients.length === 0" class="muted small">
            Offline. Open <a :href="d.path" target="_blank">{{ d.path }}</a>
          </div>
          <div v-for="c in d.clients" :key="c.id" class="muted small">
            {{ deviceName(c.userAgent) }} · {{ c.ip }} · {{ c.rtt }} ms · up {{ ago(c.connectedAt) }}
            · seen {{ ago(c.lastSeen) }} ago
          </div>
        </div>
      </div>

      <div class="now">
        <div>
          <span class="muted">Now playing:&nbsp;</span>
          <strong v-if="playing">{{ playing.item.name }}</strong>
          <span v-else class="muted">nothing</span>
          <div class="small">
            <span class="muted">Next scan plays:&nbsp;</span>
            <strong v-if="activeItem">{{ activeItem.name }}</strong>
            <span v-else class="error">no active item</span>
          </div>
        </div>
        <div class="actions">
          <button class="primary" :disabled="!connected" @click="send({ type: 'scan' })">Test scan</button>
          <button :disabled="!playing" @click="send({ type: 'stop' })">Stop video</button>
          <button
            :disabled="!connected"
            title="Stop any video and put the Sunmi and display back to the ready screen"
            @click="send({ type: 'reset' })"
          >Reset screens</button>
        </div>
      </div>
    </section>

    <!-- Display images -->
    <section class="card">
      <div class="card-head">
        <h2>Display images</h2>
        <span class="muted small">Standby image → scan → countdown → video → after-video image → standby image</span>
      </div>
      <div class="slots">
        <ImageSlot
          name="standby"
          title="1. Before scan (standby)"
          hint="Shown while waiting for a scan"
          empty-text="No image. The display is black while waiting."
          :image-url="settings.standbyImageUrl"
        />
        <ImageSlot
          name="end"
          title="2. After video"
          hint="Shown when the video finishes, then back to standby"
          empty-text="No image. Goes straight back to standby."
          :image-url="settings.endImageUrl"
        >
          <label class="seconds">
            Show for
            <input
              v-model="endSeconds"
              type="number"
              min="1"
              max="600"
              @change="saveEndSeconds"
              @keyup.enter="$event.target.blur()"
            />
            seconds
          </label>
          <p v-if="endSecondsError" class="error">{{ endSecondsError }}</p>
        </ImageSlot>
      </div>
      <p class="muted small tip">
        Best size: <b>1920×1080 px</b> (16:9), JPG or PNG, under 2 MB. Use 3840×2160 only if the TV is 4K.
      </p>
      <div class="countdown-setting">
        <label class="seconds">
          Countdown on the TV before the video
          <input
            v-model="countdownSeconds"
            type="number"
            min="0"
            max="60"
            @change="saveCountdown"
            @keyup.enter="$event.target.blur()"
          />
          seconds (0 = no countdown)
        </label>
        <p v-if="countdownError" class="error">{{ countdownError }}</p>
      </div>
    </section>

    <div class="grid">
      <!-- Items -->
      <section class="card">
        <div class="card-head">
          <h2>Items</h2>
          <span class="muted small">The <b>active</b> item plays when someone scans</span>
        </div>

        <form :key="formKey" class="upload" @submit.prevent="upload">
          <div class="card-form">
            <div class="fields">
              <input v-model="form.name" placeholder="Item name" maxlength="100" />
              <FilePick kind="video" @pick="form.video = $event">
                Video: plays on the TV · best <b>MP4 (H.264), 1920×1080</b>
              </FilePick>
              <label>
                Card text (shown on the Sunmi card)
                <input v-model="form.cardText" placeholder="e.g. Thank you" maxlength="100" />
              </label>
              <label>
                Launched by (optional)
                <input v-model="form.launcherName" placeholder="Person's name" maxlength="100" />
              </label>
              <FilePick kind="image" @pick="form.launcher = $event">
                Launcher photo (optional): shown round on the card · <b>600×600 px</b> or larger, square, face centred
              </FilePick>
            </div>
            <figure class="card-preview">
              <LaunchCard :size="240" :text="form.cardText.trim()" :photo="formPhoto" :name="form.launcherName.trim()" />
              <figcaption>Sunmi card preview (1080×1080)</figcaption>
            </figure>
          </div>
          <button class="primary" :disabled="uploading">
            {{ uploading ? `Uploading ${uploadPct}%` : 'Add item' }}
          </button>
          <div v-if="uploading" class="progress"><div :style="{ width: uploadPct + '%' }"></div></div>
          <p v-if="uploadError" class="error">{{ uploadError }}</p>
        </form>

        <p v-if="items.length === 0" class="muted">No items yet. Add one above.</p>

        <div v-for="it in items" :key="it.id" class="item" :class="{ active: it.active }">
          <div class="thumbs">
            <figure>
              <LaunchCard :size="84" :text="it.cardText" :photo="it.launcherUrl" :name="it.launcherName" />
              <figcaption>Sunmi card</figcaption>
            </figure>
            <figure
              class="vthumb"
              :class="{ open: previewId === it.id }"
              title="Preview video"
              @click="previewId = previewId === it.id ? null : it.id"
            >
              <div class="frame">
                <video
                  :src="`${it.videoUrl}#t=1`"
                  preload="metadata"
                  muted
                  playsinline
                  @loadedmetadata="durations[it.id] = $event.target.duration"
                ></video>
                <span class="play">▶</span>
                <span v-if="durations[it.id]" class="dur">{{ fmtDur(durations[it.id]) }}</span>
              </div>
              <figcaption>TV video</figcaption>
            </figure>
          </div>
          <div class="item-body">
            <div class="item-title">
              <strong>{{ it.name }}</strong>
              <span v-if="it.active" class="pill ok">Active</span>
            </div>
            <div v-if="it.launcherName" class="muted small">Launched by {{ it.launcherName }}</div>
            <div class="actions">
              <button v-if="!it.active" @click="activate(it)">Set active</button>
              <button @click="previewId = previewId === it.id ? null : it.id">
                {{ previewId === it.id ? 'Hide video' : 'Preview video' }}
              </button>
              <button v-if="editId !== it.id" @click="startEdit(it)">Edit</button>
              <button class="danger" @click="remove(it)">Delete</button>
            </div>
          </div>
          <video v-if="previewId === it.id" :src="it.videoUrl" controls autoplay playsinline class="preview"></video>

          <form v-if="editId === it.id" class="upload edit" @submit.prevent="saveEdit(it)">
            <div class="card-form">
              <div class="fields">
                <label>
                  Name
                  <input v-model="edit.name" placeholder="Item name" maxlength="100" />
                </label>
                <FilePick kind="video" @pick="edit.video = $event">
                  Replace video (optional) · best <b>MP4 (H.264), 1920×1080</b>
                </FilePick>
                <label>
                  Card text (shown on the Sunmi card)
                  <input v-model="edit.cardText" placeholder="e.g. Thank you" maxlength="100" />
                </label>
                <label>
                  Launched by (optional)
                  <input v-model="edit.launcherName" placeholder="Person's name" maxlength="100" />
                </label>
                <FilePick kind="image" @pick="edit.launcher = $event">
                  {{ it.launcherUrl ? 'Replace launcher photo' : 'Launcher photo' }} (optional) · <b>600×600 px</b> or larger, square, face centred
                </FilePick>
                <label v-if="it.launcherUrl && !edit.launcher" class="check">
                  <input v-model="edit.removeLauncher" type="checkbox" />
                  Remove the launcher photo
                </label>
              </div>
              <figure class="card-preview">
                <LaunchCard
                  :size="240"
                  :text="edit.cardText.trim()"
                  :photo="editPreviewPhoto(it)"
                  :name="edit.launcherName.trim()"
                />
                <figcaption>Sunmi card preview (1080×1080)</figcaption>
              </figure>
            </div>
            <div class="actions">
              <button class="primary" :disabled="edit.busy">
                {{ edit.busy ? `Saving ${edit.pct}%` : 'Save changes' }}
              </button>
              <button type="button" :disabled="edit.busy" @click="editId = null">Cancel</button>
            </div>
            <div v-if="edit.busy" class="progress"><div :style="{ width: edit.pct + '%' }"></div></div>
            <p v-if="edit.error" class="error">{{ edit.error }}</p>
          </form>
        </div>
      </section>

      <!-- Log -->
      <section class="card">
        <div class="card-head"><h2>Live events</h2></div>
        <p v-if="logs.length === 0" class="muted">Events will appear here (connections, scans, playback).</p>
        <ul class="log">
          <li v-for="(l, i) in logs" :key="i" :class="l.level">
            <span class="muted">{{ time(l.time) }}</span> {{ l.text }}
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.admin { max-width: 1200px; margin: 0 auto; padding: 32px 24px 64px; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
h1 { margin: 0; font-size: 26px; }
h2 { margin: 0; font-size: 17px; }
nav { display: flex; gap: 16px; }
.muted { color: #94a3b8; }
.small { font-size: 13px; }
.error { color: #fb7185; margin: 0; }

.card { background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 20px; margin-bottom: 20px; }
.card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: 3fr 2fr; gap: 20px; align-items: start; }
.grid .card { margin-bottom: 0; }
@media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }

.pill { padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.pill.ok { background: rgba(52, 211, 153, 0.15); color: #34d399; }
.pill.bad { background: rgba(251, 113, 133, 0.15); color: #fb7185; }
.tag { font-size: 11px; background: #1f2937; padding: 2px 8px; border-radius: 999px; color: #fbbf24; }

.devices { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
.device { background: #0b1220; border: 1px solid #1f2937; border-radius: 10px; padding: 12px 14px; }
.device-top { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.dot { width: 10px; height: 10px; border-radius: 50%; background: #fb7185; flex-shrink: 0; }
.dot.on { background: #34d399; box-shadow: 0 0 8px #34d399; }

.now { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 16px; padding-top: 16px; border-top: 1px solid #1f2937; flex-wrap: wrap; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }

button { padding: 7px 14px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #e5e7eb; cursor: pointer; }
button:hover:not(:disabled) { background: #273449; }
button:disabled { opacity: 0.45; cursor: not-allowed; }
button.primary { background: #0891b2; border-color: #0891b2; color: #fff; }
button.primary:hover:not(:disabled) { background: #0e7490; }
button.danger { color: #fb7185; }

.slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 24px; }
.seconds { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #94a3b8; }
.seconds input { width: 72px; padding: 6px 8px; border-radius: 8px; border: 1px solid #334155; background: #111827; color: #e5e7eb; }
.tip { margin: 16px 0 0; }
.countdown-setting { margin-top: 20px; padding-top: 16px; border-top: 1px solid #1f2937; display: grid; gap: 6px; }
.upload { display: grid; gap: 10px; padding: 14px; background: #0b1220; border: 1px dashed #334155; border-radius: 10px; margin-bottom: 16px; }
.upload input:not([type='file']) { padding: 8px 10px; border-radius: 8px; border: 1px solid #334155; background: #111827; color: #e5e7eb; }
.upload label { display: grid; gap: 4px; font-size: 13px; color: #94a3b8; }
.upload label.check { display: flex; align-items: center; gap: 8px; }
.card-form { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.card-form .fields { flex: 1; min-width: 260px; display: grid; gap: 10px; }
.card-preview .launch-card { box-shadow: 0 0 0 1px #334155; }
.progress { height: 6px; background: #1f2937; border-radius: 6px; overflow: hidden; }
.progress div { height: 100%; background: #22d3ee; transition: width 0.2s; }

.item { display: flex; flex-wrap: wrap; gap: 14px; padding: 12px; border: 1px solid #1f2937; border-radius: 10px; margin-bottom: 10px; }
.item.active { border-color: #34d399; }
figure { margin: 0; display: grid; gap: 4px; justify-items: center; }
figcaption { font-size: 11px; color: #94a3b8; }
.thumbs { display: flex; gap: 10px; flex-shrink: 0; align-items: start; }
.thumbs img { width: 84px; height: 84px; object-fit: cover; border-radius: 8px; background: #0b1220; }
.vthumb { cursor: pointer; }
.vthumb .frame { position: relative; width: 150px; height: 84px; border-radius: 8px; overflow: hidden; background: #000; border: 1px solid #1f2937; }
.vthumb.open .frame { border-color: #22d3ee; }
.vthumb video { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; }
.vthumb .play {
  position: absolute; left: 50%; top: 50%; width: 32px; height: 32px; margin: -16px 0 0 -16px;
  display: grid; place-items: center; border-radius: 50%; font-size: 12px; padding-left: 2px;
  background: rgba(0, 0, 0, 0.55); color: #fff; transition: background 0.15s;
}
.vthumb:hover .play { background: #0891b2; }
.vthumb .dur { position: absolute; right: 5px; bottom: 4px; padding: 1px 5px; border-radius: 4px; font-size: 11px; background: rgba(0, 0, 0, 0.7); color: #fff; }

.item-body { flex: 1; display: grid; gap: 8px; align-content: start; min-width: 0; }
.item-title { display: flex; align-items: center; gap: 8px; }
.upload.edit { flex-basis: 100%; margin-bottom: 0; }
.preview { flex-basis: 100%; width: 100%; max-height: 380px; border-radius: 8px; background: #000; }

.log { list-style: none; margin: 0; padding: 0; max-height: 520px; overflow: auto; font-size: 13px; font-family: ui-monospace, Menlo, monospace; }
.log li { padding: 5px 0; border-bottom: 1px solid #1a2333; }
.log li.warn { color: #fbbf24; }
.log li.error { color: #fb7185; }
</style>
