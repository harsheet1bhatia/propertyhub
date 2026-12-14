import { useState, useEffect, useMemo, useRef } from 'react'
import './App.css'
import { supabase } from './supabase'
import { isShareReady, prepareShareItems, buildShareBatches, makeShareFile, downloadItems } from './fastShare'
import ImagePreview, { videoPoster } from './ImagePreview'
import { withUnit } from './unitShare'
import { backupProperty, toBackupPayload } from './backup'
import { useTabBrand } from './tabBrand'
import { getEditState, buildEditedUrl, prewarm } from './videoEdit'
import { uploadToCloudinary } from './cloudinary'
import { InstallButton, BottomNav, useLiveRefresh, announceChange, cacheGet, cacheSet, cacheClear, lsGet, lsSet, useBrand } from './pwa'

/* ---------------------------------------------------------------
   Constants & helpers
---------------------------------------------------------------- */
const PROPERTY_TYPES = ['1RK', '1RK Studio', '1BHK', '2BHK', '3BHK', 'Other']
const FOLDER_KINDS = ['Ground Floor', 'Basement', 'First Floor', 'Rooms', 'Terrace', 'Outside / Common', 'Other']
const PAGE_SIZES = [30, 60, 100]

const emptyForm = {
  id: '', sector: '', location: '', type: '1RK', rent: '',
  caretaker: '', phone: '', map: '', details: ''
}

const emptyFilters = {
  search: '', type: 'All', sector: 'All', sort: 'sector'
}

const params = new URLSearchParams(window.location.search)
const clientShareToken = params.get('client') || ''
const isClientShare = Boolean(clientShareToken)
const isPublic = params.get('public') === '1' || isClientShare
const companySlug = params.get('company') || 'fnf-properties'
// Broker name shown on the client page ("Properties by ...")
const clientBrokerName = (params.get('by') || '').trim()
const clientDebug = params.get('debug') === '1'
const clientUnit = (params.get('unit') || '').trim()

function isVideo(url) {
  return /video\/upload/i.test(url) || /\.(mp4|mov|webm)(\?|$)/i.test(url)
}

// Cloudinary: serve a small, auto-format copy for thumbnails (much faster loading).
// Downloads / sharing still use the original file.
function thumb(url, width = 600) {
  if (!url || isVideo(url)) return url
  if (!/res\.cloudinary\.com/.test(url) || !/\/upload\//.test(url)) return url
  if (/\/upload\/(?!v\d)[^/]+\//.test(url)) return url // already transformed
  return url.replace('/upload/', `/upload/f_auto,q_auto:eco,w_${width}/`)
}

function formatRent(rent) {
  return '₹' + Number(rent || 0).toLocaleString('en-IN')
}

// A property can have several unit types, each with its own rent (e.g. 1RK + 1BHK).
// They are stored in the existing `special_videos` JSON column as { units: [...] }.
function getUnits(p) {
  return p.units && p.units.length ? p.units : [{ type: p.type, rent: p.rent }]
}
function typeLabel(p) {
  return getUnits(p).map(u => u.type).join(' + ')
}
function rentLabel(p) {
  const rents = getUnits(p).map(u => Number(u.rent) || 0)
  const lo = Math.min(...rents)
  const hi = Math.max(...rents)
  return lo === hi ? formatRent(lo) : `${formatRent(lo)} – ${formatRent(hi)}`
}
function cardRent(p) {
  return getUnits(p).length > 1 ? `From ${formatRent(Math.min(...getUnits(p).map(u => Number(u.rent) || 0)))}` : formatRent(p.rent)
}
function buildSpecial(legacy, units, sections) {
  return [...(legacy || []), ...(units && units.length > 1 ? [{ units }] : []), ...sections]
}

function phoneHref(phone) {
  const cleaned = String(phone || '').trim().replace(/(?!^)\+/g, '').replace(/[^0-9+]/g, '')
  return cleaned ? `tel:${cleaned}` : undefined
}

// Short caption sent along with shared photos (some apps refuse a share that has no text)
function shareInfo(property) {
  const where = property.sector ? property.sector + ' · ' : ''
  return { title: 'Property Details', text: where + typeLabel(property) + ' · ' + rentLabel(property) + ' / month' }
}

// iPhone needs a caption with shared photos. On Android a caption makes apps like WhatsApp
// send ONLY the text, so Android shares the photos alone and the details text follows.
function fileShareData(files, property) {
  return isIOSDevice() ? { files, ...shareInfo(property) } : { files }
}

async function copyPropertyText(property) {
  const message = [
    `Sector: ${property.sector || 'N/A'}`,
    `Property: ${property.id || 'N/A'} (${typeLabel(property) || 'N/A'})`,
    `Rent: ${getUnits(property).length > 1 ? getUnits(property).map(u => `${u.type} ${formatRent(u.rent)}`).join(' | ') : formatRent(property.rent)}`,
    `📍 Location: ${property.location || 'N/A'}`,
    `🗺️ Map: ${property.map || 'Not available'}`,
    `📞 Caretaker: ${property.caretaker || 'N/A'} (${property.phone || 'N/A'})`
  ].join('\n')
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) await navigator.clipboard.writeText(message)
    else throw new Error('Clipboard API unavailable')
    alert('Property details copied. Paste them wherever you want.')
  } catch {
    const area = document.createElement('textarea')
    area.value = message
    area.style.position = 'fixed'; area.style.opacity = '0'
    document.body.appendChild(area); area.select()
    const copied = document.execCommand('copy')
    area.remove()
    if (copied) alert('Property details copied.')
    else window.prompt('Copy property details:', message)
  }
}

async function copyMapLink(property) {
  const link = String(property.map || '').trim()
  if (!link) return alert('Map link is not added for this property.')
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) await navigator.clipboard.writeText(link)
    else throw new Error('Clipboard API unavailable')
    alert('Map link copied.')
  } catch {
    const area = document.createElement('textarea')
    area.value = link
    area.style.position = 'fixed'; area.style.opacity = '0'
    document.body.appendChild(area); area.select()
    const copied = document.execCommand('copy')
    area.remove()
    if (copied) alert('Map link copied.')
    else window.prompt('Copy map link:', link)
  }
}

const isAndroidDevice = () => /Android/i.test(navigator.userAgent)

/* ---------- Photo folders (Ground / Basement / Rooms ...) ----------
   Folders are stored inside the existing `special_videos` JSON column as
   objects: { id, title, kind, items: [{ url, label }] }.
   `media_urls` still holds every file, so old properties keep working. */
function isSection(entry) {
  return !!entry && typeof entry === 'object' && Array.isArray(entry.items)
}

function folderTitle(kind, rooms, custom) {
  if (kind === 'Rooms') {
    const list = String(rooms || '').split(/[,\s]+/).filter(Boolean).join(', ')
    return list ? `Rooms ${list}` : 'Rooms'
  }
  if (kind === 'Other') return String(custom || '').trim() || 'Other'
  return kind
}

// Turn a file name into a room label shown to the viewer (e.g. "Room 4").
function fileLabel(name) {
  const base = String(name || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
  if (!base) return ''
  if (/^\d{1,3}[a-z]?$/i.test(base)) return `Room ${base.toUpperCase()}`
  if (/room/i.test(base)) return base.length > 30 ? base.slice(0, 30) + '…' : base
  if (/^(img|image|dsc|dscn|pxl|photo|screenshot|vid|video|whatsapp|mvimg)/i.test(base) || /^\d{6,}/.test(base)) return ''
  return base.length > 30 ? base.slice(0, 30) + '…' : base
}

function getFolders(property) {
  const all = property.media_urls || []
  const present = new Set(all)
  const used = new Set()
  const folders = []
  for (const section of property.media_sections || []) {
    const items = (section.items || [])
      .filter(item => present.has(item.url) && !used.has(item.url))
      .map(item => ({ ...item, folder: section.title }))
    items.forEach(item => used.add(item.url))
    if (items.length) folders.push({ id: section.id || section.title, title: section.title, kind: section.kind, items })
  }
  const rest = all.filter(url => !used.has(url))
  if (rest.length) {
    const title = folders.length ? 'Other Photos & Videos' : 'Photos & Videos'
    folders.push({ id: '__general', title, kind: 'General', items: rest.map(url => ({ url, label: '', folder: title })) })
  }
  return folders
}

// Client-share RPC rows -> same shape getFolders() expects
function normalizeShared(row) {
  return applyClientUnit(normalizeSharedRaw(row))
}
function applyClientUnit(p) {
  return clientUnit && getUnits(p).length > 1 ? withUnit(p, clientUnit) : p
}
function normalizeSharedRaw(row) {
  const special = Array.isArray(row.special_videos) ? row.special_videos : []
  return {
    ...row,
    sector: row.sector || '',
    type: row.property_type || row.type || '',
    rent: Number(row.rent) || 0,
    units: Array.isArray(row.units) && row.units.length ? row.units : ((special.find(entry => entry && !isSection(entry) && Array.isArray(entry.units))?.units) || []),
    media_urls: row.media_urls || [],
    media_sections: Array.isArray(row.media_sections) ? row.media_sections : special.filter(isSection)
  }
}

// Convert a database row into the object used by the UI
function mapRow(item) {
  const rawSpecial = Array.isArray(item.special_videos) ? item.special_videos : []
  return {
    rowId: item.id,
    id: String(item.property_number),
    sector: item.sector || '',
    location: item.location || '',
    type: item.property_type || '',
    rent: Number(item.rent) || 0,
    caretaker: item.caretaker_name || '',
    phone: item.caretaker_phone || '',
    map: item.map_link || '',
    details: item.details || '',
    createdAt: item.created_at || '',
    media_urls: item.media_urls || [],
    media_sections: rawSpecial.filter(isSection),
    units: (rawSpecial.find(entry => entry && !isSection(entry) && Array.isArray(entry.units))?.units) || [],
    special_videos: rawSpecial.filter(entry => !isSection(entry) && !(entry && Array.isArray(entry.units)))
  }
}

function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function safeName(value) {
  return String(value || '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'Property'
}

async function fetchMediaFile(item, propertyId, index) {
  const response = await fetch(item.url, { mode: 'cors' })
  if (!response.ok) throw new Error(`File ${index + 1} could not be loaded (HTTP ${response.status}).`)
  const blob = await response.blob()
  const mime = (blob.type || (isVideo(item.url) ? 'video/mp4' : 'image/jpeg')).split(';')[0].toLowerCase()
  const sub = mime.split('/')[1] || 'jpg'
  const ext = (sub === 'jpeg' ? 'jpg' : sub === 'quicktime' ? 'mov' : sub).replace(/[^a-z0-9]/g, '') || 'jpg'
  const parts = [`Property-${safeName(propertyId)}`]
  if (item.folder && item.folder !== 'Photos & Videos') parts.push(safeName(item.folder))
  parts.push(String(index + 1).padStart(2, '0'))
  if (item.label) parts.push(safeName(item.label))
  return new File([blob], `${parts.join('_')}.${ext}`, { type: mime })
}

function prepareFiles(items, propertyId) {
  return Promise.all(items.map((item, index) => fetchMediaFile(item, propertyId, index)))
}

async function downloadFiles(items, propertyId, onStatus) {
  let ok = 0
  const failed = []
  for (let i = 0; i < items.length; i++) {
    onStatus?.(`Downloading ${i + 1} of ${items.length}…`)
    try {
      const file = await fetchMediaFile(items[i], propertyId, i)
      const objectUrl = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = file.name
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000)
      ok++
      await new Promise(resolve => window.setTimeout(resolve, 500))
    } catch (error) {
      console.error('Download failed:', items[i]?.url, error)
      failed.push(i + 1)
    }
  }
  onStatus?.(failed.length
    ? `${ok} of ${items.length} downloaded. Could not download: ${failed.join(', ')}.`
    : `${ok} file(s) downloaded. Check your Downloads / Files app.`)
}

/* ---------------------------------------------------------------
   Small shared components (defined outside App so inputs keep focus)
---------------------------------------------------------------- */
function FilterBar({ filters, setFilter, onReset, sectors }) {
  return (
    <div className="search-box">
      <input
        value={filters.search}
        onChange={e => setFilter('search', e.target.value)}
        placeholder="Search by property number or caretaker name..."
      />

      <select value={filters.type} onChange={e => setFilter('type', e.target.value)}>
        <option value="All">All Types</option>
        {PROPERTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>

      <select value={filters.sector} onChange={e => setFilter('sector', e.target.value)}>
        <option value="All">All Sectors</option>
        {sectors.map(s => <option key={s} value={s}>{s}</option>)}
      </select>

      <select value={filters.sort} onChange={e => setFilter('sort', e.target.value)}>
        <option value="sector">Sector (A-Z)</option>
        <option value="rent-low">Rent: Low to High</option>
        <option value="rent-high">Rent: High to Low</option>
        <option value="type">Property Type</option>
      </select>

      <button type="button" className="cancel-button" onClick={onReset}>Reset</button>
    </div>
  )
}

function Pagination({ currentPage, totalPages, setCurrentPage, itemsPerPage, setItemsPerPage, total }) {
  return (
    <div className="pagination">
      <button
        type="button"
        className="cancel-button"
        disabled={currentPage <= 1}
        onClick={() => setCurrentPage(p => p - 1)}
      >
        ← Previous
      </button>

      <span>Page {currentPage} of {totalPages || 1} · {total} properties</span>

      <button
        type="button"
        className="cancel-button"
        disabled={currentPage >= totalPages}
        onClick={() => setCurrentPage(p => p + 1)}
      >
        Next →
      </button>

      <select value={itemsPerPage} onChange={e => setItemsPerPage(Number(e.target.value))}>
        {PAGE_SIZES.map(n => <option key={n} value={n}>{n} / page</option>)}
      </select>
    </div>
  )
}

/* ---------- Status (WhatsApp-style, 24 hours) ---------- */
const STATUS_COLORS = ['#176b42', '#1d4ed8', '#7c3aed', '#be123c', '#b45309', '#111827']

function statusAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.floor(mins / 60)
  return h < 24 ? `${h} hr ago` : `${Math.floor(h / 24)} day ago`
}

// every phone / browser gets its own anonymous id (used for "viewed by" and for replies)
function getViewerKey() {
  try {
    let k = window.localStorage.getItem('ph_viewer_key')
    if (!k) {
      k = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : 'v' + Math.random().toString(36).slice(2) + Date.now().toString(36)
      window.localStorage.setItem('ph_viewer_key', k)
    }
    return k
  } catch { return 'anonymous-viewer' }
}

// Company logo with a ring: company colour = new, grey = already seen. One segment per status.
function StatusLogo({ companyInfo, statuses, seen, onOpen }) {
  const accent = companyInfo?.theme_color || '#b08d57'
  const logo = companyInfo?.logo_url
    ? <img loading="lazy" src={companyInfo.logo_url} alt="Company logo" />
    : <span className="public-brand-monogram">{(companyInfo?.name || 'P').slice(0, 1)}</span>
  const n = statuses.length
  if (!n) return logo
  const R = 46
  const C = 2 * Math.PI * R
  const seg = C / n
  const gap = n > 1 ? 7 : 0
  const dash = Math.max(2, seg - gap)
  return (
    <button type="button" className="status-logo has-status" onClick={onOpen} aria-label="View status updates">
      {logo}
      <svg className="status-ring" viewBox="0 0 100 100" aria-hidden="true">
        {statuses.map((s, i) => (
          <circle key={s.id} cx="50" cy="50" r={R} fill="none" strokeWidth="5" strokeLinecap="round"
            stroke={seen.has(s.id) ? '#9aa0a6' : accent}
            strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-(i * seg + gap / 2)}
            transform="rotate(-90 50 50)" />
        ))}
      </svg>
    </button>
  )
}

