// PropertyHub v17
//  - chat: one photo per message (viewer and admin)
//  - read receipts: ✓ sent, ✓✓ blue = seen (both sides)
//  - unread badge disappears once you open / read the chat
//  - admin can edit and delete notifications
// Pehle Supabase me status-setup-v17.sql chalao, phir:   node v17/apply-v17.mjs     (v16 pehle apply hona chahiye)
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
if (src.includes('MsgTick')) fail('v17 pehle hi apply ho chuka hai.')
if (!src.includes('waitingChats')) fail('Pehle v16 apply hona chahiye. node v16/apply-v16.mjs chalao.')
const part = (name) => fs.readFileSync(path.join(here, 'parts', name), 'utf8').replace(/\r\n/g, '\n')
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

between('function StatusViewer(', 'function UnitChips(', part('components17.jsx'), 'components')
between('const adminSendReply = async (conv, message) => {', 'const renamePropertyTour = async (tour, { propertyNumber, sector }) => {', part('app-handlers.txt'), 'handlers')
between('const statusViewer = statusView && liveStatuses.length > 0 && (', 'const pagination = (', part('app-viewer.txt'), 'viewer elements')
once('const unreadMessages = myMessages.filter(m => m.from_admin && new Date(m.created_at).getTime() > (inboxSeen.msg || 0)).length',
  'const unreadMessages = myMessages.filter(m => m.from_admin && !m.read_at).length', 'viewer unread')
between('const waitingChats = (() => {', 'const statusCompany = isPublic ?', 'const waitingChats = adminReplies.filter(r => !r.from_admin && !r.read_at).length\n  ', 'admin unread')
between('<StatusManager accent={', "\n          ) : activeTab === 'Property Tours' ? (",
  "<StatusManager accent={statusCompany?.theme_color || '#176b42'} statuses={liveStatuses} views={statusViews} notices={notices} replies={adminReplies} posting={statusPosting} onPost={postStatus} onDelete={deleteStatus} onPreview={(i) => setStatusView({ start: i })} onSendNotice={sendNotice} onDeleteNotice={deleteNotice} onEditNotice={editNotice} onAdminReply={adminSendReply} onMarkRead={markAdminRead} onRefresh={() => setRefreshTick(t => t + 1)} />", 'status panel')

fs.writeFileSync(appPath + '.bak-v17', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v17 ADDITIONS')) fs.writeFileSync(cssPath, css + '\n' + part('v17.css'))
console.log('\n[OK] v17 apply ho gaya. Ab git add . / git commit / git push\n')
