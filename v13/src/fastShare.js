// Fast sharing + one-click download helpers (v8)
// - photos: small JPEG copy (Cloudinary), videos: compressed MP4 copy (falls back to original)
// - photos and videos load in parallel, results are kept in memory AND in the browser Cache,
//   so the 2nd time a folder is opened everything is ready instantly (even after closing the app)
// - Download = ONE click: 1 file -> direct file, many files -> a single ZIP (built in the browser, no library)
const done = new Map()      // url -> { blob } | { failed: true }
const inflight = new Map()  // url -> Promise
const PHOTO_POOL = 8
const VIDEO_POOL = 3
const CACHE_NAME = 'ph-share-v1'
const CACHE_MAX_ITEMS = 250
const CACHE_MAX_BYTES = 80 * 1024 * 1024 // single file bigger than this is not kept in the browser cache

export function isVideoUrl(url) {
  return /video\/upload/i.test(url) || /\.(mp4|mov|webm)(\?|$)/i.test(url)
}

const isCloudinary = (url) => /res\.cloudinary\.com/.test(url || '') && /\/upload\//.test(url || '')
const alreadyTransformed = (url) => /\/upload\/(?!v\d)[^/]+\//.test(url)
const swapExt = (url, ext) => url.replace(/\.[a-z0-9]+(\?.*)?$/i, '.' + ext)

// Small copy that every chat app accepts
function lightUrl(url) {
  if (!isCloudinary(url) || alreadyTransformed(url)) return url
  if (isVideoUrl(url)) return swapExt(url.replace('/upload/', '/upload/f_mp4,vc_h264,q_auto:eco,w_960,c_limit/'), 'mp4')
  return swapExt(url.replace('/upload/', '/upload/f_jpg,q_auto:good,w_1600/'), 'jpg')
}

async function fetchBlob(url, timeoutMs) {
  const ctrl = timeoutMs ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await fetch(url, { mode: 'cors', signal: ctrl?.signal })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const blob = await res.blob()
    if (!blob.size) throw new Error('empty file')
    return blob
  } finally { if (timer) clearTimeout(timer) }
}

async function cacheRead(key) {
  try {
    if (!('caches' in window)) return null
    const c = await caches.open(CACHE_NAME)
    const r = await c.match(key)
    return r ? await r.blob() : null
  } catch { return null }
}
async function cacheWrite(key, blob) {
  try {
    if (!('caches' in window) || blob.size > CACHE_MAX_BYTES) return
    const c = await caches.open(CACHE_NAME)
    await c.put(key, new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } }))
    const keys = await c.keys()
    if (keys.length > CACHE_MAX_ITEMS) for (const k of keys.slice(0, keys.length - CACHE_MAX_ITEMS)) await c.delete(k)
  } catch { /* storage full: ignore */ }
}

// Copies the file fully into memory. Android share apps need real in-memory data
// (a file that is still backed by the browser cache / network can arrive EMPTY in WhatsApp etc.)
async function solid(blob) {
  try { return new Blob([await blob.arrayBuffer()], { type: blob.type }) } catch { return blob }
}

function load(item) {
  const url = item.url
  if (done.has(url)) return Promise.resolve()
  if (inflight.has(url)) return inflight.get(url)
  const p = (async () => {
    const light = lightUrl(url)
    let blob = await cacheRead(light)
    if (blob && !blob.size) blob = null
    if (!blob) {
      try {
        blob = await fetchBlob(light, light !== url && isVideoUrl(url) ? 45000 : 0)
        cacheWrite(light, blob)
      } catch (e) {
        if (light === url) throw e
        blob = await fetchBlob(url, 0) // fallback: original file
      }
    }
    done.set(url, { blob: await solid(blob) })
  })().catch(() => { done.set(url, { failed: true }) }).finally(() => { inflight.delete(url) })
  inflight.set(url, p)
  return p
}

export function isShareReady(item) { return done.has(item.url) }

// Loads everything, photos and videos at the same time. Resolves when each item is ready or failed.
export async function prepareShareItems(items, onProgress) {
  const todo = items.filter(i => !done.has(i.url))
  const photos = todo.filter(i => !isVideoUrl(i.url))
  const videos = todo.filter(i => isVideoUrl(i.url))
  const pool = (queue, size) => Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) { const item = queue.shift(); await load(item); onProgress?.() }
  })
  const waiting = items.filter(i => inflight.has(i.url) && !todo.includes(i)).map(i => inflight.get(i.url).then(() => onProgress?.()))
  await Promise.all([...pool(photos, PHOTO_POOL), ...pool(videos, VIDEO_POOL), ...waiting])
}

