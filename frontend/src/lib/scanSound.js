// Scanner sound effects, made with the Web Audio API (no audio files to load).
// Style: a futuristic computer loading data, with echo and a big reverb.
//
//   start(holdMs)  palm on the circle: a quick "handshake" chirp, then data
//                  loading over the hold: fast random data bleeps that speed up
//                  and climb, a processing burble underneath and a soft
//                  progress tone rising with the percent
//   success()      scan complete: the last data rushes in, then a crisp
//                  two-tone "access granted" over a soft chord
//   cancel()       hand lifted too early: the data stutters and falls away,
//                  then a low two-tone error
//   countdown(s)   TV only, the countdown before the video: a cinematic build-up
//                  (rising drone, a pulse and ping every second that come faster
//                  towards zero, a rushing riser) ending in a "liftoff" hit at zero
//   stop()         silence (reset)
//
// Played on the Sunmi (ScannerView) and, in step with it, on the TV (ScanMirror).
// The data bleeps use the same "random" pattern on both, so they never clash.
//
// Browsers only allow sound after the page has been tapped once, and a touch
// only counts when the finger lifts (putting a palm down doesn't). So the
// scanner shows "Tap to start" until that first tap, and unlock() is called on
// every tap (the TV unlocks with its "click anywhere to start"). If Android
// pauses the audio later (screen dims or sleeps), the next sound wakes it up
// again: no new tap is needed once the page was tapped.

const A1 = 55
const A3 = 220
const A4 = 440
const A5 = 880
const PENTATONIC = [0, 3, 5, 7, 10] // A minor pentatonic: random notes always sound right
const note = (base, semitones) => base * 2 ** (semitones / 12)
const pick = (list, rand) => list[Math.floor(rand() * list.length)]
const lerp = (a, b, p) => a + (b - a) * p

