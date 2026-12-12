<script setup>
// The launch card shown on the Sunmi after a scan (and as a preview in Admin).
// Designed at 1080×1080 and scaled to `size`, so it looks the same everywhere.
//   JobGiga | HRGiga logos · text (e.g. "Thank you") · the launcher's photo ·
//   "Launched by <name>". Anything left empty is simply not shown.
import jobgigaLogo from '../../assets/jobgiga-logo-dark.svg'
import hrgigaLogo from '../../assets/hrgiga-logo-dark.png'

const props = defineProps({
  text: { type: String, default: '' },
  photo: { type: String, default: '' },
  name: { type: String, default: '' },
  size: { type: Number, default: 1080 }, // shown size in px
})
const DESIGN = 1080
</script>

<template>
  <div
    class="launch-card"
    :style="{ width: `${props.size}px`, height: `${props.size}px`, borderRadius: `${props.size * 0.0228}px` }"
  >
    <div class="face" :style="{ transform: `scale(${props.size / DESIGN})` }">
      <div class="logos">
        <img class="jg" :src="jobgigaLogo" alt="JobGiga" />
        <span class="divider"></span>
        <img class="hrg" :src="hrgigaLogo" alt="HRGiga" />
      </div>
      <h3 v-if="props.text" class="text">{{ props.text }}</h3>
      <div v-if="props.photo" class="photo"><img :src="props.photo" :alt="props.name" /></div>
      <div v-if="props.name" class="by">
        <small>Launched by</small>
        <strong>{{ props.name }}</strong>
      </div>
    </div>
  </div>
</template>

<style scoped>
.launch-card {
  position: relative;
  overflow: hidden;
  flex-shrink: 0;
  background:
    radial-gradient(ellipse 70% 55% at 50% 0%, rgba(7, 188, 202, 0.1), transparent 70%),
    linear-gradient(150deg, #fbfcfd 0%, #eef2f6 50%, #e1e7ee 100%);
}
.face {
  position: absolute;
  left: 0;
  top: 0;
  width: 1080px;
  height: 1080px;
  transform-origin: 0 0;
  box-sizing: border-box;
  padding: 80px 90px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 44px;
  text-align: center;
  font-family: Inter, Roboto, 'Segoe UI', system-ui, sans-serif;
}

.logos { display: flex; align-items: center; gap: 48px; }
.logos img { display: block; width: auto; }
.jg { height: 84px; }
.hrg { height: 70px; }
.divider { width: 2px; height: 86px; background: rgba(23, 28, 47, 0.15); }

.text {
  margin: 0;
  max-width: 100%;
  font-size: 78px;
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: -0.01em;
  color: #3d7f93;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.photo {
  width: 400px;
  height: 400px;
  flex-shrink: 0;
  border-radius: 50%;
  padding: 12px;
  background: #fff;
  box-shadow: 0 0 0 5px #07bcca, 0 24px 48px rgba(18, 48, 58, 0.25);
}
.photo img { display: block; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; }

.by { display: grid; gap: 14px; max-width: 100%; }
.by small {
  font: 600 26px/1 'Roboto Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: #3d7f93;
}
.by strong {
  font-size: 60px;
  font-weight: 600;
  line-height: 1.15;
  color: #12303a;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