// Android: photos and videos are NEVER mixed in one share, and every video goes alone
// (mixed / multiple videos are what makes Android apps say "can't send empty message").
// iPhone is relaxed and keeps everything together.
export function buildShareBatches(items, ios, together = false) {
  const maxBytes = ios ? 150 * 1024 * 1024 : 48 * 1024 * 1024
  const ready = []
  const skipped = []
  for (const item of items) {
    const entry = done.get(item.url)
    if (!entry || entry.failed || entry.blob.size > 250 * 1024 * 1024) skipped.push(item)
    else ready.push(item)
  }
  const groups = ios ? [{ list: ready, max: 40 }] : together ? [{ list: ready, max: 10 }] : [
    { list: ready.filter(i => !isVideoUrl(i.url)), max: 10 },
    { list: ready.filter(i => isVideoUrl(i.url)), max: 1 }
  ]
  const batches = []
  for (const { list, max } of groups) {
    let cur = []
    let size = 0
    for (const item of list) {
      const bytes = done.get(item.url).blob.size
      if (cur.length && (cur.length >= max || size + bytes > maxBytes)) { batches.push(cur); cur = []; size = 0 }
      cur.push(item)
      size += bytes
    }
    if (cur.length) batches.push(cur)
  }
  return { batches, skipped }
}

function safe(value) {
  return String(value || '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'Property'
}

export function makeShareFile(item, propertyId, index) {
  const blob = done.get(item.url).blob
  const raw = (blob.type || '').split(';')[0].toLowerCase()
  const mime = /^(image|video)\//.test(raw) ? raw : (isVideoUrl(item.url) ? 'video/mp4' : 'image/jpeg')
  const sub = mime.split('/')[1] || 'jpg'
  const ext = (sub === 'jpeg' ? 'jpg' : sub === 'quicktime' ? 'mov' : sub).replace(/[^a-z0-9]/g, '') || 'jpg'
  const parts = [`Property-${safe(propertyId)}`]
  if (item.folder && item.folder !== 'Photos & Videos') parts.push(safe(item.folder))
  parts.push(String(index + 1).padStart(2, '0'))
  if (item.label) parts.push(safe(item.label))
  return new File([blob], `${parts.join('_')}.${ext}`, { type: mime })
}

/* ---------------- ZIP (store only, no library) ---------------- */
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
function crc32(buf) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

export async function makeZip(files) {
  const enc = new TextEncoder()
  const parts = []
  const central = []
  const names = new Set()
  const d = new Date()
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  let offset = 0
  for (const file of files) {
    let name = file.name
    for (let n = 2; names.has(name); n++) name = file.name.replace(/(\.[^.]+)?$/, `_${n}$1`)
    names.add(name)
    const nameBytes = enc.encode(name)
    const crc = crc32(new Uint8Array(await file.arrayBuffer()))
    const size = file.size

    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true)
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true)
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true)
    parts.push(lh.buffer, nameBytes, file)

    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true)
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true)
    ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, nameBytes.length, true)
    ch.setUint32(42, offset, true)
    central.push(ch.buffer, nameBytes)
    offset += 30 + nameBytes.length + size
  }
  const cdSize = central.reduce((s, p) => s + (p.byteLength ?? p.size), 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' })
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.style.display = 'none'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

// ONE click: prepares everything (parallel, cached) and saves a single file / a single ZIP.
export async function downloadItems(items, propertyId, folderName, onStatus, onProgress, mode = 'zip') {
  const total = items.length
  const tick = () => {
    const n = items.filter(i => done.has(i.url)).length
    onStatus?.(`Preparing ${n}/${total}…`)
    onProgress?.()
  }
  tick()
  await prepareShareItems(items, tick)
  const files = []
  let skipped = 0
  items.forEach((item, index) => {
    const entry = done.get(item.url)
    if (!entry || entry.failed) skipped++
    else files.push(makeShareFile(item, propertyId, index))
  })
  if (!files.length) return { saved: 0, skipped, zipped: false }
  if (files.length === 1 || mode === 'files') {
    for (let i = 0; i < files.length; i++) {
      onStatus?.(`Saving ${i + 1}/${files.length}…`)
      saveBlob(files[i], files[i].name)
      await new Promise(resolve => setTimeout(resolve, 450))
    }
    return { saved: files.length, skipped, zipped: false }
  }
  onStatus?.('Creating ZIP…')
  const zip = await makeZip(files)
  const base = `Property-${safe(propertyId)}${folderName ? '_' + safe(folderName) : ''}`
  saveBlob(zip, base + '.zip')
  return { saved: files.length, skipped, zipped: true }
}
