<script setup>
import { ref } from 'vue'

// One uploadable display image (e.g. standby or after-video).
const props = defineProps({
  name: { type: String, required: true }, // API slot name: "standby" | "end"
  title: { type: String, required: true },
  hint: { type: String, default: '' },
  emptyText: { type: String, default: 'No image' },
  imageUrl: { type: String, default: '' },
})

const uploading = ref(false)
const error = ref('')
const inputKey = ref(0)

async function upload(e) {
  const file = e.target.files[0]
  if (!file) return
  error.value = ''
  uploading.value = true
  const fd = new FormData()
  fd.append('image', file)
  try {
    const res = await fetch(`/api/settings/images/${props.name}`, { method: 'PUT', body: fd })
    if (!res.ok) error.value = (await res.json().catch(() => ({}))).error || `Upload failed (HTTP ${res.status})`
  } catch {
    error.value = 'Upload failed: cannot reach server.'
  } finally {
    uploading.value = false
    inputKey.value++ // reset the file input
  }
}

async function remove() {
  if (!confirm(`Remove the ${props.title.toLowerCase()}?`)) return
  await fetch(`/api/settings/images/${props.name}`, { method: 'DELETE' })
}
</script>

<template>
  <div class="slot">
    <div class="head">
      <strong>{{ title }}</strong>
      <span v-if="hint" class="muted small">{{ hint }}</span>
    </div>
    <div class="preview">
      <img v-if="imageUrl" :src="imageUrl" :alt="title" />
      <span v-else class="muted small">{{ emptyText }}</span>
    </div>
    <div class="actions">
      <label class="file-btn" :class="{ disabled: uploading }">
        {{ uploading ? 'Uploading…' : imageUrl ? 'Replace' : 'Upload image' }}
        <input :key="inputKey" type="file" accept="image/*" :disabled="uploading" @change="upload" />
      </label>
      <button v-if="imageUrl" class="danger" @click="remove">Remove</button>
    </div>
    <slot />
    <p v-if="error" class="error">{{ error }}</p>
  </div>
</template>

<style scoped>
.slot { display: grid; gap: 10px; align-content: start; }
.head { display: grid; gap: 2px; }
.muted { color: #94a3b8; }
.small { font-size: 13px; }
.error { color: #fb7185; margin: 0; }
.preview {
  aspect-ratio: 16 / 9;
  display: grid;
  place-items: center;
  background: #000;
  border: 1px solid #1f2937;
  border-radius: 10px;
  overflow: hidden;
  text-align: center;
  padding: 8px;
}
.preview img { width: 100%; height: 100%; object-fit: contain; }
.actions { display: flex; gap: 8px; align-items: center; }
.file-btn { padding: 7px 14px; border-radius: 8px; background: #0891b2; color: #fff; cursor: pointer; }
.file-btn:hover { background: #0e7490; }
.file-btn.disabled { opacity: 0.5; cursor: not-allowed; }
.file-btn input { display: none; }
button { padding: 7px 14px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #fb7185; cursor: pointer; }
</style>
