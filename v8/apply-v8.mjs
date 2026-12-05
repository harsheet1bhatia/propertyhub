// PropertyHub v8
//  1) is folder ko apne project ke root me rakho (src/ aur parts/ folder isi folder ke andar hain)
//  2) project root se chalao:   node apply-v8.mjs
// Agar koi marker match nahi hua to KUCH BHI change nahi hota.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = process.cwd()
const appPath = path.join(root, 'src', 'App.jsx')
const cssPath = path.join(root, 'src', 'App.css')
const fail = (msg) => { console.error('\n[X] ' + msg + '\n    Kuch bhi change nahi kiya gaya. Ye message mujhe bhej do.\n'); process.exit(1) }

if (!fs.existsSync(appPath)) fail('src/App.jsx nahi mili. Command project ke root folder se chalao.')
if (!fs.existsSync(cssPath)) fail('src/App.css nahi mili.')
const rawApp = fs.readFileSync(appPath, 'utf8')
const crlf = rawApp.includes('\r\n')
let src = rawApp.replace(/\r\n/g, '\n')
if (src.includes('./ImagePreview')) fail('v8 pehle hi apply ho chuka hai.')
const part = (name) => fs.readFileSync(path.join(here, 'parts', name), 'utf8').replace(/\r\n/g, '\n')

function between(startMarker, endMarker, replacement, label) {
  const s = src.indexOf(startMarker)
  if (s === -1 || src.indexOf(startMarker, s + 1) !== -1) fail(label + ': start marker 1 baar nahi mila.')
  const e = src.indexOf(endMarker, s)
  if (e === -1) fail(label + ': end marker nahi mila.')
  src = src.slice(0, s) + replacement + src.slice(e)
}
function once(find, replacement, label) {
  const parts = src.split(find)
  if (parts.length !== 2) fail(label + ': ' + (parts.length - 1) + ' baar mila (1 hona chahiye).')
  src = parts.join(replacement)
}

/* ---- imports ---- */
once("import { isShareReady, prepareShareItems, buildShareBatches, makeShareFile } from './fastShare'",
  "import { isShareReady, prepareShareItems, buildShareBatches, makeShareFile, downloadItems } from './fastShare'\n" +
  "import ImagePreview, { videoPoster } from './ImagePreview'\n" +
  "import { withUnit } from './unitShare'\n" +
  "import { backupProperty, toBackupPayload } from './backup'\n" +
  "import { useTabBrand } from './tabBrand'", 'imports')

/* ---- 1+2+3+4: new viewer (old ImagePreview removed), new selection, one-click download, unit chips ---- */
between('function DetailsModal({', 'function PropertyToursPanel(', part('DetailsModal.part.jsx'), 'DetailsModal')

/* ---- 4: public card with 1RK / 1BHK chooser ---- */
once('function PropertyTable(', part('PublicCard.part.jsx') + 'function PropertyTable(', 'PublicCard insert')
between('{rows.map(property => {\n          const allPhotos',
  '{!rows.length && <p className="public-empty-state">',
  "{rows.map(property => <PublicCard key={property.rowId || `${property.id}-${property.sector}-${property.location}`} property={property} onView={onView} onShareClient={onShareClient} />)}\n        ",
  'PublicCard use')

/* ---- 1: client page slider also includes videos ---- */
once('const photoList = visibleMedia.filter(item => !isVideo(item.url))', 'const photoList = visibleMedia', 'client photoList')

/* ---- 4: client link carries only the chosen type ---- */
once("const clientDebug = params.get('debug') === '1'",
  "const clientDebug = params.get('debug') === '1'\nconst clientUnit = (params.get('unit') || '').trim()", 'clientUnit')
once('function normalizeShared(row) {',
  'function normalizeShared(row) {\n  return applyClientUnit(normalizeSharedRaw(row))\n}\n' +
  'function applyClientUnit(p) {\n  return clientUnit && getUnits(p).length > 1 ? withUnit(p, clientUnit) : p\n}\n' +
  'function normalizeSharedRaw(row) {', 'normalizeShared')
once('const shareClientLink = async (propertyId = null) => {', 'const shareClientLink = async (propertyId = null, unitType = null) => {', 'shareClientLink sig')
once('&by=${encodeURIComponent(displayName)}', "&by=${encodeURIComponent(displayName)}${unitType ? '&unit=' + encodeURIComponent(unitType) : ''}", 'shareClientLink url')

/* ---- 6: property tours: newest first (default) / sector A-Z / reset ---- */
once("  const filteredTours = tours.filter(tour => `${tour.property_number || ''} ${tour.sector || ''}`.toLowerCase().includes(tourSearch.trim().toLowerCase()))",
`  const [tourSort, setTourSort] = useState('newest')
  const filteredTours = useMemo(() => {
    const q = tourSearch.trim().toLowerCase()
    const list = tours.filter(tour => \`\${tour.property_number || ''} \${tour.sector || ''}\`.toLowerCase().includes(q))
    const num = { numeric: true, sensitivity: 'base' }
    if (tourSort === 'sector') {
      return [...list].sort((a, b) => String(a.sector || '').localeCompare(String(b.sector || ''), undefined, num) || String(a.property_number || '').localeCompare(String(b.property_number || ''), undefined, num))
    }
    // newest first (if the list has no dates it keeps its saved order, which is already newest first)
    return [...list].sort((a, b) => (a.created_at && b.created_at) ? String(b.created_at).localeCompare(String(a.created_at)) : 0)
  }, [tours, tourSearch, tourSort])`, 'tour sort')
