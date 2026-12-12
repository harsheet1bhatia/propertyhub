// PropertyHub v16: Status page in admin gets 3 tabs (Status / Messages / Send Notification) + waiting-reply badge
// Chalao (project root se):   node v16/apply-v16.mjs      (v15 pehle apply hona chahiye)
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
if (src.includes('waitingChats')) fail('v16 pehle hi apply ho chuka hai.')
if (!src.includes('function InboxPanel')) fail('Pehle v15 apply hona chahiye. node v15/apply-v15.mjs chalao.')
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

between('function StatusManager(', 'function UnitChips(', part('status-manager.jsx') + '\n', 'status manager')

// how many viewers are waiting for your reply -> badge on the Status menu
once('const statusCompany = isPublic ?',
`const waitingChats = (() => {
    const last = new Map()
    adminReplies.forEach(r => last.set(r.viewer_key, r))
    let n = 0
    last.forEach(r => { if (!r.from_admin) n++ })
    return n
  })()
  const statusCompany = isPublic ?`, 'waiting count')
once('\n            {item}\n          </button>', "\n            {item}{item === 'Status' && waitingChats > 0 && <b className=\"nav-badge\">{waitingChats}</b>}\n          </button>", 'sidebar badge')
once("{ label: 'Status', onClick: () => setActiveTab('Status') },", "{ label: 'Status' + (waitingChats ? ' (' + waitingChats + ')' : ''), onClick: () => setActiveTab('Status') },", 'mobile menu badge')

fs.writeFileSync(appPath + '.bak-v16', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v16 ADDITIONS')) fs.writeFileSync(cssPath, css + '\n' + part('v16.css'))
console.log('\n[OK] v16 apply ho gaya. Ab git add . / git commit / git push\n')