// Repeatable random numbers (mulberry32): every scan, on every screen, gets the
// same data pattern, so the Sunmi and the TV play the same bleeps together.
const SCAN_SEED = 20261212
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createScanSound(makeContext) {
  let ctx = null
  let out = null // dry mix → limiter → speakers
  let fx = null // send into the shared echo + reverb
  let noiseBuf = null
  let scan = null // the running scan sound: { dry, wet, nodes }
  let count = null // the running countdown sound: { dry, wet, nodes }

  const level = (v) => {
    const g = ctx.createGain()
    g.gain.value = v
    return g
  }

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
    out.gain.value = 1.7 // loud enough for a busy event hall
    out.connect(limiter).connect(ctx.destination)

    // Shared space: an echo whose repeats get darker, feeding a big reverb.
    fx = ctx.createGain()
    const echo = ctx.createDelay(1)
    echo.delayTime.value = 0.18
    const damp = ctx.createBiquadFilter()
    damp.type = 'lowpass'
    damp.frequency.value = 2800
    fx.connect(echo).connect(damp).connect(level(0.4)).connect(echo)
    const reverb = ctx.createConvolver()
    reverb.buffer = hallImpulse(1.8)
    fx.connect(reverb)
    damp.connect(reverb)
    damp.connect(level(0.5)).connect(out)
    reverb.connect(level(0.5)).connect(out)

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const d = noiseBuf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    return ctx
  }

  // Stereo noise fading out: the "room" of the reverb.
  function hallImpulse(sec) {
    const len = Math.floor(ctx.sampleRate * sec)
    const buf = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch)
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3
    }
    return buf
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

  // One synth voice: detuned oscillators → resonant lowpass → volume envelope.
  //  - without `release` it's a pluck: quick attack, then dies away over `dur`
  //  - with `release` it holds (sliding to `volTo`) and fades over the last `release` s
  // The filter starts at `cutoff`, moves to `cutoffTo` by `cutoffTime`, then
  // (optionally) to `cutoffEnd` by the end of the note.
  function synth(t, o) {
    const {
      freq, to, glide = o.dur, type = 'sawtooth', detune = [0], dur, vol, volTo = vol,
      attack = 0.005, release, cutoff = 12000, cutoffTo, cutoffTime = dur, cutoffEnd,
      q = 0.7, send = 0, dest = out, wet = fx, nodes,
    } = o
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.Q.value = q
    filter.frequency.setValueAtTime(cutoff, t)
    if (cutoffTo) filter.frequency.exponentialRampToValueAtTime(cutoffTo, t + cutoffTime)
    if (cutoffEnd) filter.frequency.exponentialRampToValueAtTime(cutoffEnd, t + dur)
    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t)
    amp.gain.exponentialRampToValueAtTime(vol, t + attack)
    if (release) amp.gain.linearRampToValueAtTime(volTo, t + dur - release)
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    filter.connect(amp).connect(dest)
    if (send) amp.connect(level(send)).connect(wet)
    for (const cents of detune) {
      const osc = ctx.createOscillator()
      osc.type = type
      osc.detune.value = cents
      osc.frequency.setValueAtTime(freq, t)
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t + glide)
      osc.connect(filter)
      osc.start(t)
      osc.stop(t + dur + 0.05)
      nodes?.push(osc)
    }
  }

  // A short digital bleep.
  const blip = (t, freq, o = {}) =>
    synth(t, { type: 'square', freq, dur: 0.035, vol: 0.05, attack: 0.002, cutoff: 5000, ...o })

  // Data stream: ONE oscillator that jumps to a new random note for every
  // bleep and is switched on and off in between, like a computer reading data.
  // Everything is a function of progress p (0 → 1), so it can speed up and climb.
  function dataStream(t, { dur, gap, pitch, vol, rand, dest, wet, send, nodes }) {
    const osc = ctx.createOscillator()
    osc.type = 'square'
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 5500
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    osc.connect(lp).connect(g).connect(dest)
    g.connect(level(send)).connect(wet)
    for (let at = 0; at < dur; ) {
      const p = at / dur
      const step = gap(p) * (0.6 + rand() * 0.8) // uneven, like real data
      const len = Math.max(0.014, Math.min(0.04, step * 0.6))
      const s = t + at
      const v = vol(p)
      osc.frequency.setValueAtTime(pitch(p), s)
      g.gain.setValueAtTime(0, s)
      g.gain.linearRampToValueAtTime(v, s + 0.003)
      g.gain.setValueAtTime(v, s + len - 0.006)
      g.gain.linearRampToValueAtTime(0, s + len)
      at += step
    }
    osc.start(t)
    osc.stop(t + dur + 0.05)
    nodes.push(osc)
  }

  // Processing burble: a buzzy tone through a resonant filter that jumps to a
  // new random position many times a second (the classic "computing" sound).
  function burble(t, { dur, gap, vol, volTo, rand, dest, nodes }) {
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 12
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.15)
    g.gain.linearRampToValueAtTime(volTo, t + dur - 0.12)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    lp.connect(g).connect(dest)
    for (let at = 0; at < dur; ) {
      const p = at / dur
      lp.frequency.setValueAtTime(lerp(350, 700, p) * 2 ** (rand() * 2.5), t + at)
      at += gap(p)
    }
    for (const f of [110, 110.7]) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = f
      osc.connect(lp)
      osc.start(t)
      osc.stop(t + dur + 0.05)
      nodes.push(osc)
    }
  }

  // Band-passed noise sweeping from `from` to `to` Hz, loudest at `peak` (0-1).
  function noise(t, { dur, vol, from, to, q = 1.2, peak = 0.35, dest = out, nodes }) {
    const src = ctx.createBufferSource()
    src.buffer = noiseBuf
    src.loop = true
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = q
    bp.frequency.setValueAtTime(from, t)
    bp.frequency.exponentialRampToValueAtTime(to, t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + dur * peak)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(bp).connect(g).connect(dest)
    src.start(t)
    src.stop(t + dur)
    nodes?.push(src)
  }

  function start(holdMs) {
    whenReady((late) => playScan(holdMs - late), holdMs - 400)
  }

  function playScan(holdMs) {
    stopScan(0.03)
    const t = ctx.currentTime + 0.01
    const hold = holdMs / 1000
    const dry = ctx.createGain()
    const wet = ctx.createGain()
    dry.connect(out)
    wet.connect(fx)
    const nodes = []
    const v = { dest: dry, wet, nodes }
    const rand = seeded(SCAN_SEED)

    // 1. Handshake: a quick rising chirp and a blip as the palm connects.
    synth(t, { ...v, type: 'sine', freq: 500, to: 2600, glide: 0.09, dur: 0.12, vol: 0.13, send: 0.3 })
    blip(t + 0.11, note(A5, 12), { ...v, vol: 0.06, send: 0.4 })
    synth(t, { ...v, type: 'triangle', freq: 170, to: 60, glide: 0.18, dur: 0.25, vol: 0.18 })

    // 2. Data loading: random bleeps that get faster (≈12 → 35 a second) and
    //    reach into the higher octave more often as the scan goes on.
    const d0 = 0.16
    dataStream(t + d0, { ...v, rand, dur: hold - d0 - 0.02, send: 0.25,
      gap: (p) => lerp(0.08, 0.028, p),
      pitch: (p) => note(A5, pick(PENTATONIC, rand) + (rand() < 0.2 + p * 0.55 ? 12 : 0)),
      vol: (p) => lerp(0.035, 0.05, p) })

    // 3. Processing burble underneath, getting busier and a little louder.
    burble(t + 0.1, { ...v, rand, dur: hold - 0.05, gap: (p) => lerp(0.07, 0.035, p), vol: 0.026, volTo: 0.045 })

    // 4. Progress tone: a soft tone rising two octaves with the percent.
    synth(t + 0.12, { ...v, type: 'triangle', freq: 330, to: 1320, glide: hold - 0.12,
      dur: hold - 0.07, vol: 0.022, volTo: 0.04, attack: 0.2, release: 0.08, send: 0.15 })

    // 5. A faint airy riser into the finish.
    noise(t + 0.3, { dur: hold - 0.25, vol: 0.03, from: 800, to: 7000, q: 2, peak: 0.95, dest: dry, nodes })

    scan = { dry, wet, nodes }
  }

  // Fade out and stop whatever a sound (scan or countdown) is still playing,
  // including the parts scheduled for later.
  function silence(sound, fade) {
    if (!sound) return null
    const t = ctx.currentTime
    for (const { gain } of [sound.dry, sound.wet]) {
      gain.cancelScheduledValues(t)
      gain.setValueAtTime(gain.value, t)
      gain.linearRampToValueAtTime(0, t + fade)
    }
    for (const n of sound.nodes) {
      try { n.stop(t + fade + 0.02) } catch { /* already stopped */ }
    }
    return null
  }
  const stopScan = (fade = 0.08) => (scan = silence(scan, fade))
  const stopCountdown = (fade = 0.15) => (count = silence(count, fade))

  function success() {
    whenReady(playSuccess, 400)
  }

  function playSuccess() {
    stopScan(0.03)
    const t = ctx.currentTime + 0.02
    // 1. The last data rushes in: a very fast run up two octaves.
    ;[0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24].forEach((semis, i) => {
      blip(t + i * 0.017, note(A5, semis), { dur: 0.03, vol: 0.045, send: 0.3 })
    })
    // 2. "Access granted": two crisp tones a fifth apart, ringing into the echo.
    const g = t + 0.22
    for (const [at, f, dur] of [[0, A5, 0.16], [0.13, note(A5, 7), 0.7]]) {
      synth(g + at, { type: 'sine', freq: f, dur, vol: 0.16, attack: 0.004, send: 0.45 })
      synth(g + at, { type: 'square', freq: f, dur: dur * 0.6, vol: 0.035, cutoff: 3500, send: 0.2 })
    }
    // 3. A soft A major chord swelling underneath, with a gentle low thump.
    for (const semis of [0, 4, 7, 12]) {
      synth(g, { freq: note(A3, semis), detune: [-10, 10], dur: 1.5, vol: 0.03, attack: 0.03,
        cutoff: 400, cutoffTo: 3000, cutoffTime: 0.15, cutoffEnd: 600, q: 2, send: 0.35 })
    }
    synth(g, { type: 'triangle', freq: 160, to: 50, glide: 0.3, dur: 0.45, vol: 0.2 })
  }

  function cancel() {
    whenReady(playCancel, 400)
  }

  function playCancel() {
    stopScan(0.03)
    const t = ctx.currentTime + 0.02
    // Data interrupted: the stream stutters and falls away…
    ;[12, 7, 10, 3, 5, 0].forEach((semis, i) => {
      blip(t + i * 0.035, note(A5, semis), { dur: 0.025, vol: 0.045 - i * 0.005, send: 0.25 })
    })
    // …then a low two-tone error.
    synth(t + 0.24, { type: 'square', freq: note(A3, 6), dur: 0.1, vol: 0.07, cutoff: 2000, send: 0.25 })
    synth(t + 0.36, { type: 'square', freq: note(A3, 1), dur: 0.22, vol: 0.07, cutoff: 1800, send: 0.25 })
  }

  // ---- Countdown before the video (TV) ----
  // Built to rise, and nothing like the scanner's data bleeps: second 0 is when
  // the first number shows, zero is when the video starts.
  function countdown(seconds) {
    whenReady((late) => playCountdown(seconds, late / 1000), 1500)
  }

  function playCountdown(secs, late) {
    stopCountdown(0.03)
    const now = ctx.currentTime
    const t = now + 0.02 - late // second 0 (later if the audio woke up late)
    const end = t + secs // zero: the video starts
    if (end - now < 0.3) return
    const dry = ctx.createGain()
    const wet = ctx.createGain()
    dry.connect(out)
    wet.connect(fx)
    const nodes = []
    const v = { dest: dry, wet, nodes }
    const from = Math.max(t, now + 0.01)
    // Everything climbs together by one octave from second 0 to zero, so the
    // drone and the pings always agree and land on A at the liftoff.
    const pitch = (at) => 2 ** ((at - t) / secs)

    // 1. The ring glides to the middle: a soft whoosh.
    if (t >= now) noise(t, { dur: 0.9, vol: 0.05, from: 500, to: 3500, q: 1.5, peak: 0.45, dest: dry, nodes })

    // 2. Drone: deep detuned saws an octave apart with a fifth, rising an octave
    //    while the filter opens and it swells. A "pump" ducks it on every pulse.
    const pump = ctx.createGain()
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 6
    lp.frequency.setValueAtTime(140, from)
    lp.frequency.exponentialRampToValueAtTime(2600, end)
    const swell = ctx.createGain()
    swell.gain.setValueAtTime(0.0001, from)
    swell.gain.exponentialRampToValueAtTime(0.02, from + Math.min(0.6, (end - from) / 3))
    swell.gain.exponentialRampToValueAtTime(0.075, end - 0.08)
    swell.gain.linearRampToValueAtTime(0.0001, end)
    lp.connect(swell).connect(pump).connect(dry)
    pump.connect(level(0.25)).connect(wet)
    for (const [semis, cents] of [[0, -9], [0, 9], [7, 0], [12, -5]]) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.detune.value = cents
      osc.frequency.setValueAtTime(note(A1, semis) * pitch(from), from)
      osc.frequency.exponentialRampToValueAtTime(note(A1, semis) * 2, end)
      osc.connect(lp)
      osc.start(from)
      osc.stop(end + 0.05)
      nodes.push(osc)
    }

    // 3. Pulses: on every second a deep thump and a bright launch-control ping;
    //    in between, snare-like ticks that come faster towards zero
    //    (1 → 2 → 4 → 8 a second), like a drum roll building up.
    for (let k = 0; k < secs; k++) {
      const left = secs - k // the number on screen
      const per = left > 6 ? 1 : left > 3 ? 2 : left > 1 ? 4 : 8
      for (let i = 0; i < per; i++) {
        const at = t + k + i / per
        if (at < now) continue
        const p = (at - t) / secs // 0 → 1
        pump.gain.setValueAtTime(0.35, at)
        pump.gain.linearRampToValueAtTime(1, at + Math.min(0.3, 0.8 / per))
        if (i === 0) {
          thump(at, lerp(0.16, 0.3, p), v)
          ping(at, A4 * pitch(at), lerp(0.07, 0.12, p), v)
        } else {
          tick(at, lerp(0.035, 0.1, p), v)
        }
      }
    }

    // 4. A rushing riser over the last seconds, cut just before zero.
    const rise = Math.min(4, secs)
    noise(end - rise, { dur: rise, vol: 0.09, from: 300, to: 9000, q: 1, peak: 0.97, dest: dry, nodes })

    // 5. Zero: liftoff, as the video starts.
    liftoff(end, v)

    count = { dry, wet, nodes }
  }

  // A deep thump, with a click on top so small TV speakers still hear it.
  function thump(t, vol, v) {
    synth(t, { ...v, type: 'sine', freq: 150, to: 42, glide: 0.18, dur: 0.42, vol, attack: 0.003 })
    synth(t, { ...v, type: 'triangle', freq: 900, to: 200, glide: 0.03, dur: 0.05, vol: vol * 0.3, attack: 0.001 })
  }

  // A clean, slightly metallic ping that rings into the echo.
  function ping(t, f, vol, v) {
    synth(t, { ...v, type: 'sine', freq: f, dur: 0.9, vol, attack: 0.004, send: 0.5 })
    synth(t, { ...v, type: 'sine', freq: f * 2.76, dur: 0.25, vol: vol * 0.35, attack: 0.002, send: 0.3 })
    synth(t, { ...v, type: 'triangle', freq: f * 2, dur: 0.4, vol: vol * 0.25, send: 0.3 })
  }

  // A short snare-like tick: a burst of noise with a little body.
  function tick(t, vol, v) {
    noise(t, { dur: 0.09, vol, from: 2600, to: 1800, q: 0.8, peak: 0.04, dest: v.dest, nodes: v.nodes })
    synth(t, { ...v, type: 'triangle', freq: 240, to: 170, glide: 0.05, dur: 0.07, vol: vol * 0.5, attack: 0.002 })
  }

  // Liftoff: a deep boom, a dark blast of air and a bright, wide A major chord.
  function liftoff(t, v) {
    synth(t, { ...v, type: 'sine', freq: 110, to: 32, glide: 0.6, dur: 1.4, vol: 0.4, attack: 0.004 })
    synth(t, { ...v, type: 'triangle', freq: 220, to: 55, glide: 0.25, dur: 0.5, vol: 0.15 })
    noise(t, { dur: 1.6, vol: 0.14, from: 3000, to: 200, q: 0.5, peak: 0.02, dest: v.dest, nodes: v.nodes })
    for (const semis of [0, 7, 12, 16, 19, 24]) {
      synth(t, { ...v, freq: note(A3, semis), detune: [-12, 12], dur: 2.6, vol: 0.035, attack: 0.01,
        cutoff: 5000, cutoffTo: 900, cutoffTime: 1.2, q: 1.5, send: 0.5 })
    }
  }

  function stop() {
    token++
    if (ready()) {
      stopScan(0.05)
      stopCountdown()
    }
  }

  return { unlock, start, success, cancel, countdown, stop }
}

// The scanner's sound player (one shared audio context).
export const scanSound = createScanSound(() => {
  const AC = window.AudioContext || window.webkitAudioContext
  return AC ? new AC({ latencyHint: 'interactive' }) : null
})
