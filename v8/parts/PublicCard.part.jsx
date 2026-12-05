function UnitChips({ units, value, onChange }) {
  return (
    <div className="unit-pick">
      <small>Copy / share details for:</small>
      {['All', ...units.map(u => u.type)].map(t => (
        <button type="button" key={t} className={`unit-chip ${value === t ? 'on' : ''}`} onClick={() => onChange(t)}>
          {t === 'All' ? (units.length > 2 ? 'All' : 'Both') : t}
        </button>
      ))}
    </div>
  )
}

function PublicCard({ property, onView, onShareClient }) {
  const [unitSel, setUnitSel] = useState('All')
  const unitList = getUnits(property)
  const view = withUnit(property, unitSel)
  const allPhotos = (property.media_urls || []).filter(url => !isVideo(url))
  const photos = allPhotos.slice(0, 4)
  return (
    <article className="public-property-card">
      <button className={`property-photo-collage collage-count-${photos.length}`} onClick={() => onView(property)} aria-label={`Open property ${property.id} photos`}>
        {photos.length ? photos.map((url, index) => (
          <span className="collage-photo" key={`${url}-${index}`}>
            <img src={thumb(url, 500)} alt={`Property ${property.id} photo ${index + 1}`} loading="lazy" decoding="async" />
            {index === 3 && allPhotos.length > 4 && <b>+{allPhotos.length - 4}</b>}
          </span>
        )) : <span className="collage-empty">No photos available</span>}
      </button>
      <div className="public-property-card-content">
        <div className="public-property-card-title">
          <div><small>{property.sector || 'Property'}</small><h3>#{property.id} · {typeLabel(view)}</h3></div>
          <strong>{cardRent(view)}<small>/ month</small></strong>
        </div>
        {unitList.length > 1 && <UnitChips units={unitList} value={unitSel} onChange={setUnitSel} />}
        <p>{property.location || 'Location not added'}</p>
        <div className="public-card-actions">
          <button className="add-button" onClick={() => onView(property)}>View Property</button>
          <button className="cancel-button" onClick={() => copyPropertyText(view)}>Copy Details</button>
          <button type="button" className="client-share-button client-share-property-button" onClick={() => onShareClient?.(property.rowId, unitSel === 'All' ? null : unitSel)} disabled={!property.rowId} title={!property.rowId ? 'Property ID is not available yet' : 'Create a private client link'}>Share Property with Client</button>
        </div>
        {property.phone && <a className="public-call-link" href={phoneHref(property.phone)}>Call Caretaker · {property.phone}</a>}
      </div>
    </article>
  )
}

