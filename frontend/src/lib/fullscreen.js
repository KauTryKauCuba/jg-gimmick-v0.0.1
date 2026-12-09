import { ref, onMounted, onBeforeUnmount } from 'vue'

// useFullscreen tracks whether the page is fullscreen and toggles it.
// Pass { portrait: true } to also lock the screen to portrait (supported on Android).
export function useFullscreen({ portrait = false } = {}) {
  const isFullscreen = ref(!!document.fullscreenElement)
  const supported = !!document.documentElement.requestFullscreen

  const sync = () => (isFullscreen.value = !!document.fullscreenElement)
  onMounted(() => document.addEventListener('fullscreenchange', sync))
  onBeforeUnmount(() => document.removeEventListener('fullscreenchange', sync))

  async function toggle() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else {
        await document.documentElement.requestFullscreen()
        if (portrait) await screen.orientation?.lock?.('portrait').catch(() => {})
      }
    } catch {
      // Browser refused (e.g. not allowed in this context): nothing to do.
    }
  }

  return { isFullscreen, supported, toggle }
}
