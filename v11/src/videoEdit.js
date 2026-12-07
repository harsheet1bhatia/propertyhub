// Light video editing WITHOUT re-uploading: mute and trim are written into the Cloudinary URL
// (ac_none = no audio, so_/eo_ = start / end second). The original video stays untouched, so
// "Undo edit" simply removes those parts from the URL again.
const TOKEN = '(?:ac_none|so_[0-9.]+|eo_[0-9.]+)'
const SEG = new RegExp('/upload/(' + TOKEN + '(?:,' + TOKEN + ')*)/')
const isCloudVideo = (url) => /res\.cloudinary\.com/.test(url || '') && /\/video\/upload\//.test(url || '')

export function getEditState(url) {
  const st = { mute: false, start: '', end: '' }
  const m = String(url || '').match(SEG)
  if (!m) return st
  m[1].split(',').forEach(t => {
    if (t === 'ac_none') st.mute = true
    else if (t.startsWith('so_')) st.start = t.slice(3)
    else if (t.startsWith('eo_')) st.end = t.slice(3)
  })
  return st
}

export function isEdited(url) { return SEG.test(String(url || '')) }

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? String(Math.round(n * 10) / 10) : '' }

// patch: { mute?: boolean, start?: number|string, end?: number|string, reset?: true }
export function buildEditedUrl(url, patch = {}) {
  if (!isCloudVideo(url)) return url
  const cur = patch.reset ? { mute: false, start: '', end: '' } : getEditState(url)
  const next = { ...cur }
  if ('mute' in patch) next.mute = !!patch.mute
  if ('start' in patch) next.start = patch.start
  if ('end' in patch) next.end = patch.end
  const tokens = []
  if (next.mute) tokens.push('ac_none')
  if (num(next.start)) tokens.push('so_' + num(next.start))
  if (num(next.end)) tokens.push('eo_' + num(next.end))
  const plain = url.replace(SEG, '/upload/')
  if (!tokens.length) return plain
  return plain.replace('/upload/', '/upload/' + tokens.join(',') + '/').replace(/\.(mov|m4v|avi|mkv|webm)(\?.*)?$/i, (m, e, q) => '.mp4' + (q || ''))
}

// Ask Cloudinary to start creating the edited copy now (so the first play is not slow)
export function prewarm(url) {
  if (!isEdited(url)) return
  try {
    const c = new AbortController()
    fetch(url, { mode: 'no-cors', cache: 'no-store', signal: c.signal }).catch(() => {})
    setTimeout(() => c.abort(), 4000)
  } catch { /* ignore */ }
}
