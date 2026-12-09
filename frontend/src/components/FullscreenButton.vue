<script setup>
defineProps({ active: Boolean })
defineEmits(['click'])
</script>

<template>
  <button
    type="button"
    class="fs-btn"
    :aria-label="active ? 'Exit fullscreen' : 'Enter fullscreen'"
    :title="active ? 'Exit fullscreen' : 'Fullscreen'"
    @click.stop="$emit('click')"
    @pointerdown.stop
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <!-- arrows out / arrows in -->
      <path v-if="!active" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
      <path v-else d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
    <span>{{ active ? 'Exit' : 'Fullscreen' }}</span>
  </button>
</template>

<style scoped>
.fs-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  font-size: 14px;
  letter-spacing: 0.04em;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.fs-btn:hover { background: rgba(255, 255, 255, 0.16); }
.fs-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
