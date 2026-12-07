// PropertyHub v10: Android share fix (photos and videos are shared separately, one video at a time)
// Chalao (project root se):   node v10/apply-v10.mjs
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
if (src.includes('shareDebug')) fail('v10 pehle hi apply ho chuka hai.')
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}

// remove the useless "Share with text" button (WhatsApp drops the files when text is added)
once('{canShare && isAndroidDevice() && allReady && (\n              <button className="cancel-button" onClick={() => handleShare(true)} disabled={busy}>↗ Share with text</button>\n            )}\n            {canShare && (', '{canShare && (', 'remove share-with-text')

// small "Last share" line so a failing file can be identified (type + size)
once('const [textPending, setTextPending] = useState(false)', 'const [textPending, setTextPending] = useState(false)\n  const [shareDebug, setShareDebug] = useState(\'\')', 'debug state')
once('const sent = await runShare(files, withText)', "setShareDebug(files.map(f => (f.type.split('/')[1] || '?') + ' ' + (f.size / 1048576).toFixed(1) + 'MB').join(', '))\n      const sent = await runShare(files, withText)", 'debug set')
once('{notice && <p className="detail-line" role="status">{notice}</p>}', '{notice && <p className="detail-line" role="status">{notice}</p>}\n        {shareDebug && <p className="detail-line" style={{ fontSize: 12, opacity: 0.7 }}>Last share: {shareDebug}</p>}', 'debug show')

const target = path.join(root, 'src', 'fastShare.js')
if (fs.existsSync(target) && !fs.existsSync(target + '.bak-v10')) fs.copyFileSync(target, target + '.bak-v10')
fs.copyFileSync(path.join(here, 'src', 'fastShare.js'), target)
fs.writeFileSync(appPath + '.bak-v10', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
console.log('\n[OK] v10 apply ho gaya. Ab git add . / git commit / git push\n')
