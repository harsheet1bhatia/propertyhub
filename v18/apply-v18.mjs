// PropertyHub v18: image sizes + quality + lazy loading
//  - listing cards: w_500 (already so)   - detail page photos: w_1000   - quality: q_auto:eco
//  - every <img> gets loading="lazy"
// Chalao (project root se):   node v18/apply-v18.mjs
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const appPath = path.join(root, 'src', 'App.jsx')
const prevPath = path.join(root, 'src', 'ImagePreview.jsx')
const fail = (msg) => { console.error('\n[X] ' + msg + '\n    Kuch bhi change nahi kiya gaya. Ye message mujhe bhej do.\n'); process.exit(1) }
if (!fs.existsSync(appPath) || !fs.existsSync(prevPath)) fail('src/App.jsx ya src/ImagePreview.jsx nahi mili. Command project ke root folder se chalao.')

const read = (p) => { const raw = fs.readFileSync(p, 'utf8'); return { raw, crlf: raw.includes('\r\n'), text: raw.replace(/\r\n/g, '\n') } }
const app = read(appPath)
const prev = read(prevPath)
if (app.text.includes('f_auto,q_auto:eco,w_${width}')) fail('v18 pehle hi apply ho chuka hai.')

function once(file, find, replacement, label) {
  const parts = file.text.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  file.text = parts.join(replacement)
}
function times(file, find, replacement, count, label) {
  const parts = file.text.split(find)
  if (parts.length !== count + 1) fail(label + ': ' + (parts.length - 1) + ' baar mila (' + count + ' hona chahiye).')
  file.text = parts.join(replacement)
}
function lazy(file, name) {
  const total = (file.text.match(/<img\b/g) || []).length
  let patched = 0, already = 0
  file.text = file.text.replace(/<img\b[^>]*?\/>/g, (tag) => {
    if (/\bloading=/.test(tag)) { already++; return tag }
    patched++
    return tag.replace('<img', '<img loading="lazy"')
  })
  const skipped = total - patched - already
  console.log(`${name}: ${total} img tags -> ${patched} me lazy lagaya, ${already} me pehle se tha` + (skipped ? `, ${skipped} ko script pehchan nahi payi (haath se check karna)` : ''))
}

// App.jsx: quality eco for every thumbnail; client detail photos 900 -> 1000
once(app, '/upload/f_auto,q_auto,w_${width}/', '/upload/f_auto,q_auto:eco,w_${width}/', 'thumb quality')
once(app, 'thumb(item.url, 900)', 'thumb(item.url, 1000)', 'client detail photo width')
lazy(app, 'App.jsx')

// ImagePreview.jsx (full-screen detail viewer): w_1000 + eco
once(prev, '/upload/f_auto,q_auto,w_${w}/', '/upload/f_auto,q_auto:eco,w_${w}/', 'viewer quality')
times(prev, ', 1200)', ', 1000)', 2, 'viewer width')
once(prev, 'so_0,f_jpg,q_auto,w_700', 'so_0,f_jpg,q_auto:eco,w_700', 'video poster quality')
lazy(prev, 'ImagePreview.jsx')

fs.writeFileSync(appPath + '.bak-v18', app.raw)
fs.writeFileSync(prevPath + '.bak-v18', prev.raw)
fs.writeFileSync(appPath, app.crlf ? app.text.replace(/\n/g, '\r\n') : app.text)
fs.writeFileSync(prevPath, prev.crlf ? prev.text.replace(/\n/g, '\r\n') : prev.text)
console.log('\n[OK] v18 apply ho gaya. Ab git add . / git commit / git push\n')
