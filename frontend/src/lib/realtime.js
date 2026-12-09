import { ref, onMounted, onBeforeUnmount } from 'vue'

// useRealtime connects this screen to the backend over WebSocket and keeps it
// connected: auto-reconnect, ping every 3s, and a dead-connection check.
export function useRealtime(role, { onMessage } = {}) {
  const connected = ref(false)
  const presence = ref([]) // all connected screens
  const playing = ref(null) // { scanId, item, source, startedAt } or null
  const activeItem = ref(null)
  // Display images: { standbyImageUrl, endImageUrl, endImageSeconds } ('' = no image)
  const settings = ref({ standbyImageUrl: '', endImageUrl: '', endImageSeconds: 10 })
  const rtt = ref(null) // round-trip latency in ms

  let ws = null
  let pingTimer = 0
  let retryTimer = 0
  let lastPong = 0
  let closed = false

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    ws = new WebSocket(`${proto}://${location.host}/api/ws?role=${role}`)

    ws.onopen = () => {
      connected.value = true
      lastPong = Date.now()
      ping()
      pingTimer = setInterval(() => {
        // No pong for 10s: the network dropped silently, so force a reconnect.
        if (Date.now() - lastPong > 10000) return ws.close()
        ping()
      }, 3000)
    }

    ws.onmessage = (e) => {
      let msg
      try { msg = JSON.parse(e.data) } catch { return }
      switch (msg.type) {
        case 'pong':
          lastPong = Date.now()
          rtt.value = Date.now() - msg.t
          break
        case 'presence':
          presence.value = msg.clients
          break
        case 'state':
          playing.value = msg.playing
          break
        case 'active':
          activeItem.value = msg.item
          break
        case 'settings':
          settings.value = msg.settings
          break
      }
      onMessage?.(msg)
    }

    ws.onclose = () => {
      connected.value = false
      presence.value = []
      clearInterval(pingTimer)
      if (!closed) retryTimer = setTimeout(connect, 1500)
    }
    ws.onerror = () => ws.close()
  }

  function ping() {
    send({ type: 'ping', t: Date.now(), rtt: rtt.value ?? 0 })
  }

  function send(msg) {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg))
      return true
    }
    return false
  }

  onMounted(connect)
  onBeforeUnmount(() => {
    closed = true
    clearTimeout(retryTimer)
    clearInterval(pingTimer)
    ws?.close()
  })

  return { connected, presence, playing, activeItem, settings, rtt, send }
}
