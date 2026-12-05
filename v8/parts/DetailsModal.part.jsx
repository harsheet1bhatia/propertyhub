function DetailsModal({
  property, isAdmin, onClose, onEdit, onDelete, onDuplicate, onPreview,
  selectedMedia, setSelectedMedia, onRemoveOne, onRemoveSelected, onReplace
}) {
  const folders = useMemo(() => getFolders(property), [property])
  const [openFolder, setOpenFolder] = useState(null)
  const [selectMode, setSelectMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [textPending, setTextPending] = useState(false)
  const [unitSel, setUnitSel] = useState('All')
  const unitList = getUnits(property)
  // only the chosen type (e.g. 1RK) goes into copied text / share caption
  const shareProp = useMemo(() => withUnit(property, unitSel), [property, unitSel])
  const copyPropertyDetails = () => copyPropertyText(shareProp)

  const currentFolder = folders.find(f => f.id === openFolder) || (folders.length === 1 ? folders[0] : null)
  const showOverview = folders.length > 1 && !currentFolder
  const visibleItems = currentFolder ? currentFolder.items : folders.flatMap(f => f.items)
  const visibleUrls = new Set(visibleItems.map(i => i.url))
  const selectedVisible = selectedMedia.filter(url => visibleUrls.has(url))
  const actionItems = selectedVisible.length ? visibleItems.filter(i => selectedVisible.includes(i.url)) : visibleItems
  const sig = actionItems.map(i => i.url).join('|')
  const countLabel = selectedVisible.length ? `Selected (${actionItems.length})` : `All (${actionItems.length})`
  const canShare = typeof navigator !== 'undefined' && !!navigator.share && !!navigator.canShare
  const totalFiles = (property.media_urls || []).length
  const allSelected = visibleItems.length > 0 && selectedVisible.length === visibleItems.length

  const openFolderById = (id) => { setOpenFolder(id); setSelectMode(false); setSelectedMedia([]); setNotice(''); setTextPending(false) }
  const toggleSelectMode = () => { setSelectMode(v => !v); setSelectedMedia([]) }
  const toggleOne = (url) => setSelectedMedia(prev => prev.includes(url) ? prev.filter(x => x !== url) : [...prev, url])

  const sharingRef = useRef(false)
  const [preparedTick, setPreparedTick] = useState(0)
  const [batchNo, setBatchNo] = useState(0)
  const onIOSDevice = isIOSDevice()
  const settled = actionItems.filter(i => isShareReady(i)).length
  const allReady = actionItems.length > 0 && settled === actionItems.length
  const plan = useMemo(() => buildShareBatches(actionItems, onIOSDevice), [sig, preparedTick])

  useEffect(() => { setBatchNo(0) }, [sig])

  // Start getting the files ready the moment a folder is open, so Share / Download are instant.
  useEffect(() => {
    if (showOverview || !actionItems.length) return undefined
    let cancelled = false
    prepareShareItems(actionItems, () => { if (!cancelled) setPreparedTick(n => n + 1) })
    return () => { cancelled = true }
  }, [sig, showOverview])

  // ---------- ONE-click download (single file, or one ZIP) ----------
  const handleDownload = async () => {
    if (!actionItems.length || busy) return
    setBusy(true)
    setNotice('')
    try {
      const r = await downloadItems(actionItems, property.id, currentFolder?.title || '', setNotice, () => setPreparedTick(n => n + 1))
      setNotice(!r.saved ? 'Could not load these files. Please try again.'
        : r.skipped ? `${r.saved} file(s) saved. ${r.skipped} could not be loaded.`
        : r.zipped ? `Done. ${r.saved} files saved as one ZIP (see Downloads / Files app).`
        : 'Downloaded. See Downloads / Files app.')
    } catch (error) {
      console.error('Download failed:', error)
      setNotice('Download failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const finishShare = (skippedCount) => {
    setBatchNo(0)
    if (!onIOSDevice) setTextPending(true)
    setNotice(skippedCount ? skippedCount + ' file(s) could not be shared. Please use Download for those.' : '')
  }

  const runShare = async (files) => {
    if (!navigator.canShare({ files })) {
      setNotice('This browser cannot share these files directly. Please use Download.')
      return false
    }
    try {
      await navigator.share(onIOSDevice ? { files, ...shareInfo(shareProp) } : { files })
      return true
    } catch (error) {
      if (error?.name === 'AbortError') return false
      setNotice(error?.name === 'NotAllowedError' ? 'Ready. Tap Share again.' : 'Could not open share. Please tap Share again, or use Download.')
      return false
    }
  }

  const handleShareText = async () => {
    try {
      await navigator.share(shareInfo(shareProp))
      setTextPending(false)
      setNotice('')
    } catch (error) {
      if (error?.name !== 'AbortError') setNotice('Could not open share. Please try again.')
    }
  }

  const handleShare = async () => {
    if (!actionItems.length || busy || sharingRef.current) return
    sharingRef.current = true
    try {
      setNotice('')
      if (!allReady) await prepareShareItems(actionItems, () => setPreparedTick(n => n + 1))
      const { batches, skipped } = buildShareBatches(actionItems, onIOSDevice)
      if (!batches.length) { setNotice('These files cannot be shared directly. Please use Download.'); return }
      const no = batchNo >= batches.length ? 0 : batchNo
      const files = batches[no].map(item => makeShareFile(item, property.id, actionItems.indexOf(item)))
      const sent = await runShare(files)
      if (!sent) return
      if (no + 1 < batches.length) setBatchNo(no + 1)
      else finishShare(skipped.length)
    } finally {
      sharingRef.current = false
    }
  }

  const shareLabel = busy ? 'Please wait…'
    : (!allReady && !showOverview) ? `Preparing ${settled}/${actionItems.length}…`
    : (allReady && plan.batches.length > 1) ? `↗ Share part ${Math.min(batchNo, plan.batches.length - 1) + 1} of ${plan.batches.length}`
    : `↗ Share ${countLabel}`

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="details-modal" onClick={e => e.stopPropagation()}>
        <div className="form-heading">
          <div>
            <p className="eyebrow">PROPERTY DETAILS</p>
            <h2>#{property.id}</h2>
            <p>{property.sector} · {typeLabel(property)}</p>
          </div>
          <button className="close-button" onClick={onClose}>×</button>
        </div>

        <div className="details-grid">
          <div><small>Monthly Rent</small><strong>{unitList.length > 1
            ? unitList.map((u, i) => <span key={i} style={{ display: 'block' }}>{u.type} · {formatRent(u.rent)}</span>)
            : formatRent(property.rent)}</strong></div>
          <div><small>Caretaker</small><strong>{property.caretaker || 'Not added'}</strong></div>
          <div><small>Phone</small><strong>{property.phone ? <a href={phoneHref(property.phone)}>{property.phone} · Call</a> : 'Not added'}</strong></div>
        </div>

        {property.location && <p className="detail-line"><strong>Address:</strong> {property.location}</p>}
        {property.details && <p className="detail-line"><strong>Details:</strong> {property.details}</p>}

        {unitList.length > 1 && <UnitChips units={unitList} value={unitSel} onChange={setUnitSel} />}

        <div className="gallery-heading">
          <div>
            <h3>{currentFolder && folders.length > 1 ? currentFolder.title : 'Photos & Videos'}</h3>
            <p>{currentFolder ? `${currentFolder.items.length} files` : `${totalFiles} files in ${folders.length} folders`}</p>
          </div>
          {currentFolder && folders.length > 1 && (
            <button className="cancel-button" onClick={() => openFolderById(null)}>← All folders</button>
          )}
        </div>

        {visibleItems.length > 0 && (
          <div className="gallery-actions">
            {!showOverview && (
              <button className="cancel-button" onClick={toggleSelectMode}>{selectMode ? 'Done' : 'Select'}</button>
            )}
            {selectMode && !showOverview && (
              <>
                <button className="cancel-button" onClick={() => setSelectedMedia(allSelected ? [] : visibleItems.map(i => i.url))}>
                  {allSelected ? 'Clear All' : 'Select All'}
                </button>
                <span>{selectedVisible.length} selected</span>
              </>
            )}
            <button className="add-button" onClick={handleDownload} disabled={busy}>⬇ Download {countLabel}{actionItems.length > 1 ? ' · ZIP' : ''}</button>
            {canShare && (
              <button className="add-button" onClick={handleShare} disabled={busy}>
                {shareLabel}
              </button>
            )}
            {isAdmin && selectMode && !showOverview && (
              <button className="cancel-button" onClick={onRemoveSelected} disabled={!selectedVisible.length}>Delete Selected</button>
            )}
          </div>
        )}
        {notice && <p className="detail-line" role="status">{notice}</p>}
        {textPending && <div className="gallery-actions"><button className="add-button" onClick={handleShareText}>↗ Send Details Text</button></div>}

        {showOverview ? (
          <div className="folder-grid">
            {folders.map(folder => {
              const cover = folder.items.find(i => !isVideo(i.url))
              return (
                <button key={folder.id} className="folder-card" onClick={() => openFolderById(folder.id)}>
                  <span className="folder-cover">
                    {cover ? <img src={thumb(cover.url, 420)} alt={folder.title} loading="lazy" decoding="async" /> : <span className="folder-icon">🎬</span>}
                    <b>{folder.items.length}</b>
                  </span>
                  <span className="folder-name">{folder.title}</span>
                  <small>{folder.items.length} files</small>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="media-gallery">
            {visibleItems.map((item, idx) => {
              const checked = selectedMedia.includes(item.url)
              const vid = isVideo(item.url)
              const poster = vid ? videoPoster(item.url) : null
              const openViewer = () => onPreview(
                visibleItems.map(i => ({ url: i.url, propertyId: property.id, label: i.label, folder: i.folder })),
                idx
              )
              return (
                <div className={`gallery-item ${selectMode && checked ? 'is-selected' : ''}`} key={item.url}>
                  <button
                    type="button"
                    className="gallery-image-button"
                    onClick={selectMode ? () => toggleOne(item.url) : openViewer}
                    aria-pressed={selectMode ? checked : undefined}
                  >
                    {vid
                      ? (poster ? <img src={poster} alt={item.label || 'Property video'} loading="lazy" decoding="async" /> : <span className="gallery-video-fallback" />)
                      : <img src={thumb(item.url, 420)} alt={item.label || 'Property photo'} loading="lazy" decoding="async" />}
                    {vid && <i className="gallery-play">▶</i>}
                    {selectMode
                      ? <span className={`select-badge ${checked ? 'on' : ''}`}>{checked ? '✓' : ''}</span>
                      : <span>{vid ? 'Play video' : 'View photo'}</span>}
                  </button>

                  {item.label && <p className="media-caption">{item.label}</p>}

                  {isAdmin && (
                    <div className="media-management-actions">
                      <label className="replace-media-button">
                        Replace
                        <input
                          type="file"
                          accept="image/*,video/*"
                          hidden
                          onChange={e => {
                            onReplace(item.url, e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </label>
                      <button className="media-delete-button" onClick={() => onRemoveOne(item.url)}>Delete</button>
                    </div>
                  )}

                  <a className="media-download" href={item.url} target="_blank" rel="noreferrer">Open</a>
                </div>
              )
            })}
          </div>
        )}

        <div className="details-actions">
          <button className="add-button" onClick={copyPropertyDetails}>Copy Details{unitList.length > 1 && unitSel !== 'All' ? ` (${unitSel})` : ''}</button>

          {isAdmin && (
            <>
              <button className="add-button" onClick={() => onEdit(property)}>Edit Property</button>
              <button className="cancel-button" onClick={() => onDuplicate(property)}>Duplicate</button>
              <button className="cancel-button" onClick={() => onDelete(property)}>Delete Property</button>
            </>
          )}

          {property.phone && <a className="add-button" href={phoneHref(property.phone)}>Call Caretaker</a>}

          {property.map && <a className="action-link" href={property.map} target="_blank" rel="noreferrer">Open Map ↗</a>}

          <button className="cancel-button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

