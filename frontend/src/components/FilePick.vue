<script setup>
import { ref, onBeforeUnmount } from 'vue'
import { fmtBytes, fmtDur } from '../lib/format'

// A file input that previews the picked image/video and shows its size,
// so it can be checked before uploading. Remount (change :key) to clear it.
const props = defineProps({
  kind: { type: String, required: true }, // "image" | "video"
})
const emit = defineEmits(['pick'])

const url = ref('')
const size = ref('')
const info = ref('')

function onChange(e) {
  const file = e.target.files[0] || null
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = file ? URL.createObjectURL(file) : ''
  size.value = file ? fmtBytes(file.size) : ''
  info.value = ''
  emit('pick', file)
}

function onImage(e) {
  info.value = `${e.target.naturalWidth}×${e.target.naturalHeight} px`
}

function onVideo(e) {
  const v = e.target
  info.value = `${v.videoWidth}×${v.videoHeight} · ${fmtDur(v.duration)}`
}

onBeforeUnmount(() => url.value && URL.revokeObjectURL(url.value))
</script>

<template>
  <div class="pick">
    <label>
      <span><slot /></span>
      <input type="file" :accept="props.kind === 'image' ? 'image/*' : 'video/*'" @change="onChange" />
    </label>
    <figure v-if="url">
      <img v-if="props.kind === 'image'" :src="url" alt="" @load="onImage" />
      <video v-else :src="url" controls playsinline preload="metadata" @loadedmetadata="onVideo"></video>
      <figcaption>{{ [info, size].filter(Boolean).join(' · ') }}</figcaption>
    </figure>
  </div>
</template>

<style scoped>
.pick { display: grid; gap: 8px; }
label { display: grid; gap: 4px; font-size: 13px; color: #94a3b8; }
figure { margin: 0; display: grid; gap: 4px; justify-items: start; }
figcaption { font-size: 11px; color: #94a3b8; }
img, video { height: 120px; max-width: 100%; object-fit: contain; border-radius: 8px; background: #000; }
</style>
