// PropertyHub v15: Status upgrade (video, many files at once, swipe to close, viewers, replies) + notification bell
// Pehle Supabase me status-setup-v15.sql chalao (v14 wala status-setup.sql pehle chal chuka hona chahiye), phir:
//   node v15/apply-v15.mjs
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
if (src.includes('InboxPanel')) fail('v15 pehle hi apply ho chuka hai.')
if (!src.includes('StatusLogo')) fail('Pehle v14 (Status) apply hona chahiye. node v14/apply-v14.mjs chalao.')
const part = (name) => fs.readFileSync(path.join(here, 'parts', name), 'utf8').replace(/\r\n/g, '\n')
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}
function times(find, replacement, count, label) {
  const parts = src.split(find)
  if (parts.length !== count + 1) fail(label + ': ' + (parts.length - 1) + ' baar mila (' + count + ' hona chahiye).')
  src = parts.join(replacement)
}
function between(startMarker, endMarker, replacement, label) {
  const s = src.indexOf(startMarker)
  if (s === -1 || src.indexOf(startMarker, s + 1) !== -1) fail(label + ': start marker 1 baar nahi mila.')
  const e = src.indexOf(endMarker, s + startMarker.length)
  if (e === -1) fail(label + ': end marker nahi mila.')
  src = src.slice(0, s) + replacement + src.slice(e)
}

// 1) components (viewer with video / swipe / reply, inbox, manager)
between('/* ---------- Status (WhatsApp-style, 24 hours) ---------- */', 'function UnitChips(', part('status-components.jsx'), 'components')

// 2) new state
once('const [statusView, setStatusView] = useState(null)',
`const [statusView, setStatusView] = useState(null)
  const [statusViews, setStatusViews] = useState({})
  const [adminReplies, setAdminReplies] = useState([])
  const [notices, setNotices] = useState([])
  const [myMessages, setMyMessages] = useState([])
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inboxSeen, setInboxSeen] = useState(() => {
    try { return JSON.parse(window.localStorage.getItem('ph_inbox_seen') || '{}') } catch { return {} }
  })`, 'state')

// 3) loading + seen + unread
between('/* ---------- Status updates (24 hours) ---------- */', '/* ---------- Load properties for the active company ---------- */', part('app-effect.txt'), 'status effect')

// 4) handlers
between('const postStatus = async ({ kind, text, color, file }) => {', 'const renamePropertyTour = async (tour, { propertyNumber, sector }) => {', part('app-handlers.txt'), 'status handlers')

// 5) viewer + inbox elements
between('const statusViewer = statusView && liveStatuses.length > 0 && (', 'const pagination = (', part('app-viewer.txt'), 'viewer element')
times('{statusViewer}', '{statusViewer}\n{inboxPanel}', 2, 'render inbox')

// 6) bell in the public header (appears next to "Share All Properties")
times('<button type="button" className="client-share-button client-share-all-button" onClick={() => shareClientLink(null)}>Share All Properties</button>',
  '<button type="button" className="inbox-bell" onClick={openInbox} aria-label="Notifications and messages">🔔{inboxCount > 0 && <b>{inboxCount > 9 ? \'9+\' : inboxCount}</b>}</button>\n                <button type="button" className="client-share-button client-share-all-button" onClick={() => shareClientLink(null)}>Share All Properties</button>', 2, 'bell')

// 7) admin panel props
between('<StatusManager accent={', "\n          ) : activeTab === 'Property Tours' ? (",
  "<StatusManager accent={statusCompany?.theme_color || '#176b42'} statuses={liveStatuses} views={statusViews} notices={notices} replies={adminReplies} posting={statusPosting} onPost={postStatus} onDelete={deleteStatus} onPreview={(i) => setStatusView({ start: i })} onSendNotice={sendNotice} onDeleteNotice={deleteNotice} onAdminReply={adminSendReply} onRefresh={() => setRefreshTick(t => t + 1)} />", 'status panel')

fs.writeFileSync(appPath + '.bak-v15', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v15 ADDITIONS')) fs.writeFileSync(cssPath, css + '\n' + part('v15.css'))
console.log('\n[OK] v15 apply ho gaya. Ab git add . / git commit / git push\n')