once('aria-label="Search tours by sector or property number" />',
`aria-label="Search tours by sector or property number" />
        <select value={tourSort} onChange={e => setTourSort(e.target.value)} aria-label="Sort tours">
          <option value="newest">Newly uploaded first</option>
          <option value="sector">Sector (A-Z)</option>
        </select>
        <button type="button" className="cancel-button" onClick={() => { setTourSearch(''); setTourSort('newest') }}>Reset</button>`, 'tour filter ui')
once('<div className="tour-search-wrap">', '<div className="tour-search-wrap tour-filter-row">', 'tour filter class')

/* ---- 7: company logo + name in the browser tab ---- */
once("useBrand(isPublic ? { ...(companyInfo || {}), slug: companyInfo?.slug || companySlug } : (isSuperAdmin ? null : companyInfo), isPublic ? 'viewer' : 'admin')",
  "useBrand(isPublic ? { ...(companyInfo || {}), slug: companyInfo?.slug || companySlug } : (isSuperAdmin ? null : companyInfo), isPublic ? 'viewer' : 'admin')\n" +
  "  useTabBrand(isPublic ? companyInfo : (isSuperAdmin ? companies.find(c => c.id === activeCompanyId) : companyInfo), isPublic ? '' : ' Admin')", 'tab brand')

/* ---- 5: automatic backup to Google Drive + Google Sheet ---- */
once('  const sharePublicLink = async () => {',
`  const backupCompanyName = () => ((isSuperAdmin ? companies.find(c => c.id === activeCompanyId)?.name : companyInfo?.name) || '')
  const backupAllNow = async () => {
    if (!import.meta.env.VITE_BACKUP_URL) return alert('Backup is not set up yet. Add VITE_BACKUP_URL and VITE_BACKUP_KEY (see README-v8).')
    if (!properties.length) return alert('No properties to back up.')
    if (!window.confirm('Send all ' + properties.length + ' properties to Google Drive + Google Sheet? It runs in the background and can take several minutes. You can press it again safely, files already saved are skipped.')) return
    const list = [...properties]
    for (let i = 0; i < list.length; i += 4) {
      backupProperty({ action: 'update', company: backupCompanyName(), admin: session?.user?.email, properties: list.slice(i, i + 4).map(toBackupPayload) })
      await new Promise(resolve => setTimeout(resolve, 12000))
    }
    alert('All properties were sent to the backup. Check your Drive folder and Sheet.')
  }

  const sharePublicLink = async () => {`, 'backup helpers')
once('<button className="cancel-button" onClick={sharePublicLink}>Copy Public Link</button>',
  '<button className="cancel-button" onClick={backupAllNow}>Backup to Drive</button>\n                  <button className="cancel-button" onClick={sharePublicLink}>Copy Public Link</button>', 'backup button')
once("      announceChange(liveSlug)\n      closeForm()\n      setActiveTab('All Properties')",
  "      backupProperty({ action: editingProperty ? 'update' : 'create', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(uiRow) })\n      announceChange(liveSlug)\n      closeForm()\n      setActiveTab('All Properties')", 'backup on save')
once('    setProperties(prev => prev.filter(p => p.rowId !== property.rowId))\n    announceChange(liveSlug)\n    closeDetails()',
  "    backupProperty({ action: 'delete', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(property) })\n    setProperties(prev => prev.filter(p => p.rowId !== property.rowId))\n    announceChange(liveSlug)\n    closeDetails()", 'backup on delete')
once('    const updated = { ...property, media_urls: newUrls, media_sections: sections }',
  "    const updated = { ...property, media_urls: newUrls, media_sections: sections }\n    backupProperty({ action: 'update', company: backupCompanyName(), admin: session?.user?.email, property: toBackupPayload(updated) })", 'backup on gallery edit')
once('      setPropertyTours(prev => [data, ...prev])',
  "      setPropertyTours(prev => [data, ...prev])\n      backupProperty({ action: 'tour', company: backupCompanyName(), admin: session?.user?.email, property: { id: propertyNumber, sector, media: mediaUrls.map(url => ({ url, folder: 'Tours', label: '' })) } })", 'backup tour')

/* ---- write everything ---- */
const copyFiles = ['fastShare.js', 'ImagePreview.jsx', 'unitShare.js', 'tabBrand.js', 'backup.js']
for (const f of copyFiles) {
  const target = path.join(root, 'src', f)
  if (fs.existsSync(target) && !fs.existsSync(target + '.bak')) fs.copyFileSync(target, target + '.bak')
  fs.copyFileSync(path.join(here, 'src', f), target)
}
fs.writeFileSync(appPath + '.bak-v8', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v8 ADDITIONS')) fs.writeFileSync(cssPath, css + '\n' + part('v8.css'))
console.log('\n[OK] v8 apply ho gaya. Ab: npm run dev  (ya build). Purani App.jsx ka backup: src/App.jsx.bak-v8\n')
