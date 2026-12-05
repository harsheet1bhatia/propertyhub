// Auto backup: every save / delete is sent to a Google Apps Script web app, which
//  - adds / updates a row in a Google Sheet (property no, sector, location, caretaker, phone, rent ...)
//  - copies the photos & videos into Google Drive folders (Company / Property / Folder)
// Set VITE_BACKUP_URL and VITE_BACKUP_KEY in .env (and in Vercel). Without them nothing happens.
const URL_ = import.meta.env.VITE_BACKUP_URL
const KEY = import.meta.env.VITE_BACKUP_KEY || ''

export function toBackupPayload(p) {
  const meta = new Map()
  ;(p.media_sections || []).forEach(s => (s.items || []).forEach(i => meta.set(i.url, { folder: s.title, label: i.label || '' })))
  return {
    id: p.id, sector: p.sector, location: p.location,
    units: p.units && p.units.length ? p.units : [{ type: p.type, rent: p.rent }],
    caretaker: p.caretaker, phone: p.phone, map: p.map, details: p.details,
    media: (p.media_urls || []).map(url => ({ url, folder: meta.get(url)?.folder || 'Other Photos & Videos', label: meta.get(url)?.label || '' }))
  }
}

export function backupProperty({ action, company, admin, property, properties }) {
  if (!URL_) return
  try {
    const body = JSON.stringify({ key: KEY, action, company, admin, properties: properties || [property], sentAt: new Date().toISOString() })
    fetch(URL_, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, keepalive: body.length < 60000 }).catch(() => {})
  } catch { /* backup must never break the app */ }
}
