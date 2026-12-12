function StatusManager({ accent, statuses, views = {}, notices = [], replies = [], posting, onPost, onDelete, onPreview, onSendNotice, onDeleteNotice, onAdminReply, onRefresh }) {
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
      .map(c => ({ ...c, needsReply: !c.last.from_admin }))
      .sort((a, b) => new Date(b.last.created_at) - new Date(a.last.created_at))
  }, [replies])
  const waiting = convs.filter(c => c.needsReply).length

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
    if (!msg || replyBusy) return
    setReplyBusy(true)
    const ok = await onAdminReply({ viewerKey: conv.viewerKey, viewerName: conv.viewerName, statusId: conv.last.status_id, statusLabel: conv.last.status_label }, msg)
    setReplyBusy(false)
    if (ok) setDraft('')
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
        <div className="section-heading"><div><h2>Messages</h2><p>Viewers reply on your status. {waiting ? waiting + ' waiting for your reply.' : 'Nothing waiting.'}</p></div>
          <button type="button" className="cancel-button" onClick={onRefresh}>↻ Refresh</button></div>
        {!convs.length && <div className="tour-empty-state">No messages yet.</div>}
        {convs.map(c => (
          <div className={`conv ${c.needsReply ? 'needs' : ''}`} key={c.viewerKey}>
            <button type="button" className="conv-head" onClick={() => { setOpenConv(openConv === c.viewerKey ? null : c.viewerKey); setDraft('') }}>
              <strong>{c.viewerName || 'Guest'}</strong>
              <span>{c.last.message.length > 50 ? c.last.message.slice(0, 50) + '…' : c.last.message}</span>
              {c.needsReply && <b>Reply</b>}
            </button>
            {openConv === c.viewerKey && (
              <div className="conv-body">
                {c.msgs.map(m => (
                  <div key={m.id} className={`inbox-bubble ${m.from_admin ? 'me' : 'them'}`}>
                    {m.status_label && m.status_label !== 'Chat' && <small>on: {m.status_label}</small>}
                    <p>{m.message}</p>
                    <small>{statusAgo(m.created_at)}</small>
                  </div>
                ))}
                <div className="inbox-form">
                  <input value={draft} maxLength={500} placeholder="Write a reply…" onChange={e => setDraft(e.target.value)} />
                  <button type="button" disabled={replyBusy || !draft.trim()} onClick={() => sendReply(c)}>{replyBusy ? '…' : 'Send'}</button>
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
          {notices.map(n => (
            <div className="status-row" key={n.id}>
              <div className="status-row-text"><strong>{n.title}</strong>{n.body && <small>{n.body}</small>}<small>{statusAgo(n.created_at)}</small></div>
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


