<script setup>
// The hand print: src/assets/hand-print.png used as a mask and tinted with
// the scanner colours. Static: the scanner only moves/fades its container.
// The mask comes from scripts/hand-print-source.png via scripts/make-hand-mask.py;
// placement and fingertips are in lib/palm.js.
import handPrint from '../../assets/hand-print.png'

defineProps({
  variant: { type: String, default: 'dim' }, // dim (at rest) | bright (scanned)
})

const maskStyle = {
  WebkitMaskImage: `url(${handPrint})`,
  maskImage: `url(${handPrint})`,
}
</script>

<template>
  <div class="print" :class="variant" aria-hidden="true">
    <div class="ink" :style="maskStyle"></div>
  </div>
</template>

<style scoped>
/* Glow lives on the wrapper: a filter on the masked element itself would be masked away. */
.print { pointer-events: none; }
.ink {
  width: 100%;
  height: 100%;
  -webkit-mask-size: 100% 100%;
  mask-size: 100% 100%;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
}
.dim .ink {
  background: linear-gradient(180deg, #07bcca 0%, #0aa9b6 60%, #008990 100%);
  opacity: 0.42;
}
/* Tight glow keeps the ridge gaps dark; the wide one gives the halo. */
.bright { filter: drop-shadow(0 0 1.5px rgba(79, 245, 200, 0.55)) drop-shadow(0 0 14px rgba(7, 188, 202, 0.35)); }
.bright .ink { background: linear-gradient(180deg, #d6fff5 0%, #7dfadb 35%, #4ff5c8 70%, #1fd6c4 100%); }
</style>
