function StatusViewer({ statuses, startIndex = 0, company, accent, onSeen, onClose, canReply, messages = [], onSend, onMarkRead }) {
  const [index, setIndex] = useState(Math.min(Math.max(0, startIndex), Math.max(0, statuses.length - 1)))
  const [held, setHeld] = useState(false)
  const [typing, setTyping] = useState(false)
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [muted, setMuted] = useState(false)
  const [videoDur, setVideoDur] = useState(0)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const pressAt = useRef(0)
  const touch = useRef(null)
  const videoRef = useRef(null)
  const current = statuses[index]
  const isVid = !!current && (current.kind === 'video' || (current.kind === 'photo' && isVideo(current.image_url)))
  const isText = !!current && current.kind === 'text'
  const halted = held || typing || dragging

  useEffect(() => { if (current) onSeen?.(current.id); setVideoDur(0) }, [current?.id])
  useEffect(() => {
    if (!canReply || !current) return
    if (messages.some(m => m.status_id === current.id && m.from_admin && !m.read_at)) onMarkRead?.()
  }, [current?.id, messages.length])

  // the video plays / pauses together with the progress bar
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (halted) { v.pause(); return }
    const p = v.play()
    if (p && p.catch) p.catch(() => setMuted(true))
  }, [halted, current?.id, muted, videoDur])

  const next = () => { if (index + 1 < statuses.length) setIndex(index + 1); else onClose() }
  const prev = () => setIndex(Math.max(0, index - 1))
  const tap = (fn) => () => { if (Date.now() - pressAt.current < 350) fn() }

  useEffect(() => {
    const onKey = (e) => {
      if (e.target && e.target.tagName === 'INPUT') return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') next()
      if (e.key === 'ArrowLeft') prev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // swipe up (or down) closes the status
  const onTouchStart = (e) => {
    if (e.target.closest && e.target.closest('.status-reply')) return
    const t = e.touches[0]
    touch.current = { x: t.clientX, y: t.clientY, lock: null }
  }
  const onTouchMove = (e) => {
    const s = touch.current
    if (!s) return
    const t = e.touches[0]
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (s.lock === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) s.lock = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
    if (s.lock === 'y') { setDragging(true); setDragY(dy) }
  }
  const onTouchEnd = () => {
    const s = touch.current
    touch.current = null
    if (s && s.lock === 'y' && Math.abs(dragY) > 90) { onClose(); return }
    setDragging(false)
    setDragY(0)
  }

  const submit = async (e) => {
    e.preventDefault()
    const msg = reply.trim()
    if (!msg || sending || !onSend) return
    setSending(true)
    const ok = await onSend(msg, current.id)
    setSending(false)
    if (ok) setReply('')
  }

  if (!current) return null
  const seconds = isVid ? videoDur : (isText ? Math.min(12, Math.max(5, Math.ceil((current.text_content || '').length / 16))) : 6)
  const hold = { onPointerDown: () => { pressAt.current = Date.now(); setHeld(true) }, onPointerUp: () => setHeld(false), onPointerLeave: () => setHeld(false), onPointerCancel: () => setHeld(false) }
  const thread = messages.filter(m => m.status_id === current.id).slice(-3)
  const rootStyle = { transform: `translateY(${dragY}px)`, opacity: 1 - Math.min(Math.abs(dragY) / 420, 0.6), transition: dragging ? 'none' : 'transform .2s, opacity .2s' }

  return (
    <div className="status-viewer" style={rootStyle} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      <div className="status-bars">
        {statuses.map((s, i) => (
          <span className="status-bar" key={s.id}>
            <i key={i === index ? `run${index}` : `s${i}`} className={i < index ? 'done' : (i === index && seconds > 0) ? 'run' : ''}
              style={i === index && seconds > 0 ? { animationDuration: `${seconds}s`, animationPlayState: halted ? 'paused' : 'running' } : undefined}
              onAnimationEnd={i === index && !isVid ? next : undefined} />
          </span>
        ))}
      </div>
      <div className="status-head">
        {company?.logo_url ? <img src={company.logo_url} alt="" /> : <span className="status-head-mono">{(company?.name || 'P').slice(0, 1)}</span>}
        <div><strong>{company?.name || 'Status'}</strong><small>{statusAgo(current.created_at)}</small></div>
        {isVid && <button type="button" className="status-close" onClick={() => setMuted(m => !m)} aria-label="Sound">{muted ? '🔇' : '🔊'}</button>}
        <button type="button" className="status-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className={`status-body ${isText ? 'is-text' : 'is-photo'}`} style={isText ? { background: current.bg_color || accent } : undefined} {...hold}>
        {isText
          ? <p className="status-text">{current.text_content}</p>
          : <>
            {isVid
              ? <video key={current.id} ref={videoRef} src={current.image_url} playsInline autoPlay muted={muted} preload="auto"
                onLoadedMetadata={e => setVideoDur(e.currentTarget.duration || 0)} onEnded={next} />
              : <img src={thumb(current.image_url, 1080)} alt="Status" draggable={false} />}
            {current.text_content && <p className="status-caption">{current.text_content}</p>}
          </>}
        <button type="button" className="status-tap status-tap-left" onClick={tap(prev)} aria-label="Previous" />
        <button type="button" className="status-tap status-tap-right" onClick={tap(next)} aria-label="Next" />
      </div>
      {canReply && (
        <>
          {thread.length > 0 && (
            <div className="status-thread">
              {thread.map(m => <p key={m.id} className={m.from_admin ? 'them' : 'me'}>{m.image_url && <MsgImage url={m.image_url} />}{m.message}{!m.from_admin && <MsgTick read={!!m.read_at} />}</p>)}
            </div>
          )}
          <form className="status-reply" onSubmit={submit}>
            <input value={reply} maxLength={500} placeholder="Reply to this status…" onChange={e => setReply(e.target.value)} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />
            <button type="submit" disabled={sending || !reply.trim()}>{sending ? '…' : 'Send'}</button>
          </form>
        </>
      )}
    </div>
  )
}

function MsgTick({ read }) {
  return <span className={`tick ${read ? 'seen' : ''}`}>{read ? '✓✓' : '✓'}</span>
}
function MsgImage({ url }) {
  return <a href={url} target="_blank" rel="noreferrer"><img className="msg-photo" src={thumb(url, 500)} alt="Photo" loading="lazy" /></a>
}

// Viewer app: notices from the company + chat with the company (one photo per message)
function InboxPanel({ company, notices, messages, onSend, onMarkRead, onClose }) {
  const [tab, setTab] = useState(notices.length || !messages.length ? 'notices' : 'messages')
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [fileKey, setFileKey] = useState(0)
  const [sending, setSending] = useState(false)
  const endRef = useRef(null)
  const unreadFromCompany = messages.some(m => m.from_admin && !m.read_at)
  useEffect(() => { if (tab === 'messages' && unreadFromCompany) onMarkRead?.() }, [tab, messages.length])
  useEffect(() => { if (tab === 'messages' && endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: 'end' }) }, [tab, messages.length])
  const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const pick = (e) => {
    const f = e.target.files && e.target.files[0]
    if (!f) return
    if (!(f.type || '').startsWith('image/')) { alert('Please choose a photo.'); setFileKey(k => k + 1); return }
    if (f.size > 10 * 1024 * 1024) { alert('Photo is too big (max 10 MB).'); setFileKey(k => k + 1); return }
    setFile(f)
  }
  const submit = async (e) => {
    e.preventDefault()
    const msg = text.trim()
    if ((!msg && !file) || sending) return
    setSending(true)
    const ok = await onSend(msg, null, file)
    setSending(false)
    if (ok) { setText(''); setFile(null); setFileKey(k => k + 1) }
  }
  return (
    <div className="inbox-overlay" onClick={onClose}>
      <section className="inbox-sheet" onClick={e => e.stopPropagation()}>
        <header className="inbox-head">
          <strong>{company?.name || 'Updates'}</strong>
          <button type="button" className="inbox-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="inbox-tabs">
          <button type="button" className={tab === 'notices' ? 'on' : ''} onClick={() => setTab('notices')}>🔔 Notices ({notices.length})</button>
          <button type="button" className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>💬 Messages ({messages.length})</button>
        </div>
        {tab === 'notices' ? (
          <div className="inbox-list">
            {!notices.length && <p className="inbox-empty">No notices yet.</p>}
            {notices.map(n => (
              <article className="inbox-notice" key={n.id}>
                <strong>{n.title}</strong>
                {n.body && <p>{n.body}</p>}
                <small>{when(n.created_at)}{n.edited_at ? ' · edited' : ''}</small>
              </article>
            ))}
          </div>
        ) : (
          <>
            <div className="inbox-list inbox-chat">
              {!messages.length && <p className="inbox-empty">No messages yet. Reply to a status or write below.</p>}
              {messages.map(m => (
                <div key={m.id} className={`inbox-bubble ${m.from_admin ? 'them' : 'me'}`}>
                  {m.status_label && m.status_label !== 'Chat' && <small>on: {m.status_label}</small>}
                  {m.image_url && <MsgImage url={m.image_url} />}
                  {m.message && <p>{m.message}</p>}
                  <small>{when(m.created_at)}{!m.from_admin && <MsgTick read={!!m.read_at} />}</small>
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {file && <div className="attach-chip">📷 {file.name}<button type="button" onClick={() => { setFile(null); setFileKey(k => k + 1) }}>×</button></div>}
            <form className="inbox-form" onSubmit={submit}>
              <label className="attach-btn" title="Attach one photo">📎<input key={fileKey} type="file" accept="image/*" hidden onChange={pick} /></label>
              <input value={text} maxLength={500} placeholder="Write a message…" onChange={e => setText(e.target.value)} />
              <button type="submit" disabled={sending || (!text.trim() && !file)}>{sending ? '…' : 'Send'}</button>
            </form>
          </>
        )}
      </section>
    </div>
  )
}

// Admin: post status (text / photos / videos), see viewers, send & edit notices, chat with viewers
function StatusManager({ accent, statuses, views = {}, notices = [], replies = [], posting, onPost, onDelete, onPreview, onSendNotice, onDeleteNotice, onEditNotice, onAdminReply, onMarkRead, onRefresh }) {
  const [mode, setMode] = useState('text')
  const [text, setText] = useState('')
  const [color, setColor] = useState('')
  const [files, setFiles] = useState([])
  const [fileKey, setFileKey] = useState(0)
  const [openViews, setOpenViews] = useState(null)
  const [noticeTitle, setNoticeTitle] = useState('')
  const [noticeBody, setNoticeBody] = useState('')
  const [noticeBusy, setNoticeBusy] = useState(false)
  const [openConv, setOpenConv] = useState(null)
  const [draft, setDraft] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)
  const [tab, setTab] = useState('status')
  const [draftFile, setDraftFile] = useState(null)
  const [fileKey2, setFileKey2] = useState(0)
  const [editId, setEditId] = useState(null)
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const bg = color || accent || '#176b42'

  const convs = useMemo(() => {
    const map = new Map()
    replies.forEach(r => {
      const c = map.get(r.viewer_key) || { viewerKey: r.viewer_key, viewerName: '', msgs: [] }
      if (!r.from_admin && r.viewer_name) c.viewerName = r.viewer_name
      c.msgs.push(r)
      map.set(r.viewer_key, c)
    })
    return [...map.values()]
      .map(c => ({ ...c, last: c.msgs[c.msgs.length - 1] }))
      .map(c => ({ ...c, unread: c.msgs.filter(x => !x.from_admin && !x.read_at).length }))
      .sort((a, b) => new Date(b.last.created_at) - new Date(a.last.created_at))
  }, [replies])
  const waiting = replies.filter(r => !r.from_admin && !r.read_at).length

  const submit = async (e) => {
    e.preventDefault()
    if (mode === 'text' && !text.trim()) return alert('Write something for the status.')
    if (mode === 'media' && !files.length) return alert('Choose at least one photo or video.')
    const ok = await onPost({ mode, text: text.trim(), color: bg, files })
    if (ok) { setText(''); setFiles([]); setFileKey(k => k + 1) }
  }
  const sendNotice = async (e) => {
    e.preventDefault()
    if (!noticeTitle.trim()) return alert('Write the notification title.')
    setNoticeBusy(true)
    const ok = await onSendNotice({ title: noticeTitle.trim(), body: noticeBody.trim() })
    setNoticeBusy(false)
    if (ok) { setNoticeTitle(''); setNoticeBody('') }
  }
  const sendReply = async (conv) => {
    const msg = draft.trim()
    if ((!msg && !draftFile) || replyBusy) return
    setReplyBusy(true)
    const ok = await onAdminReply({ viewerKey: conv.viewerKey, viewerName: conv.viewerName, statusId: conv.last.status_id, statusLabel: conv.last.status_label }, msg, draftFile)
    setReplyBusy(false)
    if (ok) { setDraft(''); setDraftFile(null); setFileKey2(k => k + 1) }
  }

  return (
    <div className="property-section">
      <div className="section-heading">
        <div><h2>Status</h2><p>Post text, photos or videos. Viewers see them on the company logo for 24 hours.</p></div>
        <span className="count">{statuses.length} live</span>
      </div>

      <div className="status-tabs">
        <button type="button" className={tab === 'status' ? 'on' : ''} onClick={() => setTab('status')}>🖼 Status ({statuses.length})</button>
        <button type="button" className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>💬 Messages{waiting ? <b>{waiting}</b> : null}</button>
        <button type="button" className={tab === 'notify' ? 'on' : ''} onClick={() => setTab('notify')}>🔔 Send Notification</button>
      </div>

      {tab === 'status' && (
      <>
      <form className="status-compose" onSubmit={submit}>
        <div className="status-mode">
          <button type="button" className={`unit-chip ${mode === 'text' ? 'on' : ''}`} onClick={() => setMode('text')}>✎ Text</button>
          <button type="button" className={`unit-chip ${mode === 'media' ? 'on' : ''}`} onClick={() => setMode('media')}>🖼 Photos / Videos</button>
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
            <input key={fileKey} type="file" multiple accept="image/*,video/*" onChange={e => setFiles(Array.from(e.target.files || []))} />
            <small>{files.length ? `${files.length} file(s) selected, each one becomes its own status.` : 'You can select many photos and videos together (videos: up to ~30 seconds work best).'}</small>
            <textarea rows="2" maxLength={200} placeholder="Caption (optional, shown on every selected file)" value={text} onChange={e => setText(e.target.value)} />
          </>
        )}
        <button className="add-button" type="submit" disabled={posting}>{posting ? 'Posting…' : 'Post Status'}</button>
      </form>

      <div className="status-list">
        {!statuses.length && <div className="tour-empty-state">No live status. Post one above.</div>}
        {statuses.map((s, i) => {
          const vs = views[s.id] || []
          const vid = s.kind === 'video' || (s.kind === 'photo' && isVideo(s.image_url))
          const poster = vid ? videoPoster(s.image_url) : null
          return (
            <div className="status-row" key={s.id}>
              {s.kind === 'text'
                ? <span className="status-swatch" style={{ background: s.bg_color || accent }}>Aa</span>
                : (vid && !poster) ? <span className="status-swatch" style={{ background: '#111' }}>▶</span>
                  : <img src={vid ? poster : thumb(s.image_url, 160)} alt="" />}
              <div className="status-row-text">
                <strong>{s.text_content ? (s.text_content.length > 60 ? s.text_content.slice(0, 60) + '…' : s.text_content) : (vid ? 'Video status' : 'Photo status')}</strong>
                <small>Posted {statusAgo(s.created_at)} · disappears in {Math.max(1, Math.ceil((new Date(s.expires_at).getTime() - Date.now()) / 3600000))} hr</small>
                <button type="button" className="status-views-link" onClick={() => setOpenViews(openViews === s.id ? null : s.id)}>👁 {vs.length} {vs.length === 1 ? 'viewer' : 'viewers'}</button>
              </div>
              <button type="button" className="cancel-button" onClick={() => onPreview(i)}>Preview</button>
              <button type="button" className="cancel-button danger-button" onClick={() => onDelete(s)}>Delete</button>
              {openViews === s.id && (
                <div className="status-viewers">
                  {!vs.length && <small>No one has viewed this yet.</small>}
                  {vs.map((v, k) => <span key={k}>{v.viewer_name || 'Guest'} <small>{statusAgo(v.viewed_at)}</small></span>)}
                </div>
              )}
            </div>
          )
        })}
      </div>

      </>
      )}

      {tab === 'messages' && (
      <>
      <div className="status-block">
        <div className="section-heading"><div><h2>Messages</h2><p>Viewers reply on your status. {waiting ? waiting + ' unread message(s).' : 'No unread messages.'}</p></div>
          <button type="button" className="cancel-button" onClick={onRefresh}>↻ Refresh</button></div>
        {!convs.length && <div className="tour-empty-state">No messages yet.</div>}
        {convs.map(c => (
          <div className={`conv ${c.unread ? 'needs' : ''}`} key={c.viewerKey}>
            <button type="button" className="conv-head" onClick={() => { const opening = openConv !== c.viewerKey; setOpenConv(opening ? c.viewerKey : null); setDraft(''); setDraftFile(null); if (opening && c.unread) onMarkRead(c.viewerKey) }}>
              <strong>{c.viewerName || 'Guest'}</strong>
              <span>{c.last.message.length > 50 ? c.last.message.slice(0, 50) + '…' : c.last.message}</span>
              {c.unread > 0 && <b>{c.unread}</b>}
            </button>
            {openConv === c.viewerKey && (
              <div className="conv-body">
                {c.msgs.map(m => (
                  <div key={m.id} className={`inbox-bubble ${m.from_admin ? 'me' : 'them'}`}>
                    {m.status_label && m.status_label !== 'Chat' && <small>on: {m.status_label}</small>}
                    {m.image_url && <MsgImage url={m.image_url} />}
                    {m.message && <p>{m.message}</p>}
                    <small>{statusAgo(m.created_at)}{m.from_admin && <MsgTick read={!!m.read_at} />}</small>
                  </div>
                ))}
                {draftFile && <div className="attach-chip">📷 {draftFile.name}<button type="button" onClick={() => { setDraftFile(null); setFileKey2(k => k + 1) }}>×</button></div>}
                <div className="inbox-form">
                  <label className="attach-btn" title="Attach one photo">📎<input key={fileKey2} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files && e.target.files[0]; if (f && (f.type || '').startsWith('image/') && f.size <= 10 * 1024 * 1024) setDraftFile(f); else if (f) { alert('Choose a photo up to 10 MB.'); setFileKey2(k => k + 1) } }} /></label>
                  <input value={draft} maxLength={500} placeholder="Write a reply…" onChange={e => setDraft(e.target.value)} />
                  <button type="button" disabled={replyBusy || (!draft.trim() && !draftFile)} onClick={() => sendReply(c)}>{replyBusy ? '…' : 'Send'}</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      </>
      )}

      {tab === 'notify' && (
      <>
      <div className="status-block">
        <div className="section-heading"><div><h2>Send notification</h2><p>Shows on the 🔔 bell of everyone who uses your link (new property, new rent, offers).</p></div></div>
        <form className="status-compose" onSubmit={sendNotice}>
          <input value={noticeTitle} maxLength={80} placeholder="Title (e.g. New 1BHK in Sector 50)" onChange={e => setNoticeTitle(e.target.value)} />
          <textarea rows="2" maxLength={300} placeholder="Message (optional)" value={noticeBody} onChange={e => setNoticeBody(e.target.value)} />
          <button className="add-button" type="submit" disabled={noticeBusy}>{noticeBusy ? 'Sending…' : 'Send Notification'}</button>
        </form>
        <div className="status-list">
          {notices.map(n => editId === n.id ? (
            <div className="status-row" key={n.id}>
              <div className="status-row-text" style={{ flex: '1 1 100%' }}>
                <input value={editTitle} maxLength={80} onChange={e => setEditTitle(e.target.value)} />
                <textarea rows="2" maxLength={300} value={editBody} onChange={e => setEditBody(e.target.value)} />
              </div>
              <button type="button" className="add-button" onClick={async () => {
                if (!editTitle.trim()) return alert('Title cannot be empty.')
                const ok = await onEditNotice(n, { title: editTitle.trim(), body: editBody.trim() })
                if (ok) setEditId(null)
              }}>Save</button>
              <button type="button" className="cancel-button" onClick={() => setEditId(null)}>Cancel</button>
            </div>
          ) : (
            <div className="status-row" key={n.id}>
              <div className="status-row-text"><strong>{n.title}</strong>{n.body && <small>{n.body}</small>}<small>{statusAgo(n.created_at)}{n.edited_at ? ' · edited' : ''}</small></div>
              <button type="button" className="cancel-button" onClick={() => { setEditId(n.id); setEditTitle(n.title); setEditBody(n.body || '') }}>Edit</button>
              <button type="button" className="cancel-button danger-button" onClick={() => onDeleteNotice(n)}>Delete</button>
            </div>
          ))}
        </div>
      </div>
      </>
      )}
    </div>
  )
}

