// PropertyHub v11
//  1) Android: extra "Share all together" button (photos + videos in ONE share, 1 tap)
//  2) Property Tours (admin): Mute all / Trim a video / Undo edit  (no re-upload, original stays safe)
// Chalao (project root se):   node v11/apply-v11.mjs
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
if (src.includes('./videoEdit')) fail('v11 pehle hi apply ho chuka hai.')
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}

/* ---------- 1) Android: share everything together ---------- */
once('const handleShare = async (withText = false) => {', 'const handleShare = async (withText = false, together = false) => {', 'handleShare sig')
once('const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice)', 'const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice, together)', 'handleShare batches')
once('{canShare && (',
  '{canShare && isAndroidDevice() && allReady && plan.batches.length > 1 && (\n              <button className="cancel-button" onClick={() => handleShare(false, true)} disabled={busy}>↗ Share all together</button>\n            )}\n            {canShare && (', 'share together button')

/* ---------- 2) Property tour video editing ---------- */
once("import { useTabBrand } from './tabBrand'", "import { useTabBrand } from './tabBrand'\nimport { getEditState, isEdited, buildEditedUrl, prewarm } from './videoEdit'", 'import videoEdit')
once('function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, uploading }) {', 'function PropertyToursPanel({ tours, isAdmin, onUpload, onDelete, onRename, onEditVideos, uploading }) {', 'panel props')

once("  const [tourSort, setTourSort] = useState('newest')",
`  const [tourSort, setTourSort] = useState('newest')
  // ----- light video editing (mute / trim) -----
  const [trimKey, setTrimKey] = useState(null)
  const [trimForm, setTrimForm] = useState({ start: '', end: '' })
  const [editBusy, setEditBusy] = useState(false)
  const allMuted = tour => (tour.media_urls || []).length > 0 && (tour.media_urls || []).every(u => getEditState(u).mute)
  const saveUrls = async (tour, urls, silent = false) => {
    setEditBusy(true)
    const ok = await onEditVideos(tour, urls, silent)
    setEditBusy(false)
    if (ok) tourFilesRef.current = {}
    return ok
  }
  const setMuteForTour = (tour, mute) => saveUrls(tour, (tour.media_urls || []).map(u => buildEditedUrl(u, { mute })))
  const muteAllTours = async (mute) => {
    if (!window.confirm((mute ? 'Mute the sound of ALL videos in ALL property tours?' : 'Bring back the sound in ALL property tour videos?') + ' The original videos stay safe, you can undo any time.')) return
    let changed = 0
    for (const tour of tours) {
      const urls = (tour.media_urls || []).map(u => buildEditedUrl(u, { mute }))
      if (urls.some((u, i) => u !== tour.media_urls[i])) { if (await saveUrls(tour, urls, true)) changed++ }
    }
    alert(changed + ' tour(s) updated.')
  }
  const saveTrim = async (tour, index) => {
    const s = parseFloat(trimForm.start) || 0
    const e = parseFloat(trimForm.end) || 0
    if (e && e <= s) return alert('End second must be bigger than start second.')
    const ok = await saveUrls(tour, tour.media_urls.map((u, i) => i === index ? buildEditedUrl(u, { start: trimForm.start, end: trimForm.end }) : u))
    if (ok) setTrimKey(null)
  }`, 'edit state')

once('onClick={() => { setTourSearch(\'\'); setTourSort(\'newest\') }}>Reset</button>',
  'onClick={() => { setTourSearch(\'\'); setTourSort(\'newest\') }}>Reset</button>\n' +
  '        {isAdmin && onEditVideos && tours.length > 0 && <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteAllTours(true)}>🔇 Mute ALL tour videos</button>}\n' +
  '        {isAdmin && onEditVideos && tours.length > 0 && <button type="button" className="cancel-button" disabled={editBusy} onClick={() => muteAllTours(false)}>🔊 Unmute ALL</button>}', 'bulk mute buttons')

once('<video src={url} controls playsInline preload="metadata" />',
`<video src={url} controls playsInline preload="metadata" />
              {isAdmin && onEditVideos && (() => {
                const st = getEditState(url)
                const k = \`\${tour.id}-\${index}\`
                return (
                  <div className="video-edit-row">
                    {st.mute && <span className="video-edit-badge">🔇 Muted</span>}
                    {(st.start !== '' || st.end !== '') && <span className="video-edit-badge">✂ {st.start || 0}s – {st.end ? st.end + 's' : 'end'}</span>}
                    <button type="button" className="cancel-button" disabled={editBusy} onClick={() => { setTrimKey(trimKey === k ? null : k); setTrimForm({ start: st.start, end: st.end }) }}>✂ Trim</button>
                    {isEdited(url) && <button type="button" className="cancel-button" disabled={editBusy} onClick={() => saveUrls(tour, tour.media_urls.map((u, i) => i === index ? buildEditedUrl(u, { reset: true }) : u))}>↩ Undo edit</button>}
                    {trimKey === k && (
                      <div className="video-trim-form">
                        <input type="number" min="0" step="0.1" placeholder="Start (sec)" value={trimForm.start} onChange={e => setTrimForm(p => ({ ...p, start: e.target.value }))} />
                        <input type="number" min="0" step="0.1" placeholder="End (sec)" value={trimForm.end} onChange={e => setTrimForm(p => ({ ...p, end: e.target.value }))} />
                        <button type="button" className="add-button" disabled={editBusy} onClick={() => saveTrim(tour, index)}>{editBusy ? 'Saving…' : 'Save trim'}</button>
                        <button type="button" className="cancel-button" onClick={() => setTrimKey(null)}>Cancel</button>
                      </div>
                    )}
                  </div>
                )
              })()}`, 'video edit row')

once('{isAdmin && <button className="tour-delete-button" type="button" onClick={() => onDelete(tour)}>Delete Tour</button>}',
  "{isAdmin && onEditVideos && (tour.media_urls || []).length > 0 && <button className=\"tour-delete-button\" style={{ color: 'var(--acc-deep)', marginRight: 18 }} type=\"button\" disabled={editBusy} onClick={() => setMuteForTour(tour, !allMuted(tour))}>{allMuted(tour) ? '🔊 Unmute all' : '🔇 Mute all'}</button>}\n          {isAdmin && <button className=\"tour-delete-button\" type=\"button\" onClick={() => onDelete(tour)}>Delete Tour</button>}", 'tour mute button')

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

/* ---------- write ---------- */
for (const f of ['fastShare.js', 'videoEdit.js']) {
  const target = path.join(root, 'src', f)
  if (fs.existsSync(target) && !fs.existsSync(target + '.bak-v11')) fs.copyFileSync(target, target + '.bak-v11')
  fs.copyFileSync(path.join(here, 'src', f), target)
}
fs.writeFileSync(appPath + '.bak-v11', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v11 ADDITIONS')) fs.writeFileSync(cssPath, css + `
/* ================= v11 ADDITIONS — tour video edit ================= */
.app .video-edit-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 9px; }
.app .video-edit-row .cancel-button { padding: 8px 14px; font-size: 12px; }
.app .video-edit-badge { padding: 4px 10px; border-radius: 999px; background: var(--acc-soft); color: var(--acc-deep); border: 1px solid var(--acc-line); font-size: 12px; font-weight: 700; }
.app .video-trim-form { flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: #faf5ea; }
.app .video-trim-form input { width: 120px; padding: 9px 10px; font-size: 14px; }
`)
console.log('\n[OK] v11 apply ho gaya. Ab git add . / git commit / git push\n')
