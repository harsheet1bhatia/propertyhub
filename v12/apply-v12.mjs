// PropertyHub v12
//  - Android: extra "Share all together" button
//  - Property Tours (admin): ONE button "Mute ALL tour videos" (asks Yes/No, then saves). No trim, no undo, no unmute.
// Chalao (project root se):   node v12/apply-v12.mjs     (v11 chalaya ho ya na chalaya ho, dono me chalega)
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
if (src.includes('muteAllTours()')) fail('v12 pehle hi apply ho chuka hai.')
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

const MUTE_BLOCK = `  // ----- mute all tour videos (one button) -----
  const [editBusy, setEditBusy] = useState(false)
  const muteAllTours = async () => {
    if (!window.confirm('Mute the sound of ALL videos in ALL property tours? Continue?')) return
    setEditBusy(true)
    let changed = 0
    for (const tour of tours) {
      const urls = (tour.media_urls || []).map(u => buildEditedUrl(u, { mute: true }))
      if (urls.some((u, i) => u !== tour.media_urls[i]) && await onEditVideos(tour, urls, true)) changed++
    }
    setEditBusy(false)
    tourFilesRef.current = {}
    alert(changed ? changed + ' tour(s) muted and saved.' : 'All tour videos are already muted.')
  }
`
const MUTE_BUTTON = '        {isAdmin && onEditVideos && tours.length > 0 && <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteAllTours()}>🔇 Mute ALL tour videos</button>}'

if (src.includes('./videoEdit')) {
  /* ---- v11 is already applied: cut it down to the single Mute button ---- */
  once("import { getEditState, isEdited, buildEditedUrl, prewarm } from './videoEdit'", "import { buildEditedUrl, prewarm } from './videoEdit'", 'v11 import')
  between('  // ----- light video editing (mute / trim) -----', '  const filteredTours = useMemo(', MUTE_BLOCK, 'v11 state')
  once('onClick={() => muteAllTours(true)}>🔇 Mute ALL tour videos</button>}', 'onClick={() => muteAllTours()}>🔇 Mute ALL tour videos</button>}', 'v11 mute button')
  once('\n        {isAdmin && onEditVideos && tours.length > 0 && <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteAllTours(false)}>🔊 Unmute ALL</button>}', '', 'v11 unmute button')
  between('\n              {isAdmin && onEditVideos && (() => {', '\n              <div className="property-tour-actions">', '', 'v11 trim row')
  between('{isAdmin && onEditVideos && (tour.media_urls || []).length > 0 && <button className="tour-delete-button"', '{isAdmin && <button className="tour-delete-button" type="button" onClick={() => onDelete(tour)}>Delete Tour</button>}', '', 'v11 tour mute button')
} else {
  /* ---- fresh install ---- */
  once('const handleShare = async (withText = false) => {', 'const handleShare = async (withText = false, together = false) => {', 'handleShare sig')
  once('const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice)', 'const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice, together)', 'handleShare batches')
  once('{canShare && (',
    '{canShare && isAndroidDevice() && allReady && plan.batches.length > 1 && (\n              <button className="cancel-button" onClick={() => handleShare(false, true)} disabled={busy}>↗ Share all together</button>\n            )}\n            {canShare && (', 'share together button')
  once("import { useTabBrand } from './tabBrand'", "import { useTabBrand } from './tabBrand'\nimport { buildEditedUrl, prewarm } from './videoEdit'", 'import videoEdit')
  once('function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, uploading }) {', 'function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, onEditVideos, uploading }) {', 'panel props')
  once("  const [tourSort, setTourSort] = useState('newest')", "  const [tourSort, setTourSort] = useState('newest')\n" + MUTE_BLOCK.replace(/\n$/, ''), 'mute state')
  once("onClick={() => { setTourSearch(''); setTourSort('newest') }}>Reset</button>", "onClick={() => { setTourSearch(''); setTourSort('newest') }}>Reset</button>\n" + MUTE_BUTTON, 'mute button')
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
  if (fs.existsSync(target) && !fs.existsSync(target + '.bak-v12')) fs.copyFileSync(target, target + '.bak-v12')
  fs.copyFileSync(path.join(here, 'src', f), target)
}
fs.writeFileSync(appPath + '.bak-v12', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
console.log('\n[OK] v12 apply ho gaya. Ab git add . / git commit / git push\n')