function StatusViewer({ statuses, startIndex = 0, company, accent, onSeen, onClose, canReply, messages = [], onSend, onMarkRead }) {
  const [index, setIndex] = useState(Math.min(Math.max(0, startIndex), Math.max(0, statuses.length - 1)))
  const [held, setHeld] = useState(false)
  const [typing, setTyping] = useState(false)
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [muted, setMuted] = useState(false)
  const [videoDur, setVideoDur] = useState(0)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const pressAt = useRef(0)
  const touch = useRef(null)
  const videoRef = useRef(null)
  const current = statuses[index]
  const isVid = !!current && (current.kind === 'video' || (current.kind === 'photo' && isVideo(current.image_url)))
  const isText = !!current && current.kind === 'text'
  const halted = held || typing || dragging

  useEffect(() => { if (current) onSeen?.(current.id); setVideoDur(0) }, [current?.id])
  useEffect(() => {
    if (!canReply || !current) return
    if (messages.some(m => m.status_id === current.id && m.from_admin && !m.read_at)) onMarkRead?.()
  }, [current?.id, messages.length])

  // the video plays / pauses together with the progress bar
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (halted) { v.pause(); return }
    const p = v.play()
    if (p && p.catch) p.catch(() => setMuted(true))
  }, [halted, current?.id, muted, videoDur])

  const next = () => { if (index + 1 < statuses.length) setIndex(index + 1); else onClose() }
  const prev = () => setIndex(Math.max(0, index - 1))
  const tap = (fn) => () => { if (Date.now() - pressAt.current < 350) fn() }

  useEffect(() => {
    const onKey = (e) => {
      if (e.target && e.target.tagName === 'INPUT') return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') next()
      if (e.key === 'ArrowLeft') prev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // swipe up (or down) closes the status
  const onTouchStart = (e) => {
    if (e.target.closest && e.target.closest('.status-reply')) return
    const t = e.touches[0]
    touch.current = { x: t.clientX, y: t.clientY, lock: null }
  }
  const onTouchMove = (e) => {
    const s = touch.current
    if (!s) return
    const t = e.touches[0]
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (s.lock === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) s.lock = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
    if (s.lock === 'y') { setDragging(true); setDragY(dy) }
  }
  const onTouchEnd = () => {
    const s = touch.current
    touch.current = null
    if (s && s.lock === 'y' && Math.abs(dragY) > 90) { onClose(); return }
    setDragging(false)
    setDragY(0)
  }

  const submit = async (e) => {
    e.preventDefault()
    const msg = reply.trim()
    if (!msg || sending || !onSend) return
    setSending(true)
    const ok = await onSend(msg, current.id)
    setSending(false)
    if (ok) setReply('')
  }

  if (!current) return null
  const seconds = isVid ? videoDur : (isText ? Math.min(12, Math.max(5, Math.ceil((current.text_content || '').length / 16))) : 6)
  const hold = { onPointerDown: () => { pressAt.current = Date.now(); setHeld(true) }, onPointerUp: () => setHeld(false), onPointerLeave: () => setHeld(false), onPointerCancel: () => setHeld(false) }
  const thread = messages.filter(m => m.status_id === current.id).slice(-3)
  const rootStyle = { transform: `translateY(${dragY}px)`, opacity: 1 - Math.min(Math.abs(dragY) / 420, 0.6), transition: dragging ? 'none' : 'transform .2s, opacity .2s' }

  return (
    <div className="status-viewer" style={rootStyle} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      <div className="status-bars">
        {statuses.map((s, i) => (
          <span className="status-bar" key={s.id}>
            <i key={i === index ? `run${index}` : `s${i}`} className={i < index ? 'done' : (i === index && seconds > 0) ? 'run' : ''}
              style={i === index && seconds > 0 ? { animationDuration: `${seconds}s`, animationPlayState: halted ? 'paused' : 'running' } : undefined}
              onAnimationEnd={i === index && !isVid ? next : undefined} />
          </span>
        ))}
      </div>
      <div className="status-head">
        {company?.logo_url ? <img loading="lazy" src={company.logo_url} alt="" /> : <span className="status-head-mono">{(company?.name || 'P').slice(0, 1)}</span>}
        <div><strong>{company?.name || 'Status'}</strong><small>{statusAgo(current.created_at)}</small></div>
        {isVid && <button type="button" className="status-close" onClick={() => setMuted(m => !m)} aria-label="Sound">{muted ? '🔇' : '🔊'}</button>}
        <button type="button" className="status-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className={`status-body ${isText ? 'is-text' : 'is-photo'}`} style={isText ? { background: current.bg_color || accent } : undefined} {...hold}>
        {isText
          ? <p className="status-text">{current.text_content}</p>
          : <>
            {isVid
              ? <video key={current.id} ref={videoRef} src={current.image_url} playsInline autoPlay muted={muted} preload="auto"
                onLoadedMetadata={e => setVideoDur(e.currentTarget.duration || 0)} onEnded={next} />
              : <img loading="lazy" src={thumb(current.image_url, 1080)} alt="Status" draggable={false} />}
            {current.text_content && <p className="status-caption">{current.text_content}</p>}
          </>}
        <button type="button" className="status-tap status-tap-left" onClick={tap(prev)} aria-label="Previous" />
        <button type="button" className="status-tap status-tap-right" onClick={tap(next)} aria-label="Next" />
      </div>
      {canReply && (
        <>
          {thread.length > 0 && (
            <div className="status-thread">
              {thread.map(m => <p key={m.id} className={m.from_admin ? 'them' : 'me'}>{m.image_url && <MsgImage url={m.image_url} />}{m.message}{!m.from_admin && <MsgTick read={!!m.read_at} />}</p>)}
            </div>
          )}
          <form className="status-reply" onSubmit={submit}>
            <input value={reply} maxLength={500} placeholder="Reply to this status…" onChange={e => setReply(e.target.value)} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />
            <button type="submit" disabled={sending || !reply.trim()}>{sending ? '…' : 'Send'}</button>
          </form>
        </>
      )}
    </div>
  )
}

function MsgTick({ read }) {
  return <span className={`tick ${read ? 'seen' : ''}`}>{read ? '✓✓' : '✓'}</span>
}
function MsgImage({ url }) {
  return <a href={url} target="_blank" rel="noreferrer"><img className="msg-photo" src={thumb(url, 500)} alt="Photo" loading="lazy" /></a>
}

// Viewer app: notices from the company + chat with the company (one photo per message)
function InboxPanel({ company, notices, messages, onSend, onMarkRead, onClose }) {
  const [tab, setTab] = useState(notices.length || !messages.length ? 'notices' : 'messages')
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [fileKey, setFileKey] = useState(0)
  const [sending, setSending] = useState(false)
  const endRef = useRef(null)
  const unreadFromCompany = messages.some(m => m.from_admin && !m.read_at)
  useEffect(() => { if (tab === 'messages' && unreadFromCompany) onMarkRead?.() }, [tab, messages.length])
  useEffect(() => { if (tab === 'messages' && endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: 'end' }) }, [tab, messages.length])
  const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const pick = (e) => {
    const f = e.target.files && e.target.files[0]
    if (!f) return
    if (!(f.type || '').startsWith('image/')) { alert('Please choose a photo.'); setFileKey(k => k + 1); return }
    if (f.size > 10 * 1024 * 1024) { alert('Photo is too big (max 10 MB).'); setFileKey(k => k + 1); return }
    setFile(f)
  }
  const submit = async (e) => {
    e.preventDefault()
    const msg = text.trim()
    if ((!msg && !file) || sending) return
    setSending(true)
    const ok = await onSend(msg, null, file)
    setSending(false)
    if (ok) { setText(''); setFile(null); setFileKey(k => k + 1) }
  }
  return (
    <div className="inbox-overlay" onClick={onClose}>
      <section className="inbox-sheet" onClick={e => e.stopPropagation()}>
        <header className="inbox-head">
          <strong>{company?.name || 'Updates'}</strong>
          <button type="button" className="inbox-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="inbox-tabs">
          <button type="button" className={tab === 'notices' ? 'on' : ''} onClick={() => setTab('notices')}>🔔 Notices ({notices.length})</button>
          <button type="button" className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>💬 Messages ({messages.length})</button>
        </div>
        {tab === 'notices' ? (
          <div className="inbox-list">
            {!notices.length && <p className="inbox-empty">No notices yet.</p>}
            {notices.map(n => (
              <article className="inbox-notice" key={n.id}>
                <strong>{n.title}</strong>
                {n.body && <p>{n.body}</p>}
                <small>{when(n.created_at)}{n.edited_at ? ' · edited' : ''}</small>
              </article>
            ))}
          </div>
        ) : (
          <>
            <div className="inbox-list inbox-chat">
              {!messages.length && <p className="inbox-empty">No messages yet. Reply to a status or write below.</p>}
              {messages.map(m => (
                <div key={m.id} className={`inbox-bubble ${m.from_admin ? 'them' : 'me'}`}>
                  {m.status_label && m.status_label !== 'Chat' && <small>on: {m.status_label}</small>}
                  {m.image_url && <MsgImage url={m.image_url} />}
                  {m.message && <p>{m.message}</p>}
                  <small>{when(m.created_at)}{!m.from_admin && <MsgTick read={!!m.read_at} />}</small>
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {file && <div className="attach-chip">📷 {file.name}<button type="button" onClick={() => { setFile(null); setFileKey(k => k + 1) }}>×</button></div>}
            <form className="inbox-form" onSubmit={submit}>
              <label className="attach-btn" title="Attach one photo">📎<input key={fileKey} type="file" accept="image/*" hidden onChange={pick} /></label>
              <input value={text} maxLength={500} placeholder="Write a message…" onChange={e => setText(e.target.value)} />
              <button type="submit" disabled={sending || (!text.trim() && !file)}>{sending ? '…' : 'Send'}</button>
            </form>
          </>
        )}
      </section>
    </div>
  )
}

// Admin: post status (text / photos / videos), see viewers, send & edit notices, chat with viewers
function StatusManager({ accent, statuses, views = {}, notices = [], replies = [], posting, onPost, onDelete, onPreview, onSendNotice, onDeleteNotice, onEditNotice, onAdminReply, onMarkRead, onRefresh }) {
  const [mode, setMode] = useState('text')
  const [text, setText] = useState('')
  const [color, setColor] = useState('')
  const [files, setFiles] = useState([])
  const [fileKey, setFileKey] = useState(0)
  const [openViews, setOpenViews] = useState(null)
  const [noticeTitle, setNoticeTitle] = useState('')
  const [noticeBody, setNoticeBody] = useState('')
  const [noticeBusy, setNoticeBusy] = useState(false)
  const [openConv, setOpenConv] = useState(null)
  const [draft, setDraft] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)
  const [tab, setTab] = useState('status')
  const [draftFile, setDraftFile] = useState(null)
  const [fileKey2, setFileKey2] = useState(0)
  const [editId, setEditId] = useState(null)
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const bg = color || accent || '#176b42'

  const convs = useMemo(() => {
    const map = new Map()
    replies.forEach(r => {
      const c = map.get(r.viewer_key) || { viewerKey: r.viewer_key, viewerName: '', msgs: [] }
      if (!r.from_admin && r.viewer_name) c.viewerName = r.viewer_name
      c.msgs.push(r)
      map.set(r.viewer_key, c)
    })
    return [...map.values()]
      .map(c => ({ ...c, last: c.msgs[c.msgs.length - 1] }))
      .map(c => ({ ...c, unread: c.msgs.filter(x => !x.from_admin && !x.read_at).length }))
      .sort((a, b) => new Date(b.last.created_at) - new Date(a.last.created_at))
  }, [replies])
  const waiting = replies.filter(r => !r.from_admin && !r.read_at).length

  const submit = async (e) => {
    e.preventDefault()
    if (mode === 'text' && !text.trim()) return alert('Write something for the status.')
    if (mode === 'media' && !files.length) return alert('Choose at least one photo or video.')
    const ok = await onPost({ mode, text: text.trim(), color: bg, files })
    if (ok) { setText(''); setFiles([]); setFileKey(k => k + 1) }
  }
  const sendNotice = async (e) => {
    e.preventDefault()
    if (!noticeTitle.trim()) return alert('Write the notification title.')
    setNoticeBusy(true)
    const ok = await onSendNotice({ title: noticeTitle.trim(), body: noticeBody.trim() })
    setNoticeBusy(false)
    if (ok) { setNoticeTitle(''); setNoticeBody('') }
  }
  const sendReply = async (conv) => {
    const msg = draft.trim()
    if ((!msg && !draftFile) || replyBusy) return
    setReplyBusy(true)
    const ok = await onAdminReply({ viewerKey: conv.viewerKey, viewerName: conv.viewerName, statusId: conv.last.status_id, statusLabel: conv.last.status_label }, msg, draftFile)
    setReplyBusy(false)
    if (ok) { setDraft(''); setDraftFile(null); setFileKey2(k => k + 1) }
  }

  return (
    <div className="property-section">
      <div className="section-heading">
        <div><h2>Status</h2><p>Post text, photos or videos. Viewers see them on the company logo for 24 hours.</p></div>
        <span className="count">{statuses.length} live</span>
      </div>

      <div className="status-tabs">
        <button type="button" className={tab === 'status' ? 'on' : ''} onClick={() => setTab('status')}>🖼 Status ({statuses.length})</button>
        <button type="button" className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>💬 Messages{waiting ? <b>{waiting}</b> : null}</button>
        <button type="button" className={tab === 'notify' ? 'on' : ''} onClick={() => setTab('notify')}>🔔 Send Notification</button>
      </div>

      {tab === 'status' && (
      <>
      <form className="status-compose" onSubmit={submit}>
        <div className="status-mode">
          <button type="button" className={`unit-chip ${mode === 'text' ? 'on' : ''}`} onClick={() => setMode('text')}>✎ Text</button>
          <button type="button" className={`unit-chip ${mode === 'media' ? 'on' : ''}`} onClick={() => setMode('media')}>🖼 Photos / Videos</button>
        </div>
        {mode === 'text' ? (
          <>
            <div className="status-preview" style={{ background: bg }}><p>{text || 'Your status text…'}</p></div>
            <textarea rows="3" maxLength={300} placeholder="Write your status (e.g. New 1RK available in Sector 39)" value={text} onChange={e => setText(e.target.value)} />
            <div className="status-colors">
              {[accent, ...STATUS_COLORS].filter(Boolean).map((c, i) => (
                <button type="button" key={c + i} className={`status-color ${bg === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label="Background colour" />
              ))}
            </div>
          </>
        ) : (
          <>
            <input key={fileKey} type="file" multiple accept="image/*,video/*" onChange={e => setFiles(Array.from(e.target.files || []))} />
            <small>{files.length ? `${files.length} file(s) selected, each one becomes its own status.` : 'You can select many photos and videos together (videos: up to ~30 seconds work best).'}</small>
            <textarea rows="2" maxLength={200} placeholder="Caption (optional, shown on every selected file)" value={text} onChange={e => setText(e.target.value)} />
          </>
        )}
        <button className="add-button" type="submit" disabled={posting}>{posting ? 'Posting…' : 'Post Status'}</button>
      </form>

      <div className="status-list">
        {!statuses.length && <div className="tour-empty-state">No live status. Post one above.</div>}
        {statuses.map((s, i) => {
          const vs = views[s.id] || []
          const vid = s.kind === 'video' || (s.kind === 'photo' && isVideo(s.image_url))
          const poster = vid ? videoPoster(s.image_url) : null
          return (
            <div className="status-row" key={s.id}>
              {s.kind === 'text'
                ? <span className="status-swatch" style={{ background: s.bg_color || accent }}>Aa</span>
                : (vid && !poster) ? <span className="status-swatch" style={{ background: '#111' }}>▶</span>
                  : <img loading="lazy" src={vid ? poster : thumb(s.image_url, 160)} alt="" />}
              <div className="status-row-text">
                <strong>{s.text_content ? (s.text_content.length > 60 ? s.text_content.slice(0, 60) + '…' : s.text_content) : (vid ? 'Video status' : 'Photo status')}</strong>
                <small>Posted {statusAgo(s.created_at)} · disappears in {Math.max(1, Math.ceil((new Date(s.expires_at).getTime() - Date.now()) / 3600000))} hr</small>
                <button type="button" className="status-views-link" onClick={() => setOpenViews(openViews === s.id ? null : s.id)}>👁 {vs.length} {vs.length === 1 ? 'viewer' : 'viewers'}</button>
              </div>
              <button type="button" className="cancel-button" onClick={() => onPreview(i)}>Preview</button>
              <button type="button" className="cancel-button danger-button" onClick={() => onDelete(s)}>Delete</button>
              {openViews === s.id && (
                <div className="status-viewers">
                  {!vs.length && <small>No one has viewed this yet.</small>}
                  {vs.map((v, k) => <span key={k}>{v.viewer_name || 'Guest'} <small>{statusAgo(v.viewed_at)}</small></span>)}
                </div>
              )}
            </div>
          )
        })}
      </div>

      </>
      )}

      {tab === 'messages' && (
      <>
      <div className="status-block">
        <div className="section-heading"><div><h2>Messages</h2><p>Viewers reply on your status. {waiting ? waiting + ' unread message(s).' : 'No unread messages.'}</p></div>
          <button type="button" className="cancel-button" onClick={onRefresh}>↻ Refresh</button></div>
        {!convs.length && <div className="tour-empty-state">No messages yet.</div>}
        {convs.map(c => (
          <div className={`conv ${c.unread ? 'needs' : ''}`} key={c.viewerKey}>
            <button type="button" className="conv-head" onClick={() => { const opening = openConv !== c.viewerKey; setOpenConv(opening ? c.viewerKey : null); setDraft(''); setDraftFile(null); if (opening && c.unread) onMarkRead(c.viewerKey) }}>
              <strong>{c.viewerName || 'Guest'}</strong>
              <span>{c.last.message.length > 50 ? c.last.message.slice(0, 50) + '…' : c.last.message}</span>
              {c.unread > 0 && <b>{c.unread}</b>}
            </button>
            {openConv === c.viewerKey && (
              <div className="conv-body">
                {c.msgs.map(m => (
                  <div key={m.id} className={`inbox-bubble ${m.from_admin ? 'me' : 'them'}`}>
                    {m.status_label && m.status_label !== 'Chat' && <small>on: {m.status_label}</small>}
                    {m.image_url && <MsgImage url={m.image_url} />}
                    {m.message && <p>{m.message}</p>}
                    <small>{statusAgo(m.created_at)}{m.from_admin && <MsgTick read={!!m.read_at} />}</small>
                  </div>
                ))}
                {draftFile && <div className="attach-chip">📷 {draftFile.name}<button type="button" onClick={() => { setDraftFile(null); setFileKey2(k => k + 1) }}>×</button></div>}
                <div className="inbox-form">
                  <label className="attach-btn" title="Attach one photo">📎<input key={fileKey2} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files && e.target.files[0]; if (f && (f.type || '').startsWith('image/') && f.size <= 10 * 1024 * 1024) setDraftFile(f); else if (f) { alert('Choose a photo up to 10 MB.'); setFileKey2(k => k + 1) } }} /></label>
                  <input value={draft} maxLength={500} placeholder="Write a reply…" onChange={e => setDraft(e.target.value)} />
                  <button type="button" disabled={replyBusy || (!draft.trim() && !draftFile)} onClick={() => sendReply(c)}>{replyBusy ? '…' : 'Send'}</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      </>
      )}

      {tab === 'notify' && (
      <>
      <div className="status-block">
        <div className="section-heading"><div><h2>Send notification</h2><p>Shows on the 🔔 bell of everyone who uses your link (new property, new rent, offers).</p></div></div>
        <form className="status-compose" onSubmit={sendNotice}>
          <input value={noticeTitle} maxLength={80} placeholder="Title (e.g. New 1BHK in Sector 50)" onChange={e => setNoticeTitle(e.target.value)} />
          <textarea rows="2" maxLength={300} placeholder="Message (optional)" value={noticeBody} onChange={e => setNoticeBody(e.target.value)} />
          <button className="add-button" type="submit" disabled={noticeBusy}>{noticeBusy ? 'Sending…' : 'Send Notification'}</button>
        </form>
        <div className="status-list">
          {notices.map(n => editId === n.id ? (
            <div className="status-row" key={n.id}>
              <div className="status-row-text" style={{ flex: '1 1 100%' }}>
                <input value={editTitle} maxLength={80} onChange={e => setEditTitle(e.target.value)} />
                <textarea rows="2" maxLength={300} value={editBody} onChange={e => setEditBody(e.target.value)} />
              </div>
              <button type="button" className="add-button" onClick={async () => {
                if (!editTitle.trim()) return alert('Title cannot be empty.')
                const ok = await onEditNotice(n, { title: editTitle.trim(), body: editBody.trim() })
                if (ok) setEditId(null)
              }}>Save</button>
              <button type="button" className="cancel-button" onClick={() => setEditId(null)}>Cancel</button>
            </div>
          ) : (
            <div className="status-row" key={n.id}>
              <div className="status-row-text"><strong>{n.title}</strong>{n.body && <small>{n.body}</small>}<small>{statusAgo(n.created_at)}{n.edited_at ? ' · edited' : ''}</small></div>
              <button type="button" className="cancel-button" onClick={() => { setEditId(n.id); setEditTitle(n.title); setEditBody(n.body || '') }}>Edit</button>
              <button type="button" className="cancel-button danger-button" onClick={() => onDeleteNotice(n)}>Delete</button>
            </div>
          ))}
        </div>
      </div>
      </>
      )}
    </div>
  )
}

function UnitChips({ units, value, onChange }) {
  return (
    <div className="unit-pick">
      <small>Copy / share details for:</small>
      {['All', ...units.map(u => u.type)].map(t => (
        <button type="button" key={t} className={`unit-chip ${value === t ? 'on' : ''}`} onClick={() => onChange(t)}>
          {t === 'All' ? (units.length > 2 ? 'All' : 'Both') : t}
        </button>
      ))}
    </div>
  )
}

function PublicCard({ property, onView, onShareClient }) {
  const [unitSel, setUnitSel] = useState('All')
  const unitList = getUnits(property)
  const view = withUnit(property, unitSel)
  const allPhotos = (property.media_urls || []).filter(url => !isVideo(url))
  const photos = allPhotos.slice(0, 4)
  return (
    <article className="public-property-card">
      <button className={`property-photo-collage collage-count-${photos.length}`} onClick={() => onView(property)} aria-label={`Open property ${property.id} photos`}>
        {photos.length ? photos.map((url, index) => (
          <span className="collage-photo" key={`${url}-${index}`}>
            <img src={thumb(url, 500)} alt={`Property ${property.id} photo ${index + 1}`} loading="lazy" decoding="async" />
            {index === 3 && allPhotos.length > 4 && <b>+{allPhotos.length - 4}</b>}
          </span>
        )) : <span className="collage-empty">No photos available</span>}
      </button>
      <div className="public-property-card-content">
        <div className="public-property-card-title">
          <div><small>{property.sector || 'Property'}</small><h3>#{property.id} · {typeLabel(view)}</h3></div>
          <strong>{cardRent(view)}<small>/ month</small></strong>
        </div>
        {unitList.length > 1 && <UnitChips units={unitList} value={unitSel} onChange={setUnitSel} />}
        <p>{property.location || 'Location not added'}</p>
        <div className="public-card-actions">
          <button className="add-button" onClick={() => onView(property)}>View Property</button>
          <button className="cancel-button" onClick={() => copyPropertyText(view)}>Copy Details</button>
          <button className="cancel-button" onClick={() => copyMapLink(property)}>Copy Map Link</button>
          <button type="button" className="client-share-button client-share-property-button" onClick={() => onShareClient?.(property.rowId, unitSel === 'All' ? null : unitSel)} disabled={!property.rowId} title={!property.rowId ? 'Property ID is not available yet' : 'Create a private client link'}>Share Property with Client</button>
        </div>
        {property.phone && <a className="public-call-link" href={phoneHref(property.phone)}>Call Caretaker · {property.phone}</a>}
      </div>
    </article>
  )
}

function PropertyTable({ rows, onView, onEdit, onDuplicate, onShareClient, publicView, loadingList }) {
  const emptyText = loadingList ? 'Loading properties…' : 'No properties found.'
  if (publicView) {
    return (
      <div className="property-mobile-cards public-property-grid">
        {rows.map(property => <PublicCard key={property.rowId || `${property.id}-${property.sector}-${property.location}`} property={property} onView={onView} onShareClient={onShareClient} />)}
        {!rows.length && <p className="public-empty-state">{emptyText}</p>}
      </div>
    )
  }

  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>SECTOR</th><th>PROPERTY</th><th>LOCATION</th><th>TYPE</th><th>MONTHLY RENT</th><th>CARETAKER</th><th>PHONE</th><th>DETAILS</th></tr></thead>
        <tbody>
          {rows.map(property => (
            <tr key={property.rowId || `${property.id}-${property.sector}-${property.location}`}>
              <td>{property.sector}</td><td>{onEdit ? <button className="action-link" onClick={() => onView(property)}><strong>#{property.id}</strong></button> : <strong>#{property.id}</strong>}</td><td>{property.location || 'Not added'}</td><td>{typeLabel(property)}</td><td>{rentLabel(property)}</td><td>{property.caretaker || 'Not added'}</td>
              <td>{property.phone ? <a href={phoneHref(property.phone)}>{property.phone}</a> : 'Not added'}</td>
              <td>
                <div className="row-actions">
                  {onEdit
                    ? <button className="action-link" onClick={() => onEdit(property)}>Edit</button>
                    : <button className="action-link" onClick={() => onView(property)}>View</button>}
                  {onDuplicate && <button className="action-link" onClick={() => onDuplicate(property)}>Duplicate</button>}
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan="8">{emptyText}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}


function ClientShareCollection({ properties: allProperties }) {
  const [selectedProperty, setSelectedProperty] = useState(null)
  const [openFolder, setOpenFolder] = useState(null)
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState(null)
  const [filters, setFilters] = useState({ type: 'All', sector: 'All', sort: 'sector' })
  const setFilter = (key, value) => { setFilters(prev => ({ ...prev, [key]: value })); setPage(1) }
  const clientSectors = useMemo(() => [...new Set(allProperties.map(p => p.sector).filter(Boolean))].sort(), [allProperties])
  const properties = useMemo(() => {
    const list = allProperties.filter(p =>
      (filters.type === 'All' || getUnits(p).some(u => u.type === filters.type)) &&
      (filters.sector === 'All' || p.sector === filters.sector))
    const minRent = p => Math.min(...getUnits(p).map(u => Number(u.rent) || 0))
    return [...list].sort((a, b) => {
      if (filters.sort === 'sector') return String(a.sector || '').localeCompare(String(b.sector || ''), undefined, { numeric: true, sensitivity: 'base' })
      if (filters.sort === 'rent-low') return minRent(a) - minRent(b)
      if (filters.sort === 'rent-high') return minRent(b) - minRent(a)
      if (filters.sort === 'type') {
        const ai = PROPERTY_TYPES.indexOf(getUnits(a)[0].type)
        const bi = PROPERTY_TYPES.indexOf(getUnits(b)[0].type)
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
      }
      return 0
    })
  }, [allProperties, filters])
  const isMultiShare = allProperties.length > 1
  const pageSize = 30
  const totalPages = Math.max(1, Math.ceil(properties.length / pageSize))
  const visibleProperties = properties.slice((page - 1) * pageSize, page * pageSize)
  const folders = selectedProperty ? getFolders(selectedProperty) : []
  const activeFolder = folders.find(folder => folder.id === openFolder) || null
  const showFolderOverview = folders.length > 1 && !activeFolder
  const visibleMedia = activeFolder ? activeFolder.items : folders.flatMap(folder => folder.items)
  const photoList = visibleMedia

  const openProperty = property => { setSelectedProperty(property); setOpenFolder(null) }
  const closeProperty = () => { setSelectedProperty(null); setOpenFolder(null) }

  return (
    <>
      {/* Filters + property count only when the broker shared MANY properties */}
      {isMultiShare && (
        <>
      <div className="client-share-filters">
        <select value={filters.type} onChange={e => setFilter('type', e.target.value)}>
          <option value="All">All Types (RK / BHK)</option>
          {PROPERTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={filters.sector} onChange={e => setFilter('sector', e.target.value)}>
          <option value="All">All Sectors</option>
          {clientSectors.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={filters.sort} onChange={e => setFilter('sort', e.target.value)}>
          <option value="sector">Sector (A-Z)</option>
          <option value="rent-low">Rent: Low to High</option>
          <option value="rent-high">Rent: High to Low</option>
          <option value="type">Property Type</option>
        </select>
        <button type="button" onClick={() => { setFilters({ type: 'All', sector: 'All', sort: 'sector' }); setPage(1) }}>Reset</button>
        <span className="client-share-count">{properties.length} properties</span>
      </div>
      {!properties.length && <p className="client-share-message">No properties match these filters.</p>}
        </>
      )}
      <div className="client-share-grid">
        {visibleProperties.map((property, index) => {
          const media = Array.isArray(property.media_urls) ? property.media_urls : []
          const previews = media.filter(url => !isVideo(url)).slice(0, 4)
          return (
            <article className="client-share-card client-share-property-card" key={`${property.sector || 'sector'}-${index}`}>
              <button type="button" className={`client-share-collage collage-count-${previews.length}`} onClick={() => openProperty(property)} aria-label={`View ${property.sector || 'property'} photos and videos`}>
                {previews.length ? previews.map((url, mediaIndex) => <span className="collage-photo" key={`${url}-${mediaIndex}`}><img src={thumb(url, 500)} alt="Property preview" loading="lazy" />{mediaIndex === 3 && media.filter(item => !isVideo(item)).length > 4 && <b>+{media.filter(item => !isVideo(item)).length - 4}</b>}</span>) : media.length ? <span className="client-share-video-cover">▶ Video available</span> : <span className="client-share-no-media">No photos or videos</span>}
              </button>
              <div className="client-share-card-heading"><div><span>SECTOR</span><h2>{property.sector || 'Not specified'}</h2>{typeLabel(property) && <em className="client-share-type">{typeLabel(property)}</em>}</div><strong>{cardRent(property)}<small>/ month</small></strong></div>
              <button type="button" className="client-share-open-button" onClick={() => openProperty(property)}>View Photos &amp; Videos</button>
            </article>
          )
        })}
      </div>
      {totalPages > 1 && <div className="client-share-pagination"><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>← Previous</button><span>Page {page} of {totalPages} · {properties.length} properties</span><button type="button" disabled={page >= totalPages} onClick={() => setPage(value => value + 1)}>Next →</button></div>}

      {selectedProperty && (
        <div className="client-share-modal-overlay" onClick={closeProperty}>
          <section className="client-share-modal" onClick={event => event.stopPropagation()}>
            <header className="client-share-modal-header"><div><span>SECTOR</span><h2>{selectedProperty.sector || 'Not specified'}</h2>{typeLabel(selectedProperty) && <em className="client-share-type">{typeLabel(selectedProperty)}</em>}<strong>{getUnits(selectedProperty).length > 1 ? getUnits(selectedProperty).map((u, i) => <span key={i} style={{ display: 'block' }}>{u.type} · {formatRent(u.rent)}<small> / month</small></span>) : <>{formatRent(selectedProperty.rent)}<small> / month</small></>}</strong></div><button type="button" onClick={closeProperty} aria-label="Close">×</button></header>
            <div className="client-share-modal-subhead"><div><h3>{activeFolder && folders.length > 1 ? activeFolder.title : 'Photos & Videos'}</h3><p>{activeFolder ? `${activeFolder.items.length} files` : `${visibleMedia.length} files in ${folders.length} folders`}</p></div>{activeFolder && folders.length > 1 && <button type="button" onClick={() => setOpenFolder(null)}>← All folders</button>}</div>
            {showFolderOverview ? (
              <div className="folder-grid">{folders.map(folder => { const cover = folder.items.find(item => !isVideo(item.url)); return <button key={folder.id} className="folder-card" onClick={() => setOpenFolder(folder.id)}><span className="folder-cover">{cover ? <img src={thumb(cover.url, 420)} alt={folder.title} loading="lazy" /> : <span className="folder-icon">🎬</span>}<b>{folder.items.length}</b></span><span className="folder-name">{folder.title}</span><small>{folder.items.length} files</small></button> })}</div>
            ) : (
              <div className="client-share-media-view">{visibleMedia.map((item, index) => <div className="client-share-media-item" key={`${item.url}-${index}`}>{isVideo(item.url) ? <video src={item.url} controls playsInline preload="metadata" /> : <button type="button" className="client-share-photo-button" onClick={() => setPreview({ images: photoList.map(p => ({ url: p.url, label: p.label, folder: p.folder })), index: Math.max(0, photoList.findIndex(p => p.url === item.url)) })} aria-label={`Open photo ${index + 1} full screen`}><img src={thumb(item.url, 1000)} alt={`Property photo ${index + 1}`} loading="lazy" /></button>}{item.label && <small>{item.label}</small>}</div>)}{!visibleMedia.length && <p className="client-share-no-media">Photos and videos are not available.</p>}</div>
            )}
          </section>
        </div>
      )}
      {preview && <ImagePreview images={preview.images} initialIndex={preview.index} onClose={() => setPreview(null)} />}
    </>
  )
}

function DetailsModal({
  property, isAdmin, onClose, onEdit, onDelete, onDuplicate, onPreview,
  selectedMedia, setSelectedMedia, onRemoveOne, onRemoveSelected, onReplace
}) {
  const folders = useMemo(() => getFolders(property), [property])
  const [openFolder, setOpenFolder] = useState(null)
  const [selectMode, setSelectMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [textPending, setTextPending] = useState(false)
  const [shareDebug, setShareDebug] = useState('')
  const [unitSel, setUnitSel] = useState('All')
  const unitList = getUnits(property)
  // only the chosen type (e.g. 1RK) goes into copied text / share caption
  const shareProp = useMemo(() => withUnit(property, unitSel), [property, unitSel])
  const copyPropertyDetails = () => copyPropertyText(shareProp)

  const currentFolder = folders.find(f => f.id === openFolder) || (folders.length === 1 ? folders[0] : null)
  const showOverview = folders.length > 1 && !currentFolder
  const visibleItems = currentFolder ? currentFolder.items : folders.flatMap(f => f.items)
  const visibleUrls = new Set(visibleItems.map(i => i.url))
  const selectedVisible = selectedMedia.filter(url => visibleUrls.has(url))
  const actionItems = selectedVisible.length ? visibleItems.filter(i => selectedVisible.includes(i.url)) : visibleItems
  const sig = actionItems.map(i => i.url).join('|')
  const countLabel = selectedVisible.length ? `Selected (${actionItems.length})` : `All (${actionItems.length})`
  const canShare = typeof navigator !== 'undefined' && !!navigator.share && !!navigator.canShare
  const totalFiles = (property.media_urls || []).length
  const allSelected = visibleItems.length > 0 && selectedVisible.length === visibleItems.length

  const openFolderById = (id) => { setOpenFolder(id); setSelectMode(false); setSelectedMedia([]); setNotice(''); setTextPending(false) }
  const toggleSelectMode = () => { setSelectMode(v => !v); setSelectedMedia([]) }
  const toggleOne = (url) => setSelectedMedia(prev => prev.includes(url) ? prev.filter(x => x !== url) : [...prev, url])

  const sharingRef = useRef(false)
  const [preparedTick, setPreparedTick] = useState(0)
  const [batchNo, setBatchNo] = useState(0)
  const onIOSDevice = isIOSDevice()
  const settled = actionItems.filter(i => isShareReady(i)).length
  const allReady = actionItems.length > 0 && settled === actionItems.length
  const plan = useMemo(() => buildShareBatches(actionItems, onIOSDevice), [sig, preparedTick])

  useEffect(() => { setBatchNo(0) }, [sig])

  // Start getting the files ready the moment a folder is open, so Share / Download are instant.
  useEffect(() => {
    if (showOverview || !actionItems.length) return undefined
    let cancelled = false
    prepareShareItems(actionItems, () => { if (!cancelled) setPreparedTick(n => n + 1) })
    return () => { cancelled = true }
  }, [sig, showOverview])

  // ---------- ONE-click download (single file, or one ZIP) ----------
  const handleDownload = async () => {
    if (!actionItems.length || busy) return
    setBusy(true)
    setNotice('')
    try {
      const r = await downloadItems(actionItems, property.id, currentFolder?.title || '', setNotice, () => setPreparedTick(n => n + 1), isAndroidDevice() ? 'files' : 'zip')
      setNotice(!r.saved ? 'Could not load these files. Please try again.'
        : r.skipped ? `${r.saved} file(s) saved. ${r.skipped} could not be loaded.`
        : r.zipped ? `Done. ${r.saved} files saved as one ZIP (see Downloads / Files app).`
        : 'Downloaded. See Downloads / Files app.')
    } catch (error) {
      console.error('Download failed:', error)
      setNotice('Download failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const finishShare = (skippedCount) => {
    setBatchNo(0)
    if (!onIOSDevice) setTextPending(true)
    setNotice(skippedCount ? skippedCount + ' file(s) could not be shared. Please use Download for those.' : '')
  }

  const runShare = async (files, withText = false) => {
    if (!navigator.canShare({ files })) {
      setNotice('This browser cannot share these files directly. Please use Download.')
      return false
    }
    try {
      await navigator.share(onIOSDevice || withText ? { files, ...shareInfo(shareProp) } : { files })
      return true
    } catch (error) {
      if (error?.name === 'AbortError') return false
      setNotice(error?.name === 'NotAllowedError' ? 'Ready. Tap Share again.' : 'Could not open share. Please tap Share again, or use Download.')
      return false
    }
  }

  const handleShareText = async () => {
    try {
      await navigator.share(shareInfo(shareProp))
      setTextPending(false)
      setNotice('')
    } catch (error) {
      if (error?.name !== 'AbortError') setNotice('Could not open share. Please try again.')
    }
  }

  const handleShare = async (withText = false, together = false) => {
    if (!actionItems.length || busy || sharingRef.current) return
    sharingRef.current = true
    try {
      setNotice('')
      if (!allReady) await prepareShareItems(actionItems, () => setPreparedTick(n => n + 1))
      const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice, together)
      if (!batches.length) { setNotice('These files cannot be shared directly. Please use Download.'); return }
      const no = batchNo >= batches.length ? 0 : batchNo
      const files = batches[no].map(item => makeShareFile(item, property.id, actionItems.indexOf(item)))
      setShareDebug(files.map(f => (f.type.split('/')[1] || '?') + ' ' + (f.size / 1048576).toFixed(1) + 'MB').join(', '))
      const sent = await runShare(files, withText)
      if (!sent) return
      if (no + 1 < batches.length) setBatchNo(no + 1)
      else finishShare(skipped.length)
    } finally {
      sharingRef.current = false
    }
  }

  const shareLabel = busy ? 'Please wait…'
    : (!allReady && !showOverview) ? `Preparing ${settled}/${actionItems.length}…`
    : (allReady && plan.batches.length > 1) ? `↗ Share part ${Math.min(batchNo, plan.batches.length - 1) + 1} of ${plan.batches.length}`
    : `↗ Share ${countLabel}`

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="details-modal" onClick={e => e.stopPropagation()}>
        <div className="form-heading">
          <div>
            <p className="eyebrow">PROPERTY DETAILS</p>
            <h2>#{property.id}</h2>
            <p>{property.sector} · {typeLabel(property)}</p>
          </div>
          <button className="close-button" onClick={onClose}>×</button>
        </div>

        <div className="details-grid">
          <div><small>Monthly Rent</small><strong>{unitList.length > 1
            ? unitList.map((u, i) => <span key={i} style={{ display: 'block' }}>{u.type} · {formatRent(u.rent)}</span>)
            : formatRent(property.rent)}</strong></div>
          <div><small>Caretaker</small><strong>{property.caretaker || 'Not added'}</strong></div>
          <div><small>Phone</small><strong>{property.phone ? <a href={phoneHref(property.phone)}>{property.phone} · Call</a> : 'Not added'}</strong></div>
        </div>

        {property.location && <p className="detail-line"><strong>Address:</strong> {property.location}</p>}
        {property.details && <p className="detail-line"><strong>Details:</strong> {property.details}</p>}

        {unitList.length > 1 && <UnitChips units={unitList} value={unitSel} onChange={setUnitSel} />}

        <div className="gallery-heading">
          <div>
            <h3>{currentFolder && folders.length > 1 ? currentFolder.title : 'Photos & Videos'}</h3>
            <p>{currentFolder ? `${currentFolder.items.length} files` : `${totalFiles} files in ${folders.length} folders`}</p>
          </div>
          {currentFolder && folders.length > 1 && (
            <button className="cancel-button" onClick={() => openFolderById(null)}>← All folders</button>
          )}
        </div>

        {visibleItems.length > 0 && (
          <div className="gallery-actions">
            {!showOverview && (
              <button className="cancel-button" onClick={toggleSelectMode}>{selectMode ? 'Done' : 'Select'}</button>
            )}
            {selectMode && !showOverview && (
              <>
                <button className="cancel-button" onClick={() => setSelectedMedia(allSelected ? [] : visibleItems.map(i => i.url))}>
                  {allSelected ? 'Clear All' : 'Select All'}
                </button>
                <span>{selectedVisible.length} selected</span>
              </>
            )}
            {!onIOSDevice && <button className="add-button" onClick={handleDownload} disabled={busy}>⬇ {(!isAndroidDevice() && actionItems.length > 1) ? 'Download ZIP' : 'Download'} {countLabel}</button>}
            {canShare && isAndroidDevice() && allReady && plan.batches.length > 1 && (
              <button className="cancel-button" onClick={() => handleShare(false, true)} disabled={busy}>↗ Share all together</button>
            )}
            {canShare && (
              <button className="add-button" onClick={() => handleShare(false)} disabled={busy}>
                {shareLabel}
              </button>
            )}
            {isAdmin && selectMode && !showOverview && (
              <button className="cancel-button" onClick={onRemoveSelected} disabled={!selectedVisible.length}>Delete Selected</button>
            )}
          </div>
        )}
        {notice && <p className="detail-line" role="status">{notice}</p>}
        {shareDebug && <p className="detail-line" style={{ fontSize: 12, opacity: 0.7 }}>Last share: {shareDebug}</p>}
        {textPending && <div className="gallery-actions"><button className="add-button" onClick={handleShareText}>↗ Send Details Text</button></div>}

        {showOverview ? (
          <div className="folder-grid">
            {folders.map(folder => {
              const cover = folder.items.find(i => !isVideo(i.url))
              return (
                <button key={folder.id} className="folder-card" onClick={() => openFolderById(folder.id)}>
                  <span className="folder-cover">
                    {cover ? <img src={thumb(cover.url, 420)} alt={folder.title} loading="lazy" decoding="async" /> : <span className="folder-icon">🎬</span>}
                    <b>{folder.items.length}</b>
                  </span>
                  <span className="folder-name">{folder.title}</span>
                  <small>{folder.items.length} files</small>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="media-gallery">
            {visibleItems.map((item, idx) => {
              const checked = selectedMedia.includes(item.url)
              const vid = isVideo(item.url)
              const poster = vid ? videoPoster(item.url) : null
              const openViewer = () => onPreview(
                visibleItems.map(i => ({ url: i.url, propertyId: property.id, label: i.label, folder: i.folder })),
                idx
              )
              return (
                <div className={`gallery-item ${selectMode && checked ? 'is-selected' : ''}`} key={item.url}>
                  <button
                    type="button"
                    className="gallery-image-button"
                    onClick={selectMode ? () => toggleOne(item.url) : openViewer}
                    aria-pressed={selectMode ? checked : undefined}
                  >
                    {vid
                      ? (poster ? <img src={poster} alt={item.label || 'Property video'} loading="lazy" decoding="async" /> : <span className="gallery-video-fallback" />)
                      : <img src={thumb(item.url, 420)} alt={item.label || 'Property photo'} loading="lazy" decoding="async" />}
                    {vid && <i className="gallery-play">▶</i>}
                    {selectMode
                      ? <span className={`select-badge ${checked ? 'on' : ''}`}>{checked ? '✓' : ''}</span>
                      : <span>{vid ? 'Play video' : 'View photo'}</span>}
                  </button>

                  {item.label && <p className="media-caption">{item.label}</p>}

                  {isAdmin && (
                    <div className="media-management-actions">
                      <label className="replace-media-button">
                        Replace
                        <input
                          type="file"
                          accept="image/*,video/*"
                          hidden
                          onChange={e => {
                            onReplace(item.url, e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </label>
                      <button className="media-delete-button" onClick={() => onRemoveOne(item.url)}>Delete</button>
                    </div>
                  )}

                  <a className="media-download" href={item.url} target="_blank" rel="noreferrer">Open</a>
                </div>
              )
            })}
          </div>
        )}

        <div className="details-actions">
          <button className="add-button" onClick={copyPropertyDetails}>Copy Details{unitList.length > 1 && unitSel !== 'All' ? ` (${unitSel})` : ''}</button>

          {isAdmin && (
            <>
              <button className="add-button" onClick={() => onEdit(property)}>Edit Property</button>
              <button className="cancel-button" onClick={() => onDuplicate(property)}>Duplicate</button>
              <button className="cancel-button" onClick={() => onDelete(property)}>Delete Property</button>
            </>
          )}

          {property.phone && <a className="add-button" href={phoneHref(property.phone)}>Call Caretaker</a>}

          {property.map && <button className="cancel-button" onClick={() => copyMapLink(property)}>Copy Map Link</button>}

          {property.map && <a className="action-link" href={property.map} target="_blank" rel="noreferrer">Open Map ↗</a>}

          <button className="cancel-button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, onEditVideos, uploading }) {
  const [propertyNumber, setPropertyNumber] = useState('')
  const [sector, setSector] = useState('')
  const [files, setFiles] = useState([])
  const [busyShare, setBusyShare] = useState('')
  const [readyShare, setReadyShare] = useState(null)
  const [tourSearch, setTourSearch] = useState('')
  const [renameId, setRenameId] = useState(null)
  const [renameForm, setRenameForm] = useState({ number: '', sector: '' })
  const [renaming, setRenaming] = useState(false)
  const startRename = tour => { setRenameId(tour.id); setRenameForm({ number: tour.property_number || '', sector: tour.sector || '' }) }
  const saveRename = async tour => {
    const number = renameForm.number.trim()
    const sectorName = renameForm.sector.trim()
    if (!number || !sectorName) return alert('Property number and sector cannot be empty.')
    setRenaming(true)
    const ok = await onRename(tour, { propertyNumber: number, sector: sectorName })
    setRenaming(false)
    if (ok) setRenameId(null)
  }
  const [tourSort, setTourSort] = useState('newest')
  // ----- mute one video (button under each video) -----
  const [editBusy, setEditBusy] = useState(false)
  const muteVideo = async (tour, index) => {
    const urls = (tour.media_urls || []).map((u, i) => i === index ? buildEditedUrl(u, { mute: true }) : u)
    if (urls[index] === tour.media_urls[index]) return alert('This video cannot be muted here.')
    if (!window.confirm('Mute the sound of this video? Continue?')) return
    setEditBusy(true)
    const ok = await onEditVideos(tour, urls)
    setEditBusy(false)
    if (ok) { tourFilesRef.current = {}; alert('Video muted and saved.') }
  }
  const filteredTours = useMemo(() => {
    const q = tourSearch.trim().toLowerCase()
    const list = tours.filter(tour => `${tour.property_number || ''} ${tour.sector || ''}`.toLowerCase().includes(q))
    const num = { numeric: true, sensitivity: 'base' }
    if (tourSort === 'sector') {
      return [...list].sort((a, b) => String(a.sector || '').localeCompare(String(b.sector || ''), undefined, num) || String(a.property_number || '').localeCompare(String(b.property_number || ''), undefined, num))
    }
    // newest first (if the list has no dates it keeps its saved order, which is already newest first)
    return [...list].sort((a, b) => (a.created_at && b.created_at) ? String(b.created_at).localeCompare(String(a.created_at)) : 0)
  }, [tours, tourSearch, tourSort])

  const downloadOne = async (url, propertyNumber, index) => {
    try {
      const response = await fetch(url, { mode: 'cors' })
      if (!response.ok) throw new Error('Download unavailable')
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = `Property-${safeName(propertyNumber)}-Tour-${index + 1}.mp4`
      document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000)
    } catch (error) {
      alert('Could not download this video directly. Opening it so you can save it from the video menu.')
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  }

  const tourFilesRef = useRef({})
  const shareOne = async (url, title, propertyNumber, index) => {
    const shareKey = `${propertyNumber}-${index}`
    if (!navigator.share || !navigator.canShare) { downloadOne(url, propertyNumber, index); return }

    const trySend = async (file) => {
      try {
        if (!navigator.canShare({ files: [file] })) { downloadOne(url, propertyNumber, index); return true }
        await navigator.share({ files: [file], title })
        return true
      } catch (error) {
        return error?.name === 'AbortError' // cancelled by the user = done; anything else = ask for one more tap
      }
    }

    // File already downloaded (earlier tap): share instantly, no waiting, no popup.
    const cached = tourFilesRef.current[shareKey]
    if (cached) {
      if (await trySend(cached)) setReadyShare(null)
      return
    }

    try {
      setBusyShare(shareKey)
      setReadyShare(null)
      const response = await fetch(url, { mode: 'cors' })
      if (!response.ok) throw new Error('Video could not be fetched')
      const blob = await response.blob()
      const mimeType = blob.type && blob.type.startsWith('video/') ? blob.type : 'video/mp4'
      const file = new File([blob], `Property-${safeName(propertyNumber)}-Tour-${index + 1}.mp4`, { type: mimeType })
      tourFilesRef.current[shareKey] = file
      // try straight away; if the phone wants a fresh tap, the button turns into "Tap again to Share"
      if (!(await trySend(file))) setReadyShare({ key: shareKey })
    } catch (error) {
      console.error('Video preparation failed:', error)
      downloadOne(url, propertyNumber, index)
    } finally {
      setBusyShare('')
    }
  }

  return (
    <div className="property-section property-tours-section">
      <div className="section-heading">
        <div><h2>Property Tours</h2><p>Watch, download or share property tour videos.</p></div>
        <span className="count">{tours.length} property tours</span>
      </div>

      <div className="tour-search-wrap tour-filter-row">
        <input className="tour-search-input" type="search" value={tourSearch} onChange={e => setTourSearch(e.target.value)} placeholder="Search by sector or property number..." aria-label="Search tours by sector or property number" />
        <select value={tourSort} onChange={e => setTourSort(e.target.value)} aria-label="Sort tours">
          <option value="newest">Newly uploaded first</option>
          <option value="sector">Sector (A-Z)</option>
        </select>
        <button type="button" className="cancel-button" onClick={() => { setTourSearch(''); setTourSort('newest') }}>Reset</button>
      </div>

      {isAdmin && (
        <form className="tour-upload-form" onSubmit={async e => {
          e.preventDefault()
          if (!propertyNumber.trim() || !sector.trim() || !files.length) return alert('Enter property number, sector and select at least one video.')
          await onUpload({ propertyNumber: propertyNumber.trim(), sector: sector.trim(), files })
          setPropertyNumber(''); setSector(''); setFiles([])
          e.target.reset()
        }}>
          <div className="tour-upload-heading"><strong>Upload New Tour</strong><small>Only property number, sector and video files are required.</small></div>
          <div className="tour-upload-fields">
            <label>Property Number<input value={propertyNumber} onChange={e => setPropertyNumber(e.target.value)} placeholder="e.g. 204" required /></label>
            <label>Sector<input value={sector} onChange={e => setSector(e.target.value)} placeholder="e.g. Sector 39" required /></label>
            <label className="tour-file-field">Tour Videos<input type="file" accept="video/*" multiple onChange={e => setFiles(Array.from(e.target.files || []))} required /><small>{files.length} video(s) selected</small></label>
          </div>
          <button className="add-button" type="submit" disabled={uploading}>{uploading ? 'Uploading…' : 'Upload Property Tour'}</button>
        </form>
      )}

      {filteredTours.length ? <div className="property-tour-grid">
        {filteredTours.map(tour => <article className="property-tour-card" key={tour.id}>
          {renameId === tour.id ? (
            <div className="tour-upload-fields" style={{ marginBottom: 13 }}>
              <label>Property Number<input value={renameForm.number} onChange={e => setRenameForm(p => ({ ...p, number: e.target.value }))} /></label>
              <label>Sector<input value={renameForm.sector} onChange={e => setRenameForm(p => ({ ...p, sector: e.target.value }))} /></label>
              <div className="property-tour-actions" style={{ gridColumn: '1 / -1' }}>
                <button className="add-button" type="button" disabled={renaming} onClick={() => saveRename(tour)}>{renaming ? 'Saving…' : 'Save'}</button>
                <button className="cancel-button" type="button" disabled={renaming} onClick={() => setRenameId(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="property-tour-title"><span>{tour.sector || 'Sector'}</span><h3>Property #{tour.property_number}</h3></div>
          )}
          <div className="property-tour-videos">
            {(tour.media_urls || []).map((url, index) => <div className="property-tour-video" key={`${url}-${index}`}>
              <video src={url} controls playsInline preload="metadata" />
              {isAdmin && onEditVideos && (
                <div className="video-edit-row">
                  {getEditState(url).mute
                    ? <span className="video-edit-badge">🔇 Muted</span>
                    : <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteVideo(tour, index)}>🔇 Mute this video</button>}
                </div>
              )}
              <div className="property-tour-actions">
                <button className="cancel-button" type="button" onClick={() => downloadOne(url, tour.property_number, index)}>Download</button>
                <button className="cancel-button" type="button" disabled={busyShare === `${tour.property_number}-${index}`} onClick={() => shareOne(url, `Property ${tour.property_number} - ${tour.sector}`, tour.property_number, index)}>{busyShare === `${tour.property_number}-${index}` ? 'Preparing…' : readyShare?.key === `${tour.property_number}-${index}` ? 'Tap again to Share' : 'Share Video'}</button>
              </div>
            </div>)}
          </div>
          {isAdmin && onRename && renameId !== tour.id && <button className="tour-delete-button" style={{ color: 'var(--acc-deep)', marginRight: 18 }} type="button" onClick={() => startRename(tour)}>Rename</button>}
          {isAdmin && <button className="tour-delete-button" type="button" onClick={() => onDelete(tour)}>Delete Tour</button>}
        </article>)}
      </div> : <div className="tour-empty-state">{tours.length ? 'No tours match your search.' : 'No property tours uploaded yet.'}</div>}
      <p className="tour-download-note">Videos can be downloaded or shared one at a time. Bulk download is not available.</p>
    </div>
  )
}

/* ---------------------------------------------------------------
   Main App
---------------------------------------------------------------- */
/* ---------- Activity history (owner / super admin) ---------- */
const FIELD_LABELS = {
  property_number: 'Property number', sector: 'Sector', location: 'Location', property_type: 'Type',
  rent: 'Rent', caretaker_name: 'Caretaker name', caretaker_phone: 'Caretaker phone', map_link: 'Map link', details: 'Details'
}
function describeActivity(entry) {
  const c = entry.changes || {}
  const lines = []
  if (c.summary) lines.push(c.summary)
  for (const [key, label] of Object.entries(FIELD_LABELS)) {
    const item = c[key]
    if (item && typeof item === 'object' && 'to' in item) {
      const fmt = v => key === 'rent' ? formatRent(v) : (v === null || v === '' || v === undefined ? 'empty' : String(v))
      lines.push(`${label}: ${fmt(item.from)} → ${fmt(item.to)}`)
    }
  }
  if (c.rent_types) {
    const f = list => (list || []).map(u => `${u.type} ${formatRent(u.rent)}`).join(' + ') || 'single type'
    lines.push(`Types & rent: ${f(c.rent_types.from)} → ${f(c.rent_types.to)}`)
  }
  if (c.photos_added) lines.push(`🖼️ ${c.photos_added} photo/video file(s) added`)
  if (c.photos_removed) lines.push(`🗑️ ${c.photos_removed} photo/video file(s) removed`)
  if (c.folders_changed) lines.push('📁 Photo folders changed')
  return lines
}

function App() {
  // Auth
  const [session, setSession] = useState(null)
  const [role, setRole] = useState(null)
  const [companyId, setCompanyId] = useState(null)
  const [companyInfo, setCompanyInfo] = useState(null)
  const [companies, setCompanies] = useState([])
  const [selectedCompanyId, setSelectedCompanyId] = useState('')
  const [newCompany, setNewCompany] = useState({ name: '', slug: '' })
  const [companySettings, setCompanySettings] = useState({ name: '', logo_url: '', theme_color: '#b08d57', text_color: '#ffffff' })
  const [companySearch, setCompanySearch] = useState('')
  const [adminSearch, setAdminSearch] = useState('')
  const [roleChecked, setRoleChecked] = useState(false)
  const [loading, setLoading] = useState(!isPublic || isClientShare)
  const [listLoading, setListLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [brokerDisplayName, setBrokerDisplayName] = useState(() => {
    try { return window.localStorage.getItem('propertyhub_broker_display_name') || '' } catch { return '' }
  })

  // Data
  const [properties, setProperties] = useState([])
  const [propertyTours, setPropertyTours] = useState([])
  const [clientShareProperties, setClientShareProperties] = useState([])
  const [clientShareError, setClientShareError] = useState('')
  const [tourUploading, setTourUploading] = useState(false)
  const [admins, setAdmins] = useState([])
  const [adminEmail, setAdminEmail] = useState('')
  const [isOwnerRole, setIsOwnerRole] = useState(false)
  const [activityLog, setActivityLog] = useState([])
  const [activityLoading, setActivityLoading] = useState(false)

  // List controls
  const [filters, setFilters] = useState(emptyFilters)
  const [itemsPerPage, setItemsPerPage] = useState(PAGE_SIZES[0])
  const [currentPage, setCurrentPage] = useState(1)
  const [activeTab, setActiveTab] = useState('All Properties')

  // Form & modals
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [media, setMedia] = useState([])
  const [uploadGroups, setUploadGroups] = useState([])
  const [copyQuery, setCopyQuery] = useState('')
  const [units, setUnits] = useState([{ type: '1RK', rent: '' }])
  const [editingExistingMedia, setEditingExistingMedia] = useState([])
  const [saving, setSaving] = useState(false)
  const [selectedProperty, setSelectedProperty] = useState(null)
  const [previewMedia, setPreviewMedia] = useState(null)
  const [editingProperty, setEditingProperty] = useState(false)
  const [editingOriginalId, setEditingOriginalId] = useState(null)
  const [selectedMedia, setSelectedMedia] = useState([])
  const [statuses, setStatuses] = useState([])
  const [statusPosting, setStatusPosting] = useState(false)
  const [statusView, setStatusView] = useState(null)
  const [statusViews, setStatusViews] = useState({})
  const [adminReplies, setAdminReplies] = useState([])
  const [notices, setNotices] = useState([])
  const [myMessages, setMyMessages] = useState([])
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inboxSeen, setInboxSeen] = useState(() => {
    try { return JSON.parse(window.localStorage.getItem('ph_inbox_seen') || '{}') } catch { return {} }
  })
  const [seenIds, setSeenIds] = useState(() => {
    try { return new Set(JSON.parse(window.localStorage.getItem('ph_seen_status') || '[]')) } catch { return new Set() }
  })

  const isAdmin = role === 'admin' || role === 'super_admin'
  const isSuperAdmin = role === 'super_admin'
  // Only super admin and the company owner can add / hold / remove admins
  const canManageAdmins = isSuperAdmin || isOwnerRole
  const activeCompanyId = isSuperAdmin ? selectedCompanyId : companyId
  const userId = session?.user?.id

  const setFilter = (key, value) => setFilters(prev => ({ ...prev, [key]: value }))
  const resetFilters = () => setFilters(emptyFilters)

  /* ---------- App mode: live updates + instant open ---------- */
  const [refreshTick, setRefreshTick] = useState(0)
  const freshRef = useRef(false)      // true once real data arrived from the server
  const cachedRef = useRef(false)     // true when the screen was filled from the saved copy
  const loadedForRef = useRef(null)
  const liveSlug = isPublic
    ? (isClientShare ? null : companySlug)
    : (isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.slug : companyInfo?.slug)
  useLiveRefresh({
    key: liveSlug,
    onChange: () => setRefreshTick(t => t + 1),
    dbEvents: isAdmin && !isPublic,
    enabled: isPublic || Boolean(role),
    pollMs: isPublic ? 60000 : 120000
  })
  // Installed app name + logo = this company's name + logo
  useBrand(isPublic ? { ...(companyInfo || {}), slug: companyInfo?.slug || companySlug } : (isSuperAdmin ? null : companyInfo), isPublic ? 'viewer' : 'admin')
  useTabBrand(isPublic ? companyInfo : (isSuperAdmin ? companies.find(c => c.id === activeCompanyId) : companyInfo), isPublic ? '' : ' Admin')

  /* ---------- Auth session ---------- */
  useEffect(() => {
    if (isPublic) {
      setLoading(false)
      return
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, newSession) => setSession(newSession)
    )

    return () => listener.subscription.unsubscribe()
  }, [])

  /* ---------- Load role ---------- */
  useEffect(() => {
    if (!userId) {
      setRole(null)
      setCompanyId(null)
      setIsOwnerRole(false)
      setRoleChecked(false)
      return
    }

    let active = true
    const cachedRole = lsGet('ph_role_' + userId)
    if (cachedRole?.role) {
      setRole(cachedRole.role)
      setCompanyId(cachedRole.companyId || null)
      setIsOwnerRole(Boolean(cachedRole.isOwner))
      setRoleChecked(true)
    }

    async function loadRole() {
      const { data, error } = await supabase
        .from('propertyhub_admins')
        .select('role,company_id,is_active,is_owner')
        .eq('user_id', userId)
        .maybeSingle()

      if (!active) return
      if (error && cachedRole?.role) return // no internet: keep the saved role

      const nextRole = error || !data || data.is_active === false ? null : data.role
      setRole(nextRole)
      setCompanyId(data?.company_id || null)
      setIsOwnerRole(Boolean(nextRole && data?.is_owner))
      setRoleChecked(true)
      lsSet('ph_role_' + userId, nextRole ? { role: nextRole, companyId: data?.company_id || null, isOwner: Boolean(data?.is_owner) } : null)
    }

    loadRole()
    return () => { active = false }
  }, [userId])

  /* ---------- Load company workspace ---------- */
  useEffect(() => {
    let active = true
    async function loadCompanies() {
      if (isPublic) {
        if (isClientShare) {
          const { data, error } = await supabase.rpc('get_client_shared_properties', { p_token: clientShareToken })
          if (!active) return
          if (error) {
            console.error('Client share could not be loaded:', error)
            if (!cachedRef.current) {
              setClientShareError('This property link is invalid or unavailable.')
              setClientShareProperties([])
            }
          } else {
            freshRef.current = true
            setClientShareError((data || []).length ? '' : 'No properties are available on this link.')
            setClientShareProperties((data || []).map(normalizeShared))
            cacheSet('client:' + clientShareToken, data || [])
          }
          setLoading(false)
          setListLoading(false)
          return
        }
        if (!companySlug) { setLoading(false); setListLoading(false); return }
        // Company info and property list load at the same time (faster first paint)
        const [companyRes, propertiesRes, toursRes] = await Promise.all([
          supabase.rpc('get_public_company_by_slug', { company_slug: companySlug }),
          supabase.rpc('get_public_company_properties', { company_slug: companySlug }),
          supabase.rpc('get_public_company_tours', { p_company_slug: companySlug })
        ])
        if (!active) return
        if (companyRes.error) {
          console.error(companyRes.error)
          if (!cachedRef.current) setProperties([])
          setLoading(false); setListLoading(false); return
        }
        if (!companyRes.data) {
          // company missing or on hold: show nothing and forget the saved copy
          setCompanyInfo(null); setProperties([]); setPropertyTours([])
          cacheSet('pub:' + companySlug, null)
          setLoading(false); setListLoading(false); return
        }
        freshRef.current = true
        setCompanyInfo(companyRes.data)
        if (propertiesRes.error) console.error(propertiesRes.error)
        if (toursRes.error) console.error(toursRes.error)
        if (!propertiesRes.error) setProperties((propertiesRes.data || []).map(mapRow))
        if (!toursRes.error) setPropertyTours(toursRes.data || [])
        if (!propertiesRes.error && !toursRes.error) {
          cacheSet('pub:' + companySlug, { companyInfo: companyRes.data, properties: propertiesRes.data || [], tours: toursRes.data || [] })
        }
        setLoading(false)
        setListLoading(false)
        return
      }
      if (!role) return
      if (isSuperAdmin) {
        const savedList = lsGet('ph_companies')
        if (savedList?.length) {
          setCompanies(savedList)
          setSelectedCompanyId(prev => prev || savedList[0].id)
        }
        const { data, error } = await supabase.from('companies').select('*').order('created_at', { ascending: true })
        if (!active) return
        if (error) { console.error(error); return }
        setCompanies(data || [])
        lsSet('ph_companies', data || [])
        setSelectedCompanyId(prev => prev || data?.[0]?.id || '')
        if (!data?.length) setListLoading(false)
      } else if (companyId) {
        const savedCompany = lsGet('ph_company_' + companyId)
        if (savedCompany) {
          setCompanyInfo(savedCompany)
          setCompanySettings({ name: savedCompany.name || '', logo_url: savedCompany.logo_url || '', theme_color: savedCompany.theme_color || '#b08d57', text_color: savedCompany.text_color || '#ffffff' })
        }
        const { data, error } = await supabase.from('companies').select('*').eq('id', companyId).single()
        if (!active) return
        if (error) console.error(error)
        setCompanyInfo(data || null)
        if (data) {
          lsSet('ph_company_' + companyId, data)
          setCompanySettings({ name: data.name || '', logo_url: data.logo_url || '', theme_color: data.theme_color || '#b08d57', text_color: data.text_color || '#ffffff' })
        }
      }
    }
    loadCompanies()
    return () => { active = false }
  }, [role, companyId, isSuperAdmin, isPublic, companySlug, isPublic ? refreshTick : 0])

  /* ---------- Show the last saved data instantly (viewer + client pages) ---------- */
  useEffect(() => {
    if (!isPublic) return
    let active = true
    cacheGet(isClientShare ? 'client:' + clientShareToken : 'pub:' + companySlug).then(saved => {
      if (!active || !saved || freshRef.current) return
      cachedRef.current = true
      if (isClientShare) {
        setClientShareProperties(saved.map(normalizeShared))
      } else {
        setCompanyInfo(saved.companyInfo || null)
        setProperties((saved.properties || []).map(mapRow))
        setPropertyTours(saved.tours || [])
      }
      setLoading(false)
      setListLoading(false)
    })
    return () => { active = false }
  }, [])

  /* ---------- Status, notices and messages ---------- */
  const recordedRef = useRef(new Set())
  useEffect(() => {
    if (isClientShare) return undefined
    let active = true
    if (isPublic) {
      supabase.rpc('get_public_company_statuses', { p_company_slug: companySlug }).then(({ data, error }) => { if (active && !error) setStatuses(data || []) })
      supabase.rpc('get_public_company_notices', { p_company_slug: companySlug }).then(({ data, error }) => { if (active && !error) setNotices(data || []) })
      supabase.rpc('get_my_status_messages', { p_company_slug: companySlug, p_viewer_key: getViewerKey() }).then(({ data, error }) => { if (active && !error) setMyMessages(data || []) })
    } else if (role && activeCompanyId) {
      const nowIso = new Date().toISOString()
      supabase.from('company_statuses').delete().eq('company_id', activeCompanyId).lt('expires_at', nowIso).then(() => {})
      supabase.from('company_statuses').select('*').eq('company_id', activeCompanyId).gt('expires_at', nowIso).order('created_at', { ascending: true })
        .then(async ({ data, error }) => {
          if (!active || error) return
          setStatuses(data || [])
          const ids = (data || []).map(s => s.id)
          if (!ids.length) { setStatusViews({}); return }
          const res = await supabase.from('company_status_views').select('status_id,viewer_name,viewed_at').in('status_id', ids).order('viewed_at', { ascending: false })
          if (!active || res.error) return
          const map = {}
          ;(res.data || []).forEach(v => { (map[v.status_id] = map[v.status_id] || []).push(v) })
          setStatusViews(map)
        })
      supabase.from('company_notices').select('*').eq('company_id', activeCompanyId).order('created_at', { ascending: false }).limit(30)
        .then(({ data, error }) => { if (active && !error) setNotices(data || []) })
      supabase.from('company_status_replies').select('*').eq('company_id', activeCompanyId).order('created_at', { ascending: true }).limit(500)
        .then(({ data, error }) => { if (active && !error) setAdminReplies(data || []) })
    }
    return () => { active = false }
  }, [role, activeCompanyId, refreshTick])

  const liveStatuses = useMemo(() => statuses.filter(s => new Date(s.expires_at).getTime() > Date.now()), [statuses, refreshTick])
  const markSeen = (id) => {
    setSeenIds(prev => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      try { window.localStorage.setItem('ph_seen_status', JSON.stringify([...next].slice(-300))) } catch {}
      return next
    })
    if (isPublic && !recordedRef.current.has(id)) {
      recordedRef.current.add(id)
      supabase.rpc('record_status_view', { p_status_id: id, p_viewer_key: getViewerKey(), p_viewer_name: brokerDisplayName.trim() }).then(() => {})
    }
  }
  const openStatus = () => {
    if (!liveStatuses.length) return
    const first = liveStatuses.findIndex(s => !seenIds.has(s.id))
    setStatusView({ start: first === -1 ? 0 : first })
  }
  const unreadNotices = notices.filter(n => new Date(n.created_at).getTime() > (inboxSeen.notice || 0)).length
  const unreadMessages = myMessages.filter(m => m.from_admin && !m.read_at).length
  const inboxCount = unreadNotices + unreadMessages
  const openInbox = () => {
    const t = Date.now()
    const nextSeen = { notice: t, msg: t }
    setInboxSeen(nextSeen)
    try { window.localStorage.setItem('ph_inbox_seen', JSON.stringify(nextSeen)) } catch {}
    setInboxOpen(true)
  }

  
/* ---------- Load properties for the active company ---------- */
  useEffect(() => {
    if (isPublic) return
    if (!role || !activeCompanyId) { setProperties([]); return }
    let active = true
    let fresh = false
    if (loadedForRef.current !== activeCompanyId) {
      loadedForRef.current = activeCompanyId
      setProperties([])
      setListLoading(true)
    }
    cacheGet('adm:' + activeCompanyId).then(saved => {
      if (!active || fresh || !saved) return
      setProperties(saved.map(mapRow))
      setListLoading(false)
    })
    async function loadProperties() {
      const { data, error } = await supabase.from('properties').select('*').eq('company_id', activeCompanyId).order('created_at', { ascending: false })
      if (!active) return
      setListLoading(false)
      if (error) { console.error(error); return }
      fresh = true
      setProperties((data || []).map(mapRow))
      cacheSet('adm:' + activeCompanyId, data || [])
    }
    loadProperties()
    return () => { active = false }
  }, [role, activeCompanyId, isPublic, refreshTick])

  /* ---------- Load property tours for the active company ---------- */
  useEffect(() => {
    if (isPublic || !role || !activeCompanyId) return
    let active = true
    let fresh = false
    cacheGet('tours:' + activeCompanyId).then(saved => { if (active && saved && !fresh) setPropertyTours(saved) })
    supabase.from('property_tours').select('*').eq('company_id', activeCompanyId).order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (!active) return
        if (error) { console.error('Could not load property tours:', error); return }
        fresh = true
        setPropertyTours(data || [])
        cacheSet('tours:' + activeCompanyId, data || [])
      })
    return () => { active = false }
  }, [role, activeCompanyId, isPublic, refreshTick])

  /* ---------- Load admins for the active company ---------- */
  useEffect(() => {
    if (!isAdmin || !activeCompanyId) { setAdmins([]); return }
    let active = true
    async function loadAdmins() {
      const { data, error } = await supabase
        .from('propertyhub_admins')
        .select('user_id,email,role,company_id,created_at,is_active,is_owner')
        .eq('company_id', activeCompanyId)
        .order('created_at', { ascending: true })
      if (!active) return
      if (error) console.error(error)
      else setAdmins(data || [])
    }
    loadAdmins()
    return () => { active = false }
  }, [isAdmin, activeCompanyId])

  /* ---------- Load activity history (owner / super admin only) ---------- */
  useEffect(() => {
    if (activeTab !== 'Activity' || !canManageAdmins || !activeCompanyId) return undefined
    let active = true
    setActivityLoading(true)
    supabase.from('activity_log').select('*').eq('company_id', activeCompanyId).order('created_at', { ascending: false }).limit(200)
      .then(({ data, error }) => {
        if (!active) return
        setActivityLoading(false)
        if (error) { console.error('Could not load activity:', error); return }
        setActivityLog(data || [])
      })
    return () => { active = false }
  }, [activeTab, activeCompanyId, canManageAdmins, refreshTick])

  useEffect(() => {
    if (!isSuperAdmin || !selectedCompanyId) return
    const selected = companies.find(c => c.id === selectedCompanyId)
    if (selected) setCompanySettings({ name: selected.name || '', logo_url: selected.logo_url || '', theme_color: selected.theme_color || '#b08d57', text_color: selected.text_color || '#ffffff' })
  }, [selectedCompanyId, companies, isSuperAdmin])

  /* ---------- Go back to page 1 when filters change ---------- */
  useEffect(() => {
    setCurrentPage(1)
  }, [filters, itemsPerPage])

  /* ---------- Filtering, sorting, pagination ---------- */
  const sectors = useMemo(
    () => [...new Set(properties.map(p => p.sector).filter(Boolean))].sort(),
    [properties]
  )

  const sorted = useMemo(() => {
    const q = filters.search.trim().toLowerCase()

    const filtered = properties.filter(p => {
      const matchesSearch = !q || [p.id, p.caretaker].some(value => String(value || '').toLowerCase().includes(q))

      return matchesSearch &&
        (filters.type === 'All' || getUnits(p).some(u => u.type === filters.type)) &&
        (filters.sector === 'All' || p.sector === filters.sector)
    })

    return [...filtered].sort((a, b) => {
      // "Newest First" really is newest first now; Sector (A-Z) is its own option.
      if (filters.sort === 'default') return String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      if (filters.sort === 'sector') return String(a.sector || '').localeCompare(String(b.sector || ''), undefined, { numeric: true, sensitivity: 'base' })
      if (filters.sort === 'rent-low') return a.rent - b.rent
      if (filters.sort === 'rent-high') return b.rent - a.rent
      if (filters.sort === 'type') {
        const ai = PROPERTY_TYPES.indexOf(getUnits(a)[0].type)
        const bi = PROPERTY_TYPES.indexOf(getUnits(b)[0].type)
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
      }
      return 0
    })
  }, [properties, filters])

  const totalPages = Math.max(1, Math.ceil(sorted.length / itemsPerPage))
  const safePage = Math.min(currentPage, totalPages)

  const paginatedProperties = sorted.slice(
    (safePage - 1) * itemsPerPage,
    safePage * itemsPerPage
  )

  const recentProperties = properties.slice(0, 5)

  /* ---------- Auth actions ---------- */
  const login = async (e) => {
    e.preventDefault()

    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin }
    })

    if (error) return alert('Could not send login link: ' + error.message)

    setOtpSent(true)
    alert('Login link sent! Check your email. You can click the link, or type the 6-digit code below.')
  }

  const verifyCode = async () => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: otpCode.trim(), type: 'email' })
    if (error) alert('That code did not work: ' + error.message)
  }

  const logout = async () => {
    await supabase.auth.signOut()
    cacheClear()
    setSession(null)
    setRole(null)
    setIsOwnerRole(false)
    setRoleChecked(false)
    setProperties([])
    setActiveTab('All Properties')
  }

  /* ---------- Admin management ---------- */
  const refreshAdmins = async () => {
    if (!isAdmin || !activeCompanyId) return
    const { data, error } = await supabase
      .from('propertyhub_admins')
      .select('user_id,email,role,company_id,created_at,is_active,is_owner')
      .eq('company_id', activeCompanyId)
      .order('created_at', { ascending: true })

    if (error) return console.error(error)
    setAdmins(data || [])
  }

  const addAdmin = async (e) => {
    e.preventDefault()

    if (!canManageAdmins) return alert('Only the owner can add admins.')
    const inviteEmail = adminEmail.trim()
    if (!inviteEmail) return
    const selectedCompany = isSuperAdmin
      ? companies.find(c => c.id === activeCompanyId)
      : companyInfo
    if (!activeCompanyId || selectedCompany?.is_active === false) return alert('Select an active company before adding an admin.')

    const { data: { session: currentSession } } = await supabase.auth.getSession()

    if (!currentSession) return alert('Please login again.')

    const { data, error } = await supabase.functions.invoke('smooth-function', {
      body: { email: inviteEmail, company_id: activeCompanyId }
    })

    if (error || data?.error) {
      return alert('Could not send invitation: ' + (data?.error || error.message))
    }

    alert('Invitation sent successfully to ' + inviteEmail)
    setAdminEmail('')
    refreshAdmins()
  }

  const toggleCompanyAccess = async (company) => {
    if (!isSuperAdmin) return
    const nextActive = company.is_active === false
    const verb = nextActive ? 'restore' : 'put on hold'
    if (!window.confirm(`Are you sure you want to ${verb} ${company.name}? ${nextActive ? '' : 'Neither company admins nor public viewers will be able to access this company while it is on hold.'}`)) return
    const { data, error } = await supabase.from('companies').update({ is_active: nextActive }).eq('id', company.id).select('*').single()
    if (error) return alert('Could not update company status: ' + error.message)
    setCompanies(prev => prev.map(item => item.id === company.id ? data : item))
    if (company.id === selectedCompanyId && !nextActive) setProperties([])
    alert(nextActive ? 'Company access restored.' : 'Company put on hold. Admins and public viewers are blocked.')
  }

  // Permanently delete a company with its properties and admins (super admin only).
  const deleteCompany = async (company) => {
    if (!isSuperAdmin) return
    const typed = window.prompt(
      `This will PERMANENTLY delete "${company.name}" together with ALL its properties and admins. This cannot be undone.\n\nType the company name to confirm:`
    )
    if (typed === null) return
    if (typed.trim().toLowerCase() !== String(company.name || '').trim().toLowerCase()) {
      return alert('Name did not match. Company was not deleted.')
    }

    const { error: propertiesError } = await supabase.from('properties').delete().eq('company_id', company.id)
    if (propertiesError) return alert('Could not delete properties: ' + propertiesError.message)

    const { error: adminsError } = await supabase
      .from('propertyhub_admins')
      .delete()
      .eq('company_id', company.id)
      .neq('role', 'super_admin')
    if (adminsError) return alert('Could not delete company admins: ' + adminsError.message)

    const { data: removed, error: companyError } = await supabase
      .from('companies')
      .delete()
      .eq('id', company.id)
      .select('id')
    if (companyError) return alert('Could not delete company: ' + companyError.message)
    if (!removed?.length) return alert('Company was not deleted. The database blocked it (check the delete permission for super admin).')

    const remaining = companies.filter(c => c.id !== company.id)
    setCompanies(remaining)
    if (selectedCompanyId === company.id) {
      setSelectedCompanyId(remaining[0]?.id || '')
      setProperties([])
    }
    alert('Company deleted.')
  }

  const toggleAdminAccess = async (admin) => {
    if (!canManageAdmins || admin.role === 'super_admin' || admin.user_id === userId || (admin.is_owner && !isSuperAdmin)) return
    const nextActive = admin.is_active === false
    const action = nextActive ? 'restore access for' : 'put on hold'
    if (!window.confirm(`Are you sure you want to ${action} ${admin.email}?`)) return
    const { error } = await supabase.from('propertyhub_admins')
      .update({ is_active: nextActive })
      .eq('user_id', admin.user_id)
      .eq('company_id', activeCompanyId)
    if (error) return alert('Could not update admin access: ' + error.message)
    setAdmins(prev => prev.map(item => item.user_id === admin.user_id ? { ...item, is_active: nextActive } : item))
    alert(nextActive ? 'Admin access restored.' : 'Admin access put on hold.')
  }

  const removeAdmin = async (admin) => {
    if (!canManageAdmins || admin.role === 'super_admin' || admin.user_id === userId || (admin.is_owner && !isSuperAdmin)) return
    if (!window.confirm(`Are you sure you want to remove ${admin.email}?`)) return

    const { error } = await supabase
      .from('propertyhub_admins')
      .delete()
      .eq('user_id', admin.user_id)
      .eq('company_id', activeCompanyId)

    if (error) return alert('Could not remove admin: ' + error.message)

    setAdmins(prev => prev.filter(item => item.user_id !== admin.user_id))
    alert('Admin removed successfully.')
  }

  // Super admin only: make one admin the company owner (owner cannot be held/removed by other admins).
  const makeOwner = async (admin) => {
    if (!isSuperAdmin || admin.is_owner) return
    if (!window.confirm(`Make ${admin.email} the owner of this company? The current owner (if any) becomes a normal admin.`)) return
    const { error: clearError } = await supabase.from('propertyhub_admins')
      .update({ is_owner: false })
      .eq('company_id', activeCompanyId)
      .eq('is_owner', true)
    if (clearError) return alert('Could not update owner: ' + clearError.message)
    const { error } = await supabase.from('propertyhub_admins')
      .update({ is_owner: true })
      .eq('user_id', admin.user_id)
      .eq('company_id', activeCompanyId)
    if (error) return alert('Could not set owner: ' + error.message)
    setAdmins(prev => prev.map(item => ({ ...item, is_owner: item.user_id === admin.user_id })))
    alert('Owner updated.')
  }

  // Owner / super admin: bring back a deleted property or tour from its saved copy in Activity.
  const restoreFromLog = async (entry) => {
    if (!canManageAdmins) return
    if (!window.confirm(`Restore ${entry.entity} ${entry.entity_label}? It will come back with its details and photos.`)) return
    const { error } = await supabase.rpc('restore_deleted_item', { p_log_id: entry.id })
    if (error) return alert('Could not restore: ' + error.message)
    setActivityLog(prev => prev.map(item => item.id === entry.id ? { ...item, restored_at: new Date().toISOString() } : item))
    announceChange(liveSlug)
    setRefreshTick(t => t + 1)
    alert('Restored successfully.')
  }

  // Owner / super admin: undo one edit of a property (puts back the old values this edit changed).
  const undoFromLog = async (entry) => {
    if (!canManageAdmins) return
    if (!window.confirm(`Undo this change on ${entry.entity_label}? The old values (rent, details, photos etc. that this edit changed) will be put back. Newer edits to the same fields will be overwritten.`)) return
    const { error } = await supabase.rpc('undo_property_update', { p_log_id: entry.id })
    if (error) return alert('Could not undo: ' + error.message)
    setActivityLog(prev => prev.map(item => item.id === entry.id ? { ...item, restored_at: new Date().toISOString() } : item))
    announceChange(liveSlug)
    setRefreshTick(t => t + 1)
    alert('Change undone.')
  }

  /* ---------- Client-safe property sharing ---------- */
  const shareClientLink = async (propertyId = null, unitType = null) => {
    const slug = companyInfo?.slug || (isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.slug : '')
    if (!slug) return alert('Company link is not ready. Please refresh and try again.')
    try {
      const displayName = brokerDisplayName.trim()
      if (!displayName) return alert('Please enter your name in the top-right field before sharing.')
      try { window.localStorage.setItem('propertyhub_broker_display_name', displayName) } catch {}
      const { data: token, error } = await supabase.rpc('create_client_property_share', {
        p_company_slug: slug,
        p_property_id: propertyId || null,
        p_broker_name: displayName
      })
      if (error) throw error
      if (!token) throw new Error('No share token was returned.')
      const link = `${window.location.origin}/?client=${encodeURIComponent(token)}&by=${encodeURIComponent(displayName)}${unitType ? '&unit=' + encodeURIComponent(unitType) : ''}`
      if (navigator.share) {
        try {
          await navigator.share({ title: propertyId ? 'Property Details' : 'Available Properties', text: 'View property photos, videos, sector and rent.', url: link })
          return
        } catch (shareError) {
          if (shareError?.name === 'AbortError') return
        }
      }
      if (navigator.clipboard?.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(link)
        alert('Client-safe share link copied. Only photos, videos, sector and rent are visible on this link.')
      } else {
        window.prompt('Copy this client-safe share link:', link)
      }
    } catch (error) {
      console.error('Could not create client share link:', error)
      alert('Could not create share link: ' + (error?.message || 'Please try again.'))
    }
  }

  /* ---------- Property form ---------- */
  const backupCompanyName = () => ((isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.name : companyInfo?.name) || '')
    const backupAllNow = async () => {
    if (!import.meta.env.VITE_BACKUP_URL) return alert('Backup is not set up yet. Add VITE_BACKUP_URL and VITE_BACKUP_KEY (see README-v8).')
    if (!properties.length && !propertyTours.length) return alert('Nothing to back up.')
    if (!window.confirm('Send ' + properties.length + ' properties and ' + propertyTours.length + ' tours to Google Drive + Google Sheet? It runs in the background and can take several minutes. You can press it again safely, files already saved are skipped.')) return
    const company = backupCompanyName()
    const admin = session?.user?.email
    const list = [...properties]
    for (let i = 0; i < list.length; i += 4) {
      backupProperty({ action: 'update', company, admin, properties: list.slice(i, i + 4).map(toBackupPayload) })
      await new Promise(resolve => setTimeout(resolve, 12000))
    }
    const tours = [...propertyTours]
    for (let i = 0; i < tours.length; i += 2) {
      backupProperty({
        action: 'tour', company, admin,
        properties: tours.slice(i, i + 2).map(t => ({ id: t.property_number, sector: t.sector, media: (t.media_urls || []).map(url => ({ url, folder: 'Tours', label: '' })) }))
      })
      await new Promise(resolve => setTimeout(resolve, 20000))
    }
    alert('Everything was sent to the backup. Check your Drive folder and Sheet.')
  }

  const sharePublicLink = async () => {
    const slug = (isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.slug : companyInfo?.slug)
    if (!slug) return alert('Select a company first.')
    const link = `${window.location.origin}/?public=1&company=${encodeURIComponent(slug)}`

    try {
      await navigator.clipboard.writeText(link)
      alert('Public link copied: ' + link)
    } catch {
      window.prompt('Copy this public link:', link)
    }
  }

  const updateForm = (e) => {
    setForm(prev => ({ ...prev, [e.target.name]: e.target.value }))
  }

  const resetFormState = () => {
    setMedia([])
    setUploadGroups([])
    setCopyQuery('')
    setUnits([{ type: '1RK', rent: '' }])
    setEditingExistingMedia([])
  }

  const openAddForm = () => {
    setForm(emptyForm)
    resetFormState()
    setEditingProperty(false)
    setEditingOriginalId(null)
    setShowForm(true)
  }

  // New listing pre-filled from an existing one (property number and photos stay empty)
  const openDuplicateForm = (property) => {
    setForm({
      ...emptyForm,
      sector: property.sector || '',
      location: property.location || '',
      type: property.type || '1RK',
      rent: property.rent || '',
      caretaker: property.caretaker || '',
      phone: property.phone || '',
      map: property.map || '',
      details: property.details || ''
    })
    resetFormState()
    setUnits(getUnits(property).map(u => ({ type: u.type, rent: u.rent })))
    setEditingProperty(false)
    setEditingOriginalId(null)
    setSelectedProperty(null)
    setSelectedMedia([])
    setShowForm(true)
  }

  const copyFromProperty = (value) => {
    setCopyQuery(value)
    const source = properties.find(p => `${p.id} · ${p.sector} · ${p.type}` === value)
    if (!source) return
    setUnits(getUnits(source).map(u => ({ type: u.type, rent: u.rent })))
    setForm(prev => ({
      ...prev,
      sector: source.sector || '',
      location: source.location || '',
      type: source.type || '1RK',
      rent: source.rent || '',
      caretaker: source.caretaker || '',
      phone: source.phone || '',
      map: source.map || '',
      details: source.details || ''
    }))
  }

  const openEditForm = (property) => {
    setForm({
      id: property.id,
      rowId: property.rowId,
      sector: property.sector || '',
      location: property.location || '',
      type: property.type || '1RK',
      rent: property.rent || '',
      caretaker: property.caretaker || '',
      phone: property.phone || '',
      map: property.map || '',
      details: property.details || ''
    })

    resetFormState()
    setUnits(getUnits(property).map(u => ({ type: u.type, rent: u.rent })))
    setEditingOriginalId(property.rowId)
    setEditingProperty(true)
    setEditingExistingMedia(property.media_urls || [])
    setSelectedProperty(null)
    setSelectedMedia([])
    setShowForm(true)
  }

  const closeForm = () => {
    setShowForm(false)
    setEditingProperty(false)
    setEditingOriginalId(null)
    setForm(emptyForm)
    resetFormState()
  }

  const addUploadGroup = (kind) => setUploadGroups(prev => [...prev, { key: `g${Date.now()}${prev.length}`, kind, rooms: '', custom: '', files: [] }])
  const patchUploadGroup = (key, patch) => setUploadGroups(prev => prev.map(g => g.key === key ? { ...g, ...patch } : g))
  const removeUploadGroup = (key) => setUploadGroups(prev => prev.filter(g => g.key !== key))

  const viewProperty = (property) => {
    setSelectedMedia([])
    setSelectedProperty(property)
  }

  const closeDetails = () => {
    setSelectedProperty(null)
    setSelectedMedia([])
  }

  const addProperty = async (e) => {
    e.preventDefault()
    if (!isAdmin || saving) return
    if (!activeCompanyId) return alert('Select a company before adding a property.')
    const newId = form.id.trim()
    if (!newId) return alert('Property number is required.')
    if (!units.length || units.some(u => String(u.rent).trim() === '' || Number.isNaN(Number(u.rent)))) return alert('Enter the rent for every property type.')
    const cleanUnits = units.map(u => ({ type: u.type, rent: Number(u.rent) }))

    setSaving(true)

    try {
      const existing = editingProperty
        ? properties.find(p => p.rowId === editingOriginalId)
        : null

      const uploadGroupFiles = (group) => Promise.all(
        group.files.map(async file => ({ url: await uploadToCloudinary(file), label: fileLabel(file.name) }))
      )

      const [uploadedGeneral, groupResults] = await Promise.all([
        Promise.all(media.map(file => uploadToCloudinary(file))),
        Promise.all(uploadGroups.filter(g => g.files.length).map(async group => ({ group, items: await uploadGroupFiles(group) })))
      ])

      // Merge new photos into the folders this property already has (same folder name = same folder)
      const keepUrls = new Set(editingExistingMedia)
      const sections = (existing?.media_sections || [])
        .map(s => ({ ...s, items: (s.items || []).filter(item => keepUrls.has(item.url)) }))
        .filter(s => s.items.length)
      for (const { group, items } of groupResults) {
        const title = folderTitle(group.kind, group.rooms, group.custom)
        let section = sections.find(s => String(s.title).toLowerCase() === title.toLowerCase())
        if (!section) {
          section = { id: `f${Date.now()}${sections.length}`, title, kind: group.kind, items: [] }
          sections.push(section)
        }
        section.items.push(...items)
      }
      const order = (s) => { const i = FOLDER_KINDS.indexOf(s.kind); return i === -1 ? 99 : i }
      sections.sort((a, b) => order(a) - order(b))

      const allMediaUrls = [
        ...(editingProperty ? editingExistingMedia : []),
        ...uploadedGeneral,
        ...groupResults.flatMap(r => r.items.map(i => i.url))
      ]

      const legacySpecial = existing?.special_videos || []

      const propertyData = {
        company_id: activeCompanyId,
        property_number: newId,
        sector: form.sector.trim(),
        location: form.location,
        property_type: cleanUnits.map(u => u.type).join(' + '),
        rent: Math.min(...cleanUnits.map(u => u.rent)),
        caretaker_name: form.caretaker,
        caretaker_phone: form.phone,
        map_link: form.map,
        details: form.details,
        media_urls: allMediaUrls,
        special_videos: buildSpecial(legacySpecial, cleanUnits, sections),
        ...(editingProperty ? {} : { status: 'Available' })
      }

      const uiRow = {
        id: newId,
        rowId: existing?.rowId,
        createdAt: existing?.createdAt || new Date().toISOString(),
        sector: propertyData.sector,
        location: form.location,
        type: cleanUnits.map(u => u.type).join(' + '),
        rent: Math.min(...cleanUnits.map(u => u.rent)),
        units: cleanUnits.length > 1 ? cleanUnits : [],
        caretaker: form.caretaker,
        phone: form.phone,
        map: form.map,
        details: form.details,
        media_urls: allMediaUrls,
        media_sections: sections,
        special_videos: legacySpecial
      }

      if (editingProperty) {
        const { error } = await supabase
          .from('properties')
          .update(propertyData)
          .eq('id', editingOriginalId)

        if (error) throw error

        setProperties(prev => prev.map(p => p.rowId === editingOriginalId ? uiRow : p))
        alert('Property updated successfully!')
      } else {
        const { data: inserted, error } = await supabase
          .from('properties')
          .insert([propertyData])
          .select('id')
          .single()

        if (error) throw error

        setProperties(prev => [{ ...uiRow, rowId: inserted.id }, ...prev])
        alert('Property saved successfully!')
      }

      backupProperty({ action: editingProperty ? 'update' : 'create', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(uiRow) })
      announceChange(liveSlug)
      closeForm()
      setActiveTab('All Properties')
    } catch (error) {
      alert('Error: ' + error.message)
    } finally {
      setSaving(false)
    }
  }

  const deleteProperty = async (property) => {
    if (!isAdmin) return
    if (!window.confirm(`Delete property ${property.id}?`)) return

    const { error } = await supabase
      .from('properties')
      .delete()
      .eq('id', property.rowId)

    if (error) return alert('Delete failed: ' + error.message)

    backupProperty({ action: 'delete', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(property) })
    setProperties(prev => prev.filter(p => p.rowId !== property.rowId))
    announceChange(liveSlug)
    closeDetails()
    if (editingOriginalId === property.rowId) closeForm()
    alert('Property deleted.')
  }

  /* ---------- Gallery management ---------- */
  // Keeps the folders in sync when files are removed or replaced.
  const saveGallery = async (property, newUrls, replaced = {}) => {
    if (!isAdmin) return

    const keep = new Set(newUrls)
    const sections = (property.media_sections || [])
      .map(s => ({
        ...s,
        items: (s.items || [])
          .map(item => replaced[item.url] ? { ...item, url: replaced[item.url] } : item)
          .filter(item => keep.has(item.url))
      }))
      .filter(s => s.items.length)

    const { error } = await supabase
      .from('properties')
      .update({ media_urls: newUrls, special_videos: buildSpecial(property.special_videos, property.units, sections) })
      .eq('id', property.rowId)

    if (error) throw error

    const updated = { ...property, media_urls: newUrls, media_sections: sections }
    backupProperty({ action: 'update', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(updated) })

    setProperties(prev => prev.map(p => p.rowId === property.rowId ? updated : p))
    announceChange(liveSlug)
    setSelectedProperty(updated)
    setSelectedMedia([])
  }

  const removeOneMedia = async (url) => {
    if (!isAdmin || !selectedProperty) return
    if (!window.confirm('Remove this file from gallery?')) return

    try {
      await saveGallery(selectedProperty, selectedProperty.media_urls.filter(item => item !== url))
    } catch (error) {
      alert('Could not remove file: ' + error.message)
    }
  }

  const removeSelectedMedia = async () => {
    if (!isAdmin || !selectedProperty || !selectedMedia.length) return
    if (!window.confirm(`Remove ${selectedMedia.length} selected files?`)) return

    try {
      await saveGallery(
        selectedProperty,
        selectedProperty.media_urls.filter(url => !selectedMedia.includes(url))
      )
    } catch (error) {
      alert('Could not update gallery: ' + error.message)
    }
  }

  const replaceMedia = async (oldUrl, file) => {
    if (!isAdmin || !file || !selectedProperty) return
    if (!window.confirm('Replace this photo/video?')) return

    try {
      const newUrl = await uploadToCloudinary(file)
      const newUrls = selectedProperty.media_urls.map(url => url === oldUrl ? newUrl : url)
      await saveGallery(selectedProperty, newUrls, { [oldUrl]: newUrl })
      alert('Media replaced.')
    } catch (error) {
      alert('Replace failed: ' + error.message)
    }
  }

  /* ---------- Property tours ---------- */
  const uploadPropertyTour = async ({ propertyNumber, sector, files }) => {
    if (!isAdmin || !activeCompanyId || tourUploading) return
    setTourUploading(true)
    try {
      const mediaUrls = await Promise.all(files.map(file => uploadToCloudinary(file)))
      const { data, error } = await supabase.from('property_tours').insert({
        company_id: activeCompanyId,
        property_number: propertyNumber,
        sector,
        media_urls: mediaUrls
      }).select('*').single()
      if (error) throw error
      setPropertyTours(prev => [data, ...prev])
      backupProperty({ action: 'tour', company: backupCompanyName(), admin: session?.user?.email, property: { id: propertyNumber, sector, media: mediaUrls.map(url => ({ url, folder: 'Tours', label: '' })) } })
      announceChange(liveSlug)
      alert('Property tour uploaded successfully.')
    } catch (error) {
      alert('Tour upload failed: ' + error.message)
    } finally {
      setTourUploading(false)
    }
  }

  const deletePropertyTour = async (tour) => {
    if (!isAdmin || !window.confirm(`Delete the tour for Property #${tour.property_number}?`)) return
    const { error } = await supabase.from('property_tours').delete().eq('id', tour.id)
    if (error) return alert('Could not delete tour: ' + error.message)
    setPropertyTours(prev => prev.filter(item => item.id !== tour.id))
    announceChange(liveSlug)
  }

  const editTourVideos = async (tour, mediaUrls, silent = false) => {
    if (!isAdmin) return false
    const { data, error } = await supabase.from('property_tours').update({ media_urls: mediaUrls }).eq('id', tour.id).select('*').single()
    if (error) { alert('Could not save the video edit: ' + error.message); return false }
    setPropertyTours(prev => prev.map(item => item.id === tour.id ? data : item))
    if (!silent) mediaUrls.forEach(prewarm)
    announceChange(liveSlug)
    return true
  }

  const postStatus = async ({ mode, text, color, files }) => {
    if (!isAdmin || !activeCompanyId || statusPosting) return false
    setStatusPosting(true)
    try {
      const rows = []
      if (mode === 'text') {
        rows.push({ kind: 'text', text_content: text, image_url: null, bg_color: color || null })
      } else {
        const urls = await Promise.all(files.map(file => uploadToCloudinary(file)))
        files.forEach((file, i) => rows.push({ kind: (file.type || '').startsWith('video/') ? 'video' : 'photo', text_content: text || null, image_url: urls[i], bg_color: null }))
      }
      const saved = []
      for (const row of rows) { // one by one, so they keep the order you picked
        const { data, error } = await supabase.from('company_statuses').insert({ ...row, company_id: activeCompanyId }).select('*').single()
        if (error) throw error
        saved.push(data)
      }
      setStatuses(prev => [...prev, ...saved])
      announceChange(liveSlug)
      return true
    } catch (error) {
      alert('Could not post status: ' + error.message)
      return false
    } finally {
      setStatusPosting(false)
    }
  }

  const deleteStatus = async (status) => {
    if (!isAdmin || !window.confirm('Delete this status?')) return
    const { error } = await supabase.from('company_statuses').delete().eq('id', status.id)
    if (error) return alert('Could not delete status: ' + error.message)
    setStatuses(prev => prev.filter(s => s.id !== status.id))
    announceChange(liveSlug)
  }

  const sendNotice = async ({ title, body }) => {
    if (!isAdmin || !activeCompanyId) return false
    const { data, error } = await supabase.from('company_notices').insert({ company_id: activeCompanyId, title, body: body || null }).select('*').single()
    if (error) { alert('Could not send notification: ' + error.message); return false }
    setNotices(prev => [data, ...prev])
    announceChange(liveSlug)
    return true
  }

  const deleteNotice = async (notice) => {
    if (!isAdmin || !window.confirm('Delete this notification?')) return
    const { error } = await supabase.from('company_notices').delete().eq('id', notice.id)
    if (error) return alert('Could not delete: ' + error.message)
    setNotices(prev => prev.filter(n => n.id !== notice.id))
    announceChange(liveSlug)
  }

  const uploadChatPhoto = async (file) => {
    if (!file) return null
    if (!(file.type || '').startsWith('image/')) throw new Error('Only photos can be sent.')
    if (file.size > 10 * 1024 * 1024) throw new Error('Photo is too big (max 10 MB).')
    return uploadToCloudinary(file)
  }

  const adminSendReply = async (conv, message, file = null) => {
    if (!isAdmin || !activeCompanyId) return false
    try {
      const image_url = await uploadChatPhoto(file)
      const { data, error } = await supabase.from('company_status_replies').insert({
        company_id: activeCompanyId, status_id: conv.statusId || null, status_label: conv.statusLabel || null,
        viewer_key: conv.viewerKey, viewer_name: conv.viewerName || null, from_admin: true, message: message || '', image_url
      }).select('*').single()
      if (error) throw error
      setAdminReplies(prev => [...prev, data])
      return true
    } catch (error) {
      alert('Could not send reply: ' + error.message)
      return false
    }
  }

  // admin opened a chat: the viewer's messages become "seen" and the unread badge goes away
  const markAdminRead = async (viewerKey) => {
    if (!isAdmin || !activeCompanyId) return
    const nowIso = new Date().toISOString()
    setAdminReplies(prev => prev.map(r => (r.viewer_key === viewerKey && !r.from_admin && !r.read_at) ? { ...r, read_at: nowIso } : r))
    await supabase.from('company_status_replies').update({ read_at: nowIso })
      .eq('company_id', activeCompanyId).eq('viewer_key', viewerKey).eq('from_admin', false).is('read_at', null)
  }

  const editNotice = async (notice, { title, body }) => {
    if (!isAdmin) return false
    const { data, error } = await supabase.from('company_notices')
      .update({ title, body: body || null, edited_at: new Date().toISOString() }).eq('id', notice.id).select('*').single()
    if (error) { alert('Could not edit notification: ' + error.message); return false }
    setNotices(prev => prev.map(n => n.id === notice.id ? data : n))
    announceChange(liveSlug)
    return true
  }

  const sendMyMessage = async (message, statusId = null, file = null) => {
    try {
      const image_url = await uploadChatPhoto(file)
      const { error } = await supabase.rpc('send_status_reply', {
        p_company_slug: companySlug, p_status_id: statusId, p_viewer_key: getViewerKey(),
        p_viewer_name: brokerDisplayName.trim(), p_message: message || '', p_image_url: image_url
      })
      if (error) throw error
      const res = await supabase.rpc('get_my_status_messages', { p_company_slug: companySlug, p_viewer_key: getViewerKey() })
      if (!res.error) setMyMessages(res.data || [])
      return true
    } catch (error) {
      alert('Could not send: ' + error.message)
      return false
    }
  }

  // viewer opened the chat: company messages become "seen" (blue tick for the admin)
  const markMyRead = async () => {
    const nowIso = new Date().toISOString()
    setMyMessages(prev => prev.map(m => (m.from_admin && !m.read_at) ? { ...m, read_at: nowIso } : m))
    await supabase.rpc('mark_my_messages_read', { p_company_slug: companySlug, p_viewer_key: getViewerKey() })
  }

  
const renamePropertyTour = async (tour, { propertyNumber, sector }) => {
    if (!isAdmin) return false
    const { data, error } = await supabase.from('property_tours')
      .update({ property_number: propertyNumber, sector })
      .eq('id', tour.id)
      .select('*')
      .single()
    if (error) { alert('Could not rename tour: ' + error.message); return false }
    setPropertyTours(prev => prev.map(item => item.id === tour.id ? data : item))
    announceChange(liveSlug)
    return true
  }

  /* ---------- Shared modal props ---------- */
  const detailsModal = selectedProperty && (
    <DetailsModal
      key={selectedProperty.rowId || selectedProperty.id}
      property={selectedProperty}
      isAdmin={isAdmin && !isPublic}
      onClose={closeDetails}
      onEdit={openEditForm}
      onDelete={deleteProperty}
      onDuplicate={openDuplicateForm}
      onPreview={(images, index) => setPreviewMedia({ images, index: Math.max(0, index) })}
      selectedMedia={selectedMedia}
      setSelectedMedia={setSelectedMedia}
      onRemoveOne={removeOneMedia}
      onRemoveSelected={removeSelectedMedia}
      onReplace={replaceMedia}
    />
  )

  const previewModal = previewMedia && (
    <ImagePreview images={previewMedia.images} initialIndex={previewMedia.index} onClose={() => setPreviewMedia(null)} />
  )

  const waitingChats = adminReplies.filter(r => !r.from_admin && !r.read_at).length
  const statusCompany = isPublic ? companyInfo : (isSuperAdmin ? companies.find(c => c.id === activeCompanyId) : companyInfo)
  const statusViewer = statusView && liveStatuses.length > 0 && (
    <StatusViewer statuses={liveStatuses} startIndex={statusView.start} company={statusCompany} accent={statusCompany?.theme_color || '#b08d57'} onSeen={markSeen} onClose={() => setStatusView(null)} canReply={isPublic} messages={myMessages} onSend={sendMyMessage} onMarkRead={markMyRead} />
  )
  const inboxPanel = isPublic && inboxOpen && (
    <InboxPanel company={statusCompany} notices={notices} messages={myMessages} onSend={sendMyMessage} onMarkRead={markMyRead} onClose={() => setInboxOpen(false)} />
  )

  
const pagination = (
    <Pagination
      currentPage={safePage}
      totalPages={totalPages}
      setCurrentPage={setCurrentPage}
      itemsPerPage={itemsPerPage}
      setItemsPerPage={setItemsPerPage}
      total={sorted.length}
    />
  )

  /* ===============================================================
     Screens
  ================================================================ */

  // Loading (also covers the moment while the admin role is being checked)
  if (loading || (session && !roleChecked && !isPublic)) {
    return <div className="login-screen"><div className="lux-loader"><span className="lux-loader-ring" /><h2>PropertyHub</h2><p>Preparing your workspace…</p></div></div>
  }

  // Client-facing share page: the RPC returns only sector, rent and media URLs.
  if (isClientShare) {
    const brokerName = clientBrokerName || clientShareProperties.find(p => p.broker_name)?.broker_name || ''
    return (
      <div className="client-share-page">
        <main className="client-share-content">
          <header className="client-share-heading">
            <span>{brokerName ? 'PROPERTIES BY' : 'AVAILABLE PROPERTIES'}</span>
            {brokerName && <h1>{brokerName}</h1>}
          </header>
          {clientDebug && clientShareProperties[0] && (
            <pre style={{ background: '#fff', border: '1px solid #ddd', padding: 12, borderRadius: 10, fontSize: 12, overflow: 'auto', marginBottom: 16 }}>
              {'RPC columns: ' + Object.keys(clientShareProperties[0]).join(', ') + '\n' + JSON.stringify({ ...clientShareProperties[0], media_urls: '[hidden]', media_sections: '[hidden]' }, null, 2)}
            </pre>
          )}
          {loading ? <p className="client-share-message">Loading properties…</p> : clientShareError ? <p className="client-share-message">{clientShareError}</p> : <ClientShareCollection properties={clientShareProperties} />}
        </main>
      </div>
    )
  }

  // Public read-only page
  if (isPublic) {
    return (
      <div className="app public-viewer-app" style={{ "--company-accent": companyInfo?.theme_color || "#b08d57", "--company-text": companyInfo?.text_color || "#ffffff" }}>
        <aside className="sidebar public-viewer-sidebar">
          <p className="menu-label">VIEWER</p>
          {['All Properties', 'Property Tours'].map(item => <button key={item} className={`nav-item ${activeTab === item ? 'active' : ''}`} onClick={() => setActiveTab(item)}>{item}</button>)}
        </aside>
        <main className="main" style={{ width: '100%' }}>
          <section className="content">
            {activeTab === 'Property Tours' ? <>
              <div className="public-company-header">
                <div className="public-brand-lockup"><StatusLogo companyInfo={companyInfo} statuses={liveStatuses} seen={seenIds} onOpen={openStatus} /><div className="public-brand-text"><h1>{companyInfo?.name || 'PROPERTY LISTINGS'}</h1></div></div>
                <div className="public-header-actions"><div className="broker-share-name-field"><label htmlFor="broker-display-name">Your Name (shown to clients)</label><input id="broker-display-name" type="text" value={brokerDisplayName} onChange={e => { const value = e.target.value; setBrokerDisplayName(value); try { window.localStorage.setItem('propertyhub_broker_display_name', value) } catch {} }} placeholder="Enter your name" maxLength={60} /></div>
                <InstallButton />
                <button type="button" className="inbox-bell" onClick={openInbox} aria-label="Notifications and messages">🔔{inboxCount > 0 && <b>{inboxCount > 9 ? '9+' : inboxCount}</b>}</button>
                <button type="button" className="client-share-button client-share-all-button" onClick={() => shareClientLink(null)}>Share All Properties</button>
                  <span className="count">{properties.length} properties · {propertyTours.length} property tours</span>
                </div>
              </div>
              <PropertyToursPanel tours={propertyTours} isAdmin={false} />
            </> : <>
            <div className="public-company-header">
              <div className="public-brand-lockup"><StatusLogo companyInfo={companyInfo} statuses={liveStatuses} seen={seenIds} onOpen={openStatus} /><div className="public-brand-text"><h1>{companyInfo?.name || 'PROPERTY LISTINGS'}</h1></div></div>
              <div className="public-header-actions"><div className="broker-share-name-field"><label htmlFor="broker-display-name">Your Name (shown to clients)</label><input id="broker-display-name" type="text" value={brokerDisplayName} onChange={e => { const value = e.target.value; setBrokerDisplayName(value); try { window.localStorage.setItem('propertyhub_broker_display_name', value) } catch {} }} placeholder="Enter your name" maxLength={60} /></div>
                <InstallButton />
                <button type="button" className="inbox-bell" onClick={openInbox} aria-label="Notifications and messages">🔔{inboxCount > 0 && <b>{inboxCount > 9 ? '9+' : inboxCount}</b>}</button>
                <button type="button" className="client-share-button client-share-all-button" onClick={() => shareClientLink(null)}>Share All Properties</button>
                <span className="count">{properties.length} properties</span>
              </div>
            </div>

            <div className="property-section">
              <FilterBar filters={filters} setFilter={setFilter} onReset={resetFilters} sectors={sectors} />
              <PropertyTable rows={paginatedProperties} onView={viewProperty} onShareClient={shareClientLink} publicView loadingList={listLoading} />
              {pagination}
            </div>
            </>}

            {detailsModal}
            {previewModal}
{statusViewer}
{inboxPanel}
            <footer className="app-footer">Contact Harsheet for Any Update · <a href="tel:7717463674">7717463674</a><small className="ph-version" style={{ opacity: 0.5 }}> · v6</small></footer>
          </section>
        </main>
        <BottomNav items={[
          { label: 'Home', icon: 'home', active: activeTab === 'All Properties', onClick: () => { setActiveTab('All Properties'); window.scrollTo({ top: 0, behavior: 'smooth' }) } },
          { label: 'Search', icon: 'search', onClick: () => { setActiveTab('All Properties'); setTimeout(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); document.querySelector('.search-box input')?.focus() }, 80) } },
          { label: 'Tours', icon: 'video', active: activeTab === 'Property Tours', onClick: () => setActiveTab('Property Tours') },
          { label: 'Share All', icon: 'share', onClick: () => shareClientLink(null) }
        ]} />
      </div>
    )
  }

  // Login screen
  if (!session) {
    return (
      <div className="login-screen">
        <form className="property-form" onSubmit={login}>
          <div className="brand">
            <div className="brand-icon">P</div>
            <span>Property<span className="green">Hub</span></span>
          </div>

          <p className="eyebrow">PRIVATE ACCESS</p>
          <h2>Admin Login</h2>
          <p>Enter your admin email. We will send you a login link.</p>

          <label>Email Address
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
          </label>

          <button className="add-button" type="submit">Send Login Link</button>

          {otpSent && (
            <>
              <label>Code from email (optional)
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={otpCode}
                  onChange={e => setOtpCode(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); verifyCode() } }}
                  placeholder="6-digit code"
                />
              </label>
              <button className="cancel-button" type="button" onClick={verifyCode} disabled={!otpCode.trim()}>Login with Code</button>
            </>
          )}
        </form>
      </div>
    )
  }

  // Logged in but not an admin
  if (!role) {
    return (
      <div className="login-screen">
        <div className="property-form">
          <h2>Access not authorized</h2>
          <p>This account is not registered as a PropertyHub admin.</p>
          <button className="cancel-button" onClick={logout}>Logout</button>
        </div>
      </div>
    )
  }

  // Admin app
  const tabs = ['All Properties', 'Property Tours', 'Status', 'Company Settings', ...(isSuperAdmin ? ['Manage Companies'] : []), ...(canManageAdmins ? ['Manage Admins', 'Activity'] : [])]
  const editingFolders = editingProperty
    ? getFolders({ media_urls: editingExistingMedia, media_sections: properties.find(p => p.rowId === editingOriginalId)?.media_sections || [] })
    : []
  const pendingCount = media.length + uploadGroups.reduce((sum, g) => sum + g.files.length, 0)
  const removeExistingMedia = (url) => setEditingExistingMedia(prev => prev.filter(u => u !== url))

  return (
    <div className="app" style={{ "--company-accent": (isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.theme_color : companyInfo?.theme_color) || "#b08d57", "--company-text": (isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.text_color : companyInfo?.text_color) || "#ffffff" }}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">P</div>
          <span>Property<span className="green">Hub</span></span>
        </div>

        <p className="menu-label">WORKSPACE</p>

        {tabs.map(item => (
          <button
            key={item}
            className={`nav-item ${activeTab === item ? 'active' : ''}`}
            onClick={() => setActiveTab(item)}
          >
            {item}{item === 'Status' && waitingChats > 0 && <b className="nav-badge">{waitingChats}</b>}
          </button>
        ))}

        <div className="sidebar-bottom">
          <div className="company-card">
            {(isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.logo_url : companyInfo?.logo_url) ? <img className="company-logo" src={isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.logo_url : companyInfo?.logo_url} alt="Company logo" /> : <div className="company-icon">{((isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.name : companyInfo?.name) || 'P').slice(0, 1)}</div>}
            <div>
              <strong>{(isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.name : companyInfo?.name) || 'PropertyHub'}</strong>
              <small>{isSuperAdmin ? 'Super Admin' : 'Admin'}</small>
            </div>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><span className="breadcrumb">Workspace / </span><strong>{activeTab}</strong></div>
          <div className="profile">
            <div className="avatar">{session.user.email?.[0]?.toUpperCase()}</div>
            <div><strong>{session.user.email}</strong><small>{role}</small></div>
            <InstallButton />
            <button className="cancel-button" onClick={logout}>Logout</button>
          </div>
        </header>

        <section className="content">
          {activeTab === 'Status' ? (
            <StatusManager accent={statusCompany?.theme_color || '#176b42'} statuses={liveStatuses} views={statusViews} notices={notices} replies={adminReplies} posting={statusPosting} onPost={postStatus} onDelete={deleteStatus} onPreview={(i) => setStatusView({ start: i })} onSendNotice={sendNotice} onDeleteNotice={deleteNotice} onEditNotice={editNotice} onAdminReply={adminSendReply} onMarkRead={markAdminRead} onRefresh={() => setRefreshTick(t => t + 1)} />
          ) : activeTab === 'Property Tours' ? (
            <PropertyToursPanel tours={propertyTours} isAdmin={isAdmin} onUpload={uploadPropertyTour} onDelete={deletePropertyTour} onRename={renamePropertyTour} onEditVideos={editTourVideos} uploading={tourUploading} />
          ) : activeTab === 'Manage Companies' && isSuperAdmin ? (
            <div className="property-section">
              <div className="section-heading"><div><h2>Manage Companies</h2><p>Create a separate workspace for each company.</p></div></div>
              <form className="search-box company-create-form" onSubmit={async e => { e.preventDefault(); const slug = newCompany.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, ''); if (!slug) return alert('Enter a valid URL slug.'); const { data, error } = await supabase.from('companies').insert({ name: newCompany.name.trim(), slug }).select('*').single(); if (error) return alert('Could not create company: ' + error.message); setCompanies(prev => [...prev, data]); setSelectedCompanyId(data.id); setNewCompany({ name: '', slug: '' }); alert('Company created.'); }}>
                <input placeholder="Company name" value={newCompany.name} onChange={e => setNewCompany(p => ({ ...p, name: e.target.value }))} required />
                <input placeholder="Public URL slug (e.g. fnf-properties)" value={newCompany.slug} onChange={e => setNewCompany(p => ({ ...p, slug: e.target.value }))} required />
                <button className="add-button">+ Create Company</button>
              </form>
              <input className="company-search-input" value={companySearch} onChange={e => setCompanySearch(e.target.value)} placeholder="Search company by name or URL slug..." />
              <div className="table-wrap"><table><thead><tr><th>COMPANY</th><th>STATUS</th><th>PUBLIC LISTING</th><th>OPEN WORKSPACE</th><th>ACTION</th></tr></thead><tbody>{companies.filter(c => `${c.name} ${c.slug}`.toLowerCase().includes(companySearch.toLowerCase())).map(c => <tr key={c.id}><td>{c.name}</td><td><span className={`status-badge ${c.is_active === false ? 'status-on-hold' : 'status-available'}`}>{c.is_active === false ? 'On Hold' : 'Active'}</span></td><td>{c.is_active === false ? 'Unavailable while on hold' : <a href={`/?public=1&company=${c.slug}`} target="_blank" rel="noreferrer">Open listing ↗</a>}</td><td><button className="action-link" onClick={() => { setSelectedCompanyId(c.id); setActiveTab('All Properties'); }}>Manage</button></td><td><div className="admin-actions"><button className="cancel-button" onClick={() => toggleCompanyAccess(c)}>{c.is_active === false ? 'Restore Company' : 'Hold Company'}</button><button className="cancel-button danger-button" onClick={() => deleteCompany(c)}>Delete Company</button></div></td></tr>)}{!companies.some(c => `${c.name} ${c.slug}`.toLowerCase().includes(companySearch.toLowerCase())) && <tr><td colSpan="5">No company found.</td></tr>}</tbody></table></div>
            </div>
          ) : activeTab === 'Company Settings' ? (
            <div className="property-section company-settings">
              <div className="section-heading"><div><h2>Company Settings</h2><p>Update your company identity and public listing appearance.</p></div></div>
              <form className="property-form settings-form" onSubmit={async e => { e.preventDefault(); const targetId = isSuperAdmin ? activeCompanyId : companyId; if (!targetId) return alert('Select a company first.'); const { data, error } = await supabase.from('companies').update(companySettings).eq('id', targetId).select('*').single(); if (error) return alert('Update failed: ' + error.message); setCompanyInfo(data); if (isSuperAdmin) setCompanies(prev => prev.map(c => c.id === data.id ? data : c)); announceChange(liveSlug); alert('Company settings updated.'); }}>
                {isSuperAdmin && <label>Select Company<select value={activeCompanyId || ''} onChange={e => { setSelectedCompanyId(e.target.value); const c = companies.find(x => x.id === e.target.value); if (c) setCompanySettings({ name: c.name, logo_url: c.logo_url || '', theme_color: c.theme_color || '#b08d57', text_color: c.text_color || '#ffffff' }); }}>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
                <label>Company Name<input value={companySettings.name} onChange={e => setCompanySettings(p => ({ ...p, name: e.target.value }))} required /></label>
                <label>Logo URL<input type="url" value={companySettings.logo_url} onChange={e => setCompanySettings(p => ({ ...p, logo_url: e.target.value }))} placeholder="https://..." /></label>
                <div className="settings-colour-row"><label>Brand / Accent Colour<input type="color" value={companySettings.theme_color} onChange={e => setCompanySettings(p => ({ ...p, theme_color: e.target.value }))} /><small>Buttons, highlights and brand elements</small></label><label>Accent Text Colour<input type="color" value={companySettings.text_color} onChange={e => setCompanySettings(p => ({ ...p, text_color: e.target.value }))} /><small>Text on accent surfaces</small></label></div>
                <button className="add-button">Save Company Settings</button>
              </form>
            </div>
          ) : activeTab === 'Activity' && canManageAdmins ? (
            <div className="property-section">
              <div className="section-heading">
                <div><h2>Activity History</h2><p>Latest changes made by admins in this company.</p></div>
                <span className="count">{activityLog.length} entries</span>
              </div>
              {activityLoading && !activityLog.length ? <div className="tour-empty-state">Loading activity…</div>
                : !activityLog.length ? <div className="tour-empty-state">No activity recorded yet.</div>
                : (
                  <div>
                    {activityLog.map(entry => {
                      const lines = describeActivity(entry)
                      const icon = entry.action === 'deleted' ? '🗑️' : entry.action === 'created' ? '➕' : '✏️'
                      return (
                        <div key={entry.id} style={{ padding: '14px 0', borderBottom: '1px solid #ebe3d2' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                            <strong>{icon} {entry.action.charAt(0).toUpperCase() + entry.action.slice(1)} {entry.entity} {entry.entity_label}</strong>
                            <small>{new Date(entry.created_at).toLocaleString('en-IN')}</small>
                          </div>
                          <div style={{ fontSize: 13, opacity: 0.75, marginTop: 4 }}>by {entry.actor_email || 'System'}</div>
                          {entry.action === 'deleted' && (entry.entity === 'property' || entry.entity === 'tour') && entry.changes?.snapshot && (
                            entry.restored_at
                              ? <div style={{ fontSize: 13, marginTop: 6, color: '#1f6b3a', fontWeight: 700 }}>✅ Restored on {new Date(entry.restored_at).toLocaleString('en-IN')}</div>
                              : <button type="button" className="cancel-button" style={{ marginTop: 8 }} onClick={() => restoreFromLog(entry)}>↩ Restore</button>
                          )}
                          {entry.action === 'updated' && entry.entity === 'property' && entry.changes?.property_id && (
                            entry.restored_at
                              ? <div style={{ fontSize: 13, marginTop: 6, color: '#1f6b3a', fontWeight: 700 }}>✅ Undone on {new Date(entry.restored_at).toLocaleString('en-IN')}</div>
                              : <button type="button" className="cancel-button" style={{ marginTop: 8 }} onClick={() => undoFromLog(entry)}>↩ Undo this change</button>
                          )}
                          {lines.map((line, i) => <div key={i} style={{ fontSize: 13, marginTop: 4 }}>{line}</div>)}
                        </div>
                      )
                    })}
                  </div>
                )}
            </div>
          ) : activeTab === 'Manage Admins' && canManageAdmins ? (
            <div className="property-section">
              <div className="section-heading">
                <div><h2>Manage Admins</h2><p>{isSuperAdmin ? 'Admins are shown only for the selected company.' : 'Manage admin access for your company.'}</p></div>
              </div>

              {isSuperAdmin && <div className="admin-company-filter"><label>Selected Company<select value={selectedCompanyId} onChange={e => setSelectedCompanyId(e.target.value)}>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>}
              <form className="search-box" onSubmit={addAdmin}>
                <input
                  type="email"
                  placeholder="Enter new admin email address"
                  value={adminEmail}
                  onChange={e => setAdminEmail(e.target.value)}
                  required
                />
                <button className="add-button" type="submit">+ Add Admin</button>
              </form>

              <input className="company-search-input admin-search-input" value={adminSearch} onChange={e => setAdminSearch(e.target.value)} placeholder="Search admin by email..." />

              <p className="subheading">
                An invitation will be sent by email. The admin logs in with the link, no password needed.
              </p>

              <div className="table-wrap">
                <table>
                  <thead><tr><th>EMAIL</th><th>ROLE</th><th>ACCESS</th><th>ACTION</th></tr></thead>
                  <tbody>
                    {admins.filter(admin => (admin.email || '').toLowerCase().includes(adminSearch.toLowerCase())).map(admin => (
                      <tr key={admin.user_id}>
                        <td>{admin.email}</td>
                        <td>{admin.is_owner ? '👑 owner' : admin.role}</td>
                        <td><span className={`status-badge ${admin.is_active === false ? 'status-on-hold' : 'status-available'}`}>{admin.is_active === false ? 'On Hold' : 'Active'}</span></td>
                        <td>
                          {admin.role !== 'super_admin' && (
                            <div className="admin-actions">
                              {admin.is_owner && !isSuperAdmin && <span className="status-badge status-available">🔒 Protected</span>}
                              {admin.user_id !== userId && (!admin.is_owner || isSuperAdmin) && <>
                                <button className="cancel-button" onClick={() => toggleAdminAccess(admin)}>{admin.is_active === false ? 'Restore' : 'Hold Access'}</button>
                                <button className="cancel-button" onClick={() => removeAdmin(admin)}>Remove</button>
                              </>}
                              {isSuperAdmin && !admin.is_owner && <button className="cancel-button" onClick={() => makeOwner(admin)}>Make Owner</button>}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!admins.filter(admin => (admin.email || '').toLowerCase().includes(adminSearch.toLowerCase())).length && <tr><td colSpan="4">No admins found for this company.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
              <div className="welcome">
                <div>
                  <p className="eyebrow">{(isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.name : companyInfo?.name) || 'PROPERTY MANAGEMENT'}</p>
                  <h1>{activeTab}</h1>
                  <p className="subheading">Manage your properties from one place.</p>
                </div>

                <div>
                  {isSuperAdmin && <button className="cancel-button" onClick={backupAllNow}>Backup to Drive</button>}
                  <button className="cancel-button" onClick={sharePublicLink}>Copy Public Link</button>
                  <button className="add-button" onClick={openAddForm}>+ Add Property</button>
                </div>
              </div>

              <div className="stats">
                <div className="stat-card"><span>Total Properties</span><strong>{properties.length}</strong></div>
                <div className="stat-card"><span>Total Sectors</span><strong>{sectors.length}</strong></div>
              </div>

              <div className="property-section">
                <div className="section-heading">
                  <div>
                    <h2>Property Directory</h2>
                    <p>Search by property number or caretaker name.</p>
                  </div>
                  <span className="count">{sorted.length} shown</span>
                </div>

                <FilterBar filters={filters} setFilter={setFilter} onReset={resetFilters} sectors={sectors} />
                <PropertyTable rows={paginatedProperties} onView={viewProperty} onEdit={openEditForm} onDuplicate={openDuplicateForm} loadingList={listLoading} />
                {pagination}
              </div>
            </>
          )}
          <footer className="app-footer">Contact Harsheet · <a href="tel:7717463674">7717463674</a><small className="ph-version" style={{ opacity: 0.5 }}> · v6</small></footer>
        </section>
      </main>

      {showForm && isAdmin && (
        <div className="modal-overlay">
          <form className="property-form" onSubmit={addProperty}>
            <div className="form-heading">
              <div>
                <p className="eyebrow">{editingProperty ? 'UPDATE LISTING' : 'NEW LISTING'}</p>
                <h2>{editingProperty ? 'Edit Property' : 'Add Property'}</h2>
              </div>
              <button type="button" className="close-button" onClick={closeForm}>×</button>
            </div>

            {!editingProperty && properties.length > 0 && (
              <div className="copy-from">
                <label>Copy details from an existing property
                  <input
                    list="copy-from-list"
                    value={copyQuery}
                    onChange={e => copyFromProperty(e.target.value)}
                    placeholder="Type or pick a property number…"
                  />
                </label>
                <datalist id="copy-from-list">
                  {properties.map(p => <option key={p.rowId} value={`${p.id} · ${p.sector} · ${p.type}`} />)}
                </datalist>
                <small>Fills sector, location, type, rent, caretaker, phone, map and details. Property number and photos stay empty.</small>
              </div>
            )}

            <div className="form-grid">
              <label>Property Number *
                <input name="id" value={form.id} onChange={updateForm} required />
              </label>
              <label>Sector *
                <input name="sector" value={form.sector} onChange={updateForm} required />
              </label>
              <label className="full-field">Full Location
                <input name="location" value={form.location} onChange={updateForm} />
              </label>
              <div className="full-field units-block">
                <strong>Property Type & Monthly Rent *</strong>
                {units.map((unit, i) => (
                  <div className="unit-row" key={i}>
                    <select value={unit.type} onChange={e => setUnits(prev => prev.map((u, j) => j === i ? { ...u, type: e.target.value } : u))}>
                      {PROPERTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <input
                      type="number"
                      min="0"
                      placeholder="Monthly rent (₹)"
                      value={unit.rent}
                      onChange={e => setUnits(prev => prev.map((u, j) => j === i ? { ...u, rent: e.target.value } : u))}
                      required
                    />
                    {units.length > 1 && (
                      <button type="button" className="cancel-button" onClick={() => setUnits(prev => prev.filter((_, j) => j !== i))}>Remove</button>
                    )}
                  </div>
                ))}
                <button type="button" className="cancel-button" onClick={() => setUnits(prev => [...prev, { type: '1BHK', rent: '' }])}>+ Add another type (e.g. 1RK + 1BHK)</button>
                <small>If the property has more than one type, add each type with its own rent.</small>
              </div>
              <label>Caretaker Name
                <input name="caretaker" value={form.caretaker} onChange={updateForm} />
              </label>
              <label>Caretaker Phone
                <input name="phone" type="tel" value={form.phone} onChange={updateForm} />
              </label>
              <label className="full-field">Google Maps Link
                <input name="map" type="url" value={form.map} onChange={updateForm} />
              </label>
              <label className="full-field">Special Details
                <textarea name="details" value={form.details} onChange={updateForm} rows="3" />
              </label>

              {editingProperty && (
                <div className="full-field upload-status">
                  <strong>Photo Status</strong>
                  <div className="upload-status-counts">
                    <span className="badge-done">✓ Uploaded: {editingExistingMedia.length}</span>
                    <span className="badge-pending">⏳ Pending upload: {pendingCount}</span>
                  </div>
                  {editingFolders.length === 0 && <small>No photos uploaded yet.</small>}
                  {editingFolders.map(folder => (
                    <div className="uploaded-folder" key={folder.id}>
                      <div className="uploaded-folder-title">{folder.title} <span>({folder.items.length})</span></div>
                      <div className="uploaded-thumbs">
                        {folder.items.map(item => (
                          <div className="uploaded-thumb" key={item.url}>
                            {isVideo(item.url)
                              ? <span className="uploaded-video">🎬</span>
                              : <img src={thumb(item.url, 160)} alt={item.label || 'Uploaded photo'} loading="lazy" decoding="async" />}
                            {item.label && <small>{item.label}</small>}
                            <button type="button" aria-label="Remove file" onClick={() => removeExistingMedia(item.url)}>×</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  {editingFolders.length > 0 && <small>Removing a file here takes effect when you press Update Property.</small>}
                </div>
              )}

              <div className="full-field folder-uploads">
                <strong>Photo Folders</strong>
                <small>Add Ground Floor, Basement or a group of similar rooms (e.g. Rooms 1, 4, 7). Viewers see each as a folder. A file named like "Room 4.jpg" or "4.jpg" shows as "Room 4".</small>

                {editingFolders.length > 0 && (
                  <small className="folder-existing">Use the same folder name as an uploaded folder to add more photos to it.</small>
                )}

                {uploadGroups.map(group => (
                  <div className="folder-upload-row" key={group.key}>
                    <select value={group.kind} onChange={e => patchUploadGroup(group.key, { kind: e.target.value })}>
                      {FOLDER_KINDS.map(k => <option key={k} value={k}>{k === 'Rooms' ? 'Rooms (same type)' : k}</option>)}
                    </select>
                    {group.kind === 'Rooms' && (
                      <input placeholder="Room numbers, e.g. 1, 4, 7" value={group.rooms} onChange={e => patchUploadGroup(group.key, { rooms: e.target.value })} />
                    )}
                    {group.kind === 'Other' && (
                      <input placeholder="Folder name" value={group.custom} onChange={e => patchUploadGroup(group.key, { custom: e.target.value })} />
                    )}
                    <input type="file" accept="image/*,video/*" multiple onChange={e => patchUploadGroup(group.key, { files: Array.from(e.target.files || []) })} />
                    <span className="folder-file-count">{group.files.length} file(s)</span>
                    <button type="button" className="cancel-button" onClick={() => removeUploadGroup(group.key)}>Remove</button>
                    {group.files.length > 0 && (
                      <div className="pending-files">
                        {group.files.map((file, i) => <span key={`${file.name}-${i}`}>⏳ {file.name}{fileLabel(file.name) ? ` → ${fileLabel(file.name)}` : ''}</span>)}
                      </div>
                    )}
                  </div>
                ))}

                <div className="folder-quick-add">
                  <button type="button" className="cancel-button" onClick={() => addUploadGroup('Ground Floor')}>+ Ground Floor</button>
                  <button type="button" className="cancel-button" onClick={() => addUploadGroup('Basement')}>+ Basement</button>
                  <button type="button" className="cancel-button" onClick={() => addUploadGroup('Rooms')}>+ Rooms Group</button>
                  <button type="button" className="cancel-button" onClick={() => addUploadGroup('Other')}>+ Other Folder</button>
                </div>
              </div>

              <label className="full-field">Other Photos & Videos (no folder)
                <input
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  onChange={e => setMedia(Array.from(e.target.files || []))}
                />
                <small>{media.length} new file(s) selected.</small>
                {media.length > 0 && (
                  <div className="pending-files">
                    {media.map((file, i) => <span key={`${file.name}-${i}`}>⏳ {file.name}</span>)}
                  </div>
                )}
              </label>
            </div>

            <div className="form-actions">
              {editingProperty && (
                <button
                  type="button"
                  className="cancel-button danger-button"
                  disabled={saving}
                  onClick={() => { const p = properties.find(x => x.rowId === editingOriginalId); if (p) deleteProperty(p) }}
                >
                  Delete Property
                </button>
              )}
              <button type="button" className="cancel-button" onClick={closeForm} disabled={saving}>Cancel</button>
              <button type="submit" className="add-button" disabled={saving}>
                {saving ? 'Uploading & Saving...' : editingProperty ? 'Update Property' : 'Save Property'}
              </button>
            </div>
          </form>
        </div>
      )}

      <BottomNav
        items={[
          { label: 'Home', icon: 'home', active: activeTab === 'All Properties', onClick: () => setActiveTab('All Properties') },
          { label: 'Tours', icon: 'video', active: activeTab === 'Property Tours', onClick: () => setActiveTab('Property Tours') },
          { label: 'Add', icon: 'plus', primary: true, onClick: openAddForm },
          { label: 'Settings', icon: 'settings', active: activeTab === 'Company Settings', onClick: () => setActiveTab('Company Settings') }
        ]}
        moreItems={[
          ...(canManageAdmins ? [{ label: 'Manage Admins', onClick: () => setActiveTab('Manage Admins') }, { label: 'Activity', onClick: () => setActiveTab('Activity') }] : []),
          ...(isSuperAdmin ? [{ label: 'Manage Companies', onClick: () => setActiveTab('Manage Companies') }] : []),
          { label: 'Status' + (waitingChats ? ' (' + waitingChats + ')' : ''), onClick: () => setActiveTab('Status') },
          { label: 'Copy Public Link', onClick: sharePublicLink },
          { label: 'Logout', onClick: logout, danger: true }
        ]}
        moreActive={activeTab === 'Manage Admins' || activeTab === 'Activity' || activeTab === 'Manage Companies'}
      />
      {detailsModal}
      {previewModal}
{statusViewer}
{inboxPanel}
    </div>
  )
}

export default App
