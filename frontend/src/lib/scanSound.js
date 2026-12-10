// Scanner sound effects, made with the Web Audio API (no audio files to load).
//
//   start(holdMs)  palm on the circle: "lock-on" blip, then a charging hum that
//                  brightens and rises over the hold, with soft ticks
//   success()      scan complete: rising three-note chime + soft whoosh
//   cancel()       hand lifted too early: short falling two-tone
//   stop()         silence (reset)
//
// Browsers only allow sound after the page has been tapped once, and a touch
// only counts when the finger lifts (putting a palm down doesn't). So the
// scanner shows "Tap to start" until that first tap, and unlock() is called on
// every tap. If Android pauses the audio later (screen dims or sleeps), the
// next sound wakes it up again: no new tap is needed once the page was tapped.

export function createScanSound(makeContext) {
  let ctx = null
  let out = null
  let scan = null // the running scan sound: { bus, nodes }

  function setup() {
    if (ctx) return ctx
    ctx = makeContext()
    if (!ctx) return null
    // Gentle limiter so overlapping sounds never clip on small speakers.
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.knee.value = 4
    limiter.ratio.value = 10
    out = ctx.createGain()
    out.gain.value = 2.2 // loud enough for a busy event hall
    out.connect(limiter).connect(ctx.destination)
    return ctx
  }

  const ready = () => ctx?.state === 'running'
  let token = 0 // bumped by every new sound, so a late resume never plays an old one

  function unlock() {
    const c = setup()
    if (c && c.state !== 'running') c.resume().catch(() => {})
  }

  // Play now if the audio is running; otherwise wake it and play once it is
  // (only if that happens within `maxWait` ms and nothing newer was asked for).
  function whenReady(play, maxWait) {
    const my = ++token
    if (ready()) return play(0)
    if (!ctx) return
    const t0 = performance.now()
    ctx.resume().then(() => {
      const late = performance.now() - t0
      if (my === token && ready() && late <= maxWait) play(late)
    }).catch(() => {})
  }

  // A single enveloped tone, optionally gliding to `to` Hz.
  function tone(t, { freq, to, type = 'sine', dur, vol, attack = 0.006, dest = out }) {
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g).connect(dest)
    osc.start(t)
    osc.stop(t + dur + 0.02)
    return osc
  }

  // Band-passed noise sweeping upwards: an airy "whoosh".
  function whoosh(t, { dur, vol, from, to }) {
    const len = Math.ceil(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    const src = ctx.createBufferSource()
    src.buffer = buf
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 1.2
    bp.frequency.setValueAtTime(from, t)
    bp.frequency.exponentialRampToValueAtTime(to, t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(bp).connect(g).connect(out)
    src.start(t)
    src.stop(t + dur)
  }

  function start(holdMs) {
    whenReady((late) => playScan(holdMs - late), holdMs - 400)
  }

  function playScan(holdMs) {
    stopScan(0.03)
    const t = ctx.currentTime + 0.01
    const hold = holdMs / 1000
    const bus = ctx.createGain()
    bus.connect(out)
    const nodes = []

    // 1. Lock-on: two quick rising blips.
    nodes.push(tone(t, { freq: 880, to: 1320, dur: 0.09, vol: 0.16, dest: bus }))
    nodes.push(tone(t + 0.1, { freq: 1320, to: 1760, dur: 0.13, vol: 0.14, dest: bus }))

    // 2. Charging hum: a filtered saw with a sub tone, rising an octave and
    //    opening up (brighter) over the hold.
    const hum = ctx.createGain()
    hum.gain.setValueAtTime(0.0001, t)
    hum.gain.exponentialRampToValueAtTime(0.09, t + 0.3)
    hum.gain.linearRampToValueAtTime(0.13, t + hold)
    hum.connect(bus)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 7
    lp.frequency.setValueAtTime(320, t)
    lp.frequency.exponentialRampToValueAtTime(2800, t + hold)
    lp.connect(hum)
    for (const [type, f, vol] of [['sawtooth', 110, 0.5], ['sine', 55, 0.9]]) {
      const osc = ctx.createOscillator()
      osc.type = type
      osc.frequency.setValueAtTime(f, t)
      osc.frequency.exponentialRampToValueAtTime(f * 2, t + hold)
      const g = ctx.createGain()
      g.gain.value = vol
      osc.connect(g).connect(lp)
      osc.start(t)
      osc.stop(t + hold + 0.3)
      nodes.push(osc)
    }

    // 3. Scan ticks while the beam sweeps, rising in pitch.
    const ticks = 12
    for (let i = 0; i < ticks; i++) {
      const at = t + 0.28 + (i * (hold - 0.35)) / ticks
      nodes.push(tone(at, { freq: 1900 + i * 85, dur: 0.035, vol: 0.045, type: 'triangle', attack: 0.002, dest: bus }))
    }

    scan = { bus, nodes }
  }

  // Fade out and stop whatever the scan is still playing.
  function stopScan(fade = 0.08) {
    if (!scan) return
    const t = ctx.currentTime
    const g = scan.bus.gain
    g.cancelScheduledValues(t)
    g.setValueAtTime(g.value, t)
    g.linearRampToValueAtTime(0, t + fade)
    for (const n of scan.nodes) {
      try { n.stop(t + fade + 0.02) } catch { /* already stopped */ }
    }
    scan = null
  }

  function success() {
    whenReady(playSuccess, 400)
  }

  function playSuccess() {
    stopScan(0.05)
    const t = ctx.currentTime + 0.02
    // E5 → B5 → E6, each with a faint octave shimmer.
    ;[659.25, 987.77, 1318.51].forEach((f, i) => {
      tone(t + i * 0.09, { freq: f, dur: 0.55, vol: 0.18, type: 'triangle' })
      tone(t + i * 0.09, { freq: f * 2, dur: 0.35, vol: 0.04 })
    })
    whoosh(t, { dur: 0.7, vol: 0.05, from: 700, to: 5000 })
  }

  function cancel() {
    whenReady(playCancel, 400)
  }

  function playCancel() {
    stopScan(0.05)
    const t = ctx.currentTime + 0.02
    tone(t, { freq: 520, to: 400, dur: 0.15, vol: 0.12, type: 'triangle' })
    tone(t + 0.16, { freq: 400, to: 270, dur: 0.24, vol: 0.12, type: 'triangle' })
  }

  function stop() {
    token++
    if (ready()) stopScan(0.05)
  }

  return { unlock, start, success, cancel, stop }
}

// The scanner's sound player (one shared audio context).
export const scanSound = createScanSound(() => {
  const AC = window.AudioContext || window.webkitAudioContext
  return AC ? new AC({ latencyHint: 'interactive' }) : null
})
