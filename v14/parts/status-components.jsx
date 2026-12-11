/* ---------- Status (WhatsApp-style, 24 hours) ---------- */
const STATUS_COLORS = ['#176b42', '#1d4ed8', '#7c3aed', '#be123c', '#b45309', '#111827']

function statusAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  return `${Math.floor(mins / 60)} hr ago`
}

// Company logo with a ring: company colour = new, grey = already seen. One segment per status.
function StatusLogo({ companyInfo, statuses, seen, onOpen }) {
  const accent = companyInfo?.theme_color || '#b08d57'
  const logo = companyInfo?.logo_url
    ? <img src={companyInfo.logo_url} alt="Company logo" />
    : <span className="public-brand-monogram">{(companyInfo?.name || 'P').slice(0, 1)}</span>
  const n = statuses.length
  if (!n) return logo
  const R = 46
  const C = 2 * Math.PI * R
  const seg = C / n
  const gap = n > 1 ? 7 : 0
  const dash = Math.max(2, seg - gap)
  return (
    <button type="button" className="status-logo has-status" onClick={onOpen} aria-label="View status updates">
      {logo}
      <svg className="status-ring" viewBox="0 0 100 100" aria-hidden="true">
        {statuses.map((s, i) => (
          <circle key={s.id} cx="50" cy="50" r={R} fill="none" strokeWidth="5" strokeLinecap="round"
            stroke={seen.has(s.id) ? '#9aa0a6' : accent}
            strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-(i * seg + gap / 2)}
            transform="rotate(-90 50 50)" />
        ))}
      </svg>
    </button>
  )
}

function StatusViewer({ statuses, startIndex = 0, company, accent, onSeen, onClose }) {
  const [index, setIndex] = useState(Math.min(Math.max(0, startIndex), Math.max(0, statuses.length - 1)))
  const [paused, setPaused] = useState(false)
  const pressAt = useRef(0)
  const current = statuses[index]

  useEffect(() => { if (current) onSeen?.(current.id) }, [current?.id])

  const next = () => { if (index + 1 < statuses.length) setIndex(index + 1); else onClose() }
  const prev = () => setIndex(Math.max(0, index - 1))
  const tap = (fn) => () => { if (Date.now() - pressAt.current < 350) fn() }

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') next()
      if (e.key === 'ArrowLeft') prev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!current) return null
  const isText = current.kind === 'text'
  const seconds = isText ? Math.min(12, Math.max(5, Math.ceil((current.text_content || '').length / 16))) : 6
  const hold = { onPointerDown: () => { pressAt.current = Date.now(); setPaused(true) }, onPointerUp: () => setPaused(false), onPointerLeave: () => setPaused(false), onPointerCancel: () => setPaused(false) }

  return (
    <div className="status-viewer">
      <div className="status-bars">
        {statuses.map((s, i) => (
          <span className="status-bar" key={s.id}>
            <i key={i === index ? `run${index}` : `s${i}`} className={i < index ? 'done' : i === index ? 'run' : ''}
              style={i === index ? { animationDuration: `${seconds}s`, animationPlayState: paused ? 'paused' : 'running' } : undefined}
              onAnimationEnd={i === index ? next : undefined} />
          </span>
        ))}
      </div>
      <div className="status-head">
        {company?.logo_url ? <img src={company.logo_url} alt="" /> : <span className="status-head-mono">{(company?.name || 'P').slice(0, 1)}</span>}
        <div><strong>{company?.name || 'Status'}</strong><small>{statusAgo(current.created_at)}</small></div>
        <button type="button" className="status-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className={`status-body ${isText ? 'is-text' : 'is-photo'}`} style={isText ? { background: current.bg_color || accent } : undefined} {...hold}>
        {isText
          ? <p className="status-text">{current.text_content}</p>
          : <>
            <img src={thumb(current.image_url, 1080)} alt="Status" draggable={false} />
            {current.text_content && <p className="status-caption">{current.text_content}</p>}
          </>}
        <button type="button" className="status-tap status-tap-left" onClick={tap(prev)} aria-label="Previous" />
        <button type="button" className="status-tap status-tap-right" onClick={tap(next)} aria-label="Next" />
      </div>
    </div>
  )
}

// Admin: post a text / photo status, see the live ones, delete
function StatusManager({ accent, statuses, posting, onPost, onDelete, onPreview }) {
  const [mode, setMode] = useState('text')
  const [text, setText] = useState('')
  const [color, setColor] = useState('')
  const [file, setFile] = useState(null)
  const bg = color || accent || '#176b42'

  const submit = async (e) => {
    e.preventDefault()
    if (mode === 'text' && !text.trim()) return alert('Write something for the status.')
    if (mode === 'photo' && !file) return alert('Choose a photo for the status.')
    const ok = await onPost({ kind: mode, text: text.trim(), color: mode === 'text' ? bg : '', file })
    if (ok) { setText(''); setFile(null); e.target.reset?.() }
  }

  return (
    <div className="property-section">
      <div className="section-heading">
        <div><h2>Status</h2><p>Post a text or photo status. Viewers see it on the company logo for 24 hours.</p></div>
        <span className="count">{statuses.length} live</span>
      </div>

      <form className="status-compose" onSubmit={submit}>
        <div className="status-mode">
          <button type="button" className={`unit-chip ${mode === 'text' ? 'on' : ''}`} onClick={() => setMode('text')}>✎ Text</button>
          <button type="button" className={`unit-chip ${mode === 'photo' ? 'on' : ''}`} onClick={() => setMode('photo')}>🖼 Photo</button>
        </div>

        {mode === 'text' ? (
          <>
            <div className="status-preview" style={{ background: bg }}><p>{text || 'Your status text…'}</p></div>
            <textarea rows="3" maxLength={300} placeholder="Write your status (e.g. New 1RK available in Sector 39)" value={text} onChange={e => setText(e.target.value)} />
            <div className="status-colors">
              {[accent, ...STATUS_COLORS].filter(Boolean).map((c, i) => (
                <button type="button" key={c + i} className={`status-color ${bg === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label="Background colour" />
              ))}
            </div>
          </>
        ) : (
          <>
            <input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] || null)} />
            <textarea rows="2" maxLength={200} placeholder="Caption (optional)" value={text} onChange={e => setText(e.target.value)} />
          </>
        )}

        <button className="add-button" type="submit" disabled={posting}>{posting ? 'Posting…' : 'Post Status'}</button>
      </form>

      <div className="status-list">
        {!statuses.length && <div className="tour-empty-state">No live status. Post one above.</div>}
        {statuses.map((s, i) => (
          <div className="status-row" key={s.id}>
            {s.kind === 'photo'
              ? <img src={thumb(s.image_url, 160)} alt="" />
              : <span className="status-swatch" style={{ background: s.bg_color || accent }}>Aa</span>}
            <div className="status-row-text">
              <strong>{s.text_content ? (s.text_content.length > 60 ? s.text_content.slice(0, 60) + '…' : s.text_content) : 'Photo status'}</strong>
              <small>Posted {statusAgo(s.created_at)} · disappears in {Math.max(1, Math.ceil((new Date(s.expires_at).getTime() - Date.now()) / 3600000))} hr</small>
            </div>
            <button type="button" className="cancel-button" onClick={() => onPreview(i)}>Preview</button>
            <button type="button" className="cancel-button danger-button" onClick={() => onDelete(s)}>Delete</button>
          </div>
        ))}
      </div>
    </div>
  )
}

