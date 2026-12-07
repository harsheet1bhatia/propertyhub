// PropertyHub v9
//  - "Copy Map Link" on every property card (+ in details). "Open Map" stays.
//  - Download: iPhone = no download button (use Share), Android = separate files (no zip), Laptop = ZIP
//  - Android share fix: files always get a real image/video type + empty files are rejected,
//    plus an extra "Share with text" button on Android.
// Chalao (project root se):   node v9/apply-v9.mjs     (agar folder ka naam v9 hai)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = process.cwd()
const appPath = path.join(root, 'src', 'App.jsx')
const fail = (msg) => { console.error('\n[X] ' + msg + '\n    Kuch bhi change nahi kiya gaya. Ye message mujhe bhej do.\n'); process.exit(1) }
if (!fs.existsSync(appPath)) fail('src/App.jsx nahi mili. Command project ke root folder se chalao.')
const rawApp = fs.readFileSync(appPath, 'utf8')
const crlf = rawApp.includes('\r\n')
let src = rawApp.replace(/\r\n/g, '\n')
if (src.includes('copyMapLink')) fail('v9 pehle hi apply ho chuka hai.')
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}

once('/* ---------- Photo folders (Ground / Basement / Rooms ...) ----------',
`async function copyMapLink(property) {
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

/* ---------- Photo folders (Ground / Basement / Rooms ...) ----------`, 'helpers')

// 1. Copy Map Link on every card + in details
once('<button className="cancel-button" onClick={() => copyPropertyText(view)}>Copy Details</button>',
  '<button className="cancel-button" onClick={() => copyPropertyText(view)}>Copy Details</button>\n          <button className="cancel-button" onClick={() => copyMapLink(property)}>Copy Map Link</button>', 'card map button')
once('{property.map && <a className="action-link" href={property.map} target="_blank" rel="noreferrer">Open Map ↗</a>}',
  '{property.map && <button className="cancel-button" onClick={() => copyMapLink(property)}>Copy Map Link</button>}\n\n          {property.map && <a className="action-link" href={property.map} target="_blank" rel="noreferrer">Open Map ↗</a>}', 'details map button')

// 2. Download rules per device
once("const r = await downloadItems(actionItems, property.id, currentFolder?.title || '', setNotice, () => setPreparedTick(n => n + 1))",
  "const r = await downloadItems(actionItems, property.id, currentFolder?.title || '', setNotice, () => setPreparedTick(n => n + 1), isAndroidDevice() ? 'files' : 'zip')", 'download mode')
once("<button className=\"add-button\" onClick={handleDownload} disabled={busy}>⬇ Download {countLabel}{actionItems.length > 1 ? ' · ZIP' : ''}</button>",
  "{!onIOSDevice && <button className=\"add-button\" onClick={handleDownload} disabled={busy}>⬇ {(!isAndroidDevice() && actionItems.length > 1) ? 'Download ZIP' : 'Download'} {countLabel}</button>}", 'download button')

// 3. Android share: optional "with text" button
once('const runShare = async (files) => {', 'const runShare = async (files, withText = false) => {', 'runShare sig')
once('await navigator.share(onIOSDevice ? { files, ...shareInfo(shareProp) } : { files })', 'await navigator.share(onIOSDevice || withText ? { files, ...shareInfo(shareProp) } : { files })', 'runShare call')
once('const handleShare = async () => {', 'const handleShare = async (withText = false) => {', 'handleShare sig')
once('const sent = await runShare(files)', 'const sent = await runShare(files, withText)', 'runShare use')
once('onClick={handleShare} disabled={busy}>', 'onClick={() => handleShare(false)} disabled={busy}>', 'share button')
once('{canShare && (', '{canShare && isAndroidDevice() && allReady && (\n              <button className="cancel-button" onClick={() => handleShare(true)} disabled={busy}>↗ Share with text</button>\n            )}\n            {canShare && (', 'share with text button')

const target = path.join(root, 'src', 'fastShare.js')
if (fs.existsSync(target) && !fs.existsSync(target + '.bak-v9')) fs.copyFileSync(target, target + '.bak-v9')
fs.copyFileSync(path.join(here, 'src', 'fastShare.js'), target)
fs.writeFileSync(appPath + '.bak-v9', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
console.log('\n[OK] v9 apply ho gaya. Ab git add . / git commit / git push\n')
