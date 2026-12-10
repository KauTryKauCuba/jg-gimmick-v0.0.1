import { ref } from 'vue'
import { TIPS } from './palm'

// Scan progress (0–1), shared by the scanner and the display's live mirror.
// It drives the animation through the CSS variable --p instead of re-rendering,
// so the scan stays smooth. `el` is a ref (element or component), or a function
// returning the elements to update: put --p only on the parts that use it, since
// changing it makes the browser restyle everything inside that element every frame.
export function useScanProgress(el) {
  const targets = typeof el === 'function' ? el : () => [el.value?.$el ?? el.value]
  const percent = ref(0)
  const litTips = ref([]) // finger ids the beam has passed
  let value = 0
  let raf = 0

  function set(v) {
    value = v
    const p = v.toFixed(4)
    for (const t of targets()) t?.style?.setProperty('--p', p)
    const pc = Math.round(v * 100)
    if (pc !== percent.value) percent.value = pc
    const lit = TIPS.filter((t) => v >= t.p).map((t) => t.id)
    if (lit.length !== litTips.value.length) litTips.value = lit
  }

  // Run from 0 to 1 over `ms`, then call onDone.
  function run(ms, onDone) {
    cancelAnimationFrame(raf)
    set(0)
    const t0 = performance.now()
    const tick = (now) => {
      set(Math.min(1, (now - t0) / ms))
      if (value >= 1) onDone?.()
      else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
  }

  // Smoothly run back to 0 (when a scan is cancelled).
  function retract() {
    cancelAnimationFrame(raf)
    const from = value
    const t0 = performance.now()
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 380)
      set(from * (1 - t) ** 3)
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  const stop = () => cancelAnimationFrame(raf)

  return { percent, litTips, set, run, retract, stop }
}
