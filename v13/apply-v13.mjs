// PropertyHub v13
//  - Property Tours (admin): a "Mute this video" button under EACH video (Yes/No question, then saved).
//    Muted videos show "Muted". No trim, no undo, no unmute, no mute-all.
//  - Android: extra "Share all together" button
// Chalao (project root se):   node v13/apply-v13.mjs     (v11 / v12 chalaya ho ya na chalaya ho, sab me chalega)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = process.cwd()
const appPath = path.join(root, 'src', 'App.jsx')
const cssPath = path.join(root, 'src', 'App.css')
const fail = (msg) => { console.error('\n[X] ' + msg + '\n    Kuch bhi change nahi kiya gaya. Ye message mujhe bhej do.\n'); process.exit(1) }
if (!fs.existsSync(appPath) || !fs.existsSync(cssPath)) fail('src/App.jsx ya src/App.css nahi mili. Command project ke root folder se chalao.')
const rawApp = fs.readFileSync(appPath, 'utf8')
const crlf = rawApp.includes('\r\n')
let src = rawApp.replace(/\r\n/g, '\n')
if (src.includes('muteVideo')) fail('v13 pehle hi apply ho chuka hai.')
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}
function between(startMarker, endMarker, replacement, label) {
  const s = src.indexOf(startMarker)
  if (s === -1 || src.indexOf(startMarker, s + 1) !== -1) fail(label + ': start marker 1 baar nahi mila.')
  const e = src.indexOf(endMarker, s + startMarker.length)
  if (e === -1) fail(label + ': end marker nahi mila.')
  src = src.slice(0, s) + replacement + src.slice(e)
}

const STATE_BLOCK = `  // ----- mute one video (button under each video) -----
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
`
const VIDEO_LINE = '<video src={url} controls playsInline preload="metadata" />'
const ROW = `
              {isAdmin && onEditVideos && (
                <div className="video-edit-row">
                  {getEditState(url).mute
                    ? <span className="video-edit-badge">🔇 Muted</span>
                    : <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteVideo(tour, index)}>🔇 Mute this video</button>}
                </div>
              )}`
const IMPORT = "import { getEditState, buildEditedUrl, prewarm } from './videoEdit'"

if (src.includes('./videoEdit')) {
  /* ---- v11 or v12 is already applied: clean it up ---- */
  src = src.replace(/import \{[^}]*\} from '\.\/videoEdit'/, IMPORT)
  const startMarker = src.includes('  // ----- light video editing (mute / trim) -----') ? '  // ----- light video editing (mute / trim) -----' : '  // ----- mute all tour videos (one button) -----'
  between(startMarker, '  const filteredTours = useMemo(', STATE_BLOCK, 'old edit state')
  src = src.replace(/\n        \{isAdmin && onEditVideos && tours\.length > 0 && <button[^\n]*/g, '')
  if (src.includes('\n              {isAdmin && onEditVideos && (() => {')) between('\n              {isAdmin && onEditVideos && (() => {', '\n              <div className="property-tour-actions">', '', 'old trim row')
  if (src.includes('{isAdmin && onEditVideos && (tour.media_urls || []).length > 0 && <button className="tour-delete-button"')) between('{isAdmin && onEditVideos && (tour.media_urls || []).length > 0 && <button className="tour-delete-button"', '{isAdmin && <button className="tour-delete-button" type="button" onClick={() => onDelete(tour)}>Delete Tour</button>}', '', 'old tour mute button')
  once(VIDEO_LINE, VIDEO_LINE + ROW, 'mute row')
} else {
  /* ---- fresh install ---- */
  once('const handleShare = async (withText = false) => {', 'const handleShare = async (withText = false, together = false) => {', 'handleShare sig')
  once('const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice)', 'const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice, together)', 'handleShare batches')
  once('{canShare && (',
    '{canShare && isAndroidDevice() && allReady && plan.batches.length > 1 && (\n              <button className="cancel-button" onClick={() => handleShare(false, true)} disabled={busy}>↗ Share all together</button>\n            )}\n            {canShare && (', 'share together button')
  once("import { useTabBrand } from './tabBrand'", "import { useTabBrand } from './tabBrand'\n" + IMPORT, 'import videoEdit')
  once('function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, uploading }) {', 'function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, onEditVideos, uploading }) {', 'panel props')
  once("  const [tourSort, setTourSort] = useState('newest')", "  const [tourSort, setTourSort] = useState('newest')\n" + STATE_BLOCK.replace(/\n$/, ''), 'mute state')
  once(VIDEO_LINE, VIDEO_LINE + ROW, 'mute row')
  once('const renamePropertyTour = async (tour, { propertyNumber, sector }) => {',
`const editTourVideos = async (tour, mediaUrls, silent = false) => {
    if (!isAdmin) return false
    const { data, error } = await supabase.from('property_tours').update({ media_urls: mediaUrls }).eq('id', tour.id).select('*').single()
    if (error) { alert('Could not save the video edit: ' + error.message); return false }
    setPropertyTours(prev => prev.map(item => item.id === tour.id ? data : item))
    if (!silent) mediaUrls.forEach(prewarm)
    announceChange(liveSlug)
    return true
  }

  const renamePropertyTour = async (tour, { propertyNumber, sector }) => {`, 'editTourVideos')
  once('onRename={renamePropertyTour} uploading={tourUploading} />', 'onRename={renamePropertyTour} onEditVideos={editTourVideos} uploading={tourUploading} />', 'pass prop')
}

for (const f of ['fastShare.js', 'videoEdit.js']) {
  const target = path.join(root, 'src', f)
  if (fs.existsSync(target) && !fs.existsSync(target + '.bak-v13')) fs.copyFileSync(target, target + '.bak-v13')
  fs.copyFileSync(path.join(here, 'src', f), target)
}
fs.writeFileSync(appPath + '.bak-v13', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('.video-edit-row')) fs.writeFileSync(cssPath, css + `
/* ================= v13 ADDITIONS — mute button under tour videos ================= */
.app .video-edit-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 9px; }
.app .video-edit-row .cancel-button { padding: 8px 14px; font-size: 12px; }
.app .video-edit-badge { padding: 4px 10px; border-radius: 999px; background: var(--acc-soft); color: var(--acc-deep); border: 1px solid var(--acc-line); font-size: 12px; font-weight: 700; }
`)
console.log('\n[OK] v13 apply ho gaya. Ab git add . / git commit / git push\n')
