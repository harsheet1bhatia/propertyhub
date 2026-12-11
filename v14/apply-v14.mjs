// PropertyHub v14: Status (WhatsApp style)
//  - company logo gets a ring: company colour = unseen, grey = seen; tap -> full-screen status viewer
//  - statuses disappear after 24 hours
//  - admins: new "Status" tab to post text / photo status, preview and delete
// Pehle Supabase me status-setup.sql chalao, phir:   node v14/apply-v14.mjs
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
if (src.includes('StatusLogo')) fail('v14 pehle hi apply ho chuka hai.')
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

// components
once('function UnitChips(', part('status-components.jsx') + 'function UnitChips(', 'components')

// state
once('const [selectedMedia, setSelectedMedia] = useState([])',
`const [selectedMedia, setSelectedMedia] = useState([])
  const [statuses, setStatuses] = useState([])
  const [statusPosting, setStatusPosting] = useState(false)
  const [statusView, setStatusView] = useState(null)
  const [seenIds, setSeenIds] = useState(() => {
    try { return new Set(JSON.parse(window.localStorage.getItem('ph_seen_status') || '[]')) } catch { return new Set() }
  })`, 'state')

// load statuses (public viewers + admins), memo, seen
once('/* ---------- Load properties for the active company ---------- */',
`/* ---------- Status updates (24 hours) ---------- */
  useEffect(() => {
    if (isClientShare) return undefined
    let active = true
    if (isPublic) {
      supabase.rpc('get_public_company_statuses', { p_company_slug: companySlug }).then(({ data, error }) => {
        if (!active || error) return // table not created yet: simply no status
        setStatuses(data || [])
      })
    } else if (role && activeCompanyId) {
      const nowIso = new Date().toISOString()
      supabase.from('company_statuses').delete().eq('company_id', activeCompanyId).lt('expires_at', nowIso).then(() => {})
      supabase.from('company_statuses').select('*').eq('company_id', activeCompanyId).gt('expires_at', nowIso).order('created_at', { ascending: true })
        .then(({ data, error }) => {
          if (!active || error) return
          setStatuses(data || [])
        })
    }
    return () => { active = false }
  }, [role, activeCompanyId, refreshTick])

  const liveStatuses = useMemo(() => statuses.filter(s => new Date(s.expires_at).getTime() > Date.now()), [statuses, refreshTick])
  const markSeen = (id) => setSeenIds(prev => {
    if (prev.has(id)) return prev
    const next = new Set(prev)
    next.add(id)
    try { window.localStorage.setItem('ph_seen_status', JSON.stringify([...next].slice(-300))) } catch {}
    return next
  })
  const openStatus = () => {
    if (!liveStatuses.length) return
    const first = liveStatuses.findIndex(s => !seenIds.has(s.id))
    setStatusView({ start: first === -1 ? 0 : first })
  }

  /* ---------- Load properties for the active company ---------- */`, 'status effect')

// handlers
once('const renamePropertyTour = async (tour, { propertyNumber, sector }) => {',
`const postStatus = async ({ kind, text, color, file }) => {
    if (!isAdmin || !activeCompanyId || statusPosting) return false
    setStatusPosting(true)
    try {
      const image_url = kind === 'photo' ? await uploadToCloudinary(file) : null
      const { data, error } = await supabase.from('company_statuses')
        .insert({ company_id: activeCompanyId, kind, text_content: text || null, image_url, bg_color: color || null })
        .select('*').single()
      if (error) throw error
      setStatuses(prev => [...prev, data])
      announceChange(liveSlug)
      return true
    } catch (error) {
      alert('Could not post status: ' + error.message)
      return false
    } finally {
      setStatusPosting(false)
    }
  }

  const deleteStatus = async (status) => {
    if (!isAdmin || !window.confirm('Delete this status?')) return
    const { error } = await supabase.from('company_statuses').delete().eq('id', status.id)
    if (error) return alert('Could not delete status: ' + error.message)
    setStatuses(prev => prev.filter(s => s.id !== status.id))
    announceChange(liveSlug)
  }

  const renamePropertyTour = async (tour, { propertyNumber, sector }) => {`, 'status handlers')

// viewer element
once('const pagination = (',
`const statusCompany = isPublic ? companyInfo : (isSuperAdmin ? companies.find(c => c.id === activeCompanyId) : companyInfo)
  const statusViewer = statusView && liveStatuses.length > 0 && (
    <StatusViewer statuses={liveStatuses} startIndex={statusView.start} company={statusCompany} accent={statusCompany?.theme_color || '#b08d57'} onSeen={markSeen} onClose={() => setStatusView(null)} />
  )

  const pagination = (`, 'viewer element')
times('{previewModal}', '{previewModal}\n{statusViewer}', 2, 'render viewer')

// public: logo with ring (header appears twice)
times('{companyInfo?.logo_url ? <img src={companyInfo.logo_url} alt="Company logo" /> : <span className="public-brand-monogram">{(companyInfo?.name || \'P\').slice(0,1)}</span>}',
  '<StatusLogo companyInfo={companyInfo} statuses={liveStatuses} seen={seenIds} onOpen={openStatus} />', 2, 'public logo')

// admin: tab + panel + mobile menu
once("const tabs = ['All Properties', 'Property Tours', 'Company Settings',", "const tabs = ['All Properties', 'Property Tours', 'Status', 'Company Settings',", 'tabs')
once("{activeTab === 'Property Tours' ? (",
`{activeTab === 'Status' ? (
            <StatusManager accent={statusCompany?.theme_color || '#176b42'} statuses={liveStatuses} posting={statusPosting} onPost={postStatus} onDelete={deleteStatus} onPreview={(i) => setStatusView({ start: i })} />
          ) : activeTab === 'Property Tours' ? (`, 'status panel')
once("{ label: 'Copy Public Link', onClick: sharePublicLink },", "{ label: 'Status', onClick: () => setActiveTab('Status') },\n          { label: 'Copy Public Link', onClick: sharePublicLink },", 'mobile menu')

fs.writeFileSync(appPath + '.bak-v14', rawApp)
fs.writeFileSync(appPath, crlf ? src.replace(/\n/g, '\r\n') : src)
const css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('v14 ADDITIONS')) fs.writeFileSync(cssPath, css + '\n' + part('status.css'))
console.log('\n[OK] v14 apply ho gaya. Ab git add . / git commit / git push\n')
