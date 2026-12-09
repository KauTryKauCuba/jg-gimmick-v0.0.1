// Seconds → "m:ss" (floored, like the native video player).
export function fmtDur(s) {
  if (!Number.isFinite(s)) return ''
  const t = Math.floor(s)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

export function fmtBytes(b) {
  return b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
}
