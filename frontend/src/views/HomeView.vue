<script setup>
import { ref, onMounted } from 'vue'

const health = ref(null)

// Which version is live: bump "version" in package.json on each deploy.
const version = `v${__APP_VERSION__}`
const updated = __BUILD_TIME__
  ? new Date(__BUILD_TIME__).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    })
  : 'dev'
const error = ref('')

onMounted(async () => {
  try {
    const res = await fetch('/api/health')
    health.value = await res.json()
  } catch (e) {
    error.value = e.message
  }
})

const screens = [
  { path: '/scanner', title: '1 · Scanner', desc: 'Open on the Sunmi Flex (fullscreen, portrait). Hand-scan animation.' },
  { path: '/display', title: '2 · Display', desc: 'Plays the active item\'s video when a scan completes.' },
  { path: '/admin', title: '3 · Admin', desc: 'Connection status, test scan, and add items (image + video).' },
]
</script>

<template>
  <main>
    <h1>Gimmick</h1>
    <p class="muted">
      Backend: <b :class="health?.backend?.status === 'ok' ? 'ok' : 'bad'">{{ health?.backend?.status ?? (error ? 'down' : '…') }}</b>
      · Database: <b :class="health?.database?.status === 'ok' ? 'ok' : 'bad'">{{ health?.database?.status ?? '…' }}</b>
      · Updated: <b class="ver">{{ version }}</b> <span class="when">{{ updated }}</span>
    </p>
    <RouterLink v-for="s in screens" :key="s.path" :to="s.path" class="screen">
      <strong>{{ s.title }}</strong>
      <span class="muted">{{ s.desc }}</span>
      <code>{{ s.path }}</code>
    </RouterLink>
  </main>
</template>

<style scoped>
main { max-width: 560px; margin: 64px auto; padding: 0 24px; }
h1 { margin: 0 0 4px; }
.muted { color: #94a3b8; }
.ok { color: #34d399; }
.bad { color: #fb7185; }
.ver { color: #22d3ee; }
.when { color: #cbd5e1; }
.screen { display: grid; gap: 4px; padding: 16px 18px; margin-top: 12px; border: 1px solid #1f2937; border-radius: 12px; background: #111827; color: inherit; text-decoration: none; }
.screen:hover { border-color: #22d3ee; }
code { color: #22d3ee; font-size: 13px; }
</style>
