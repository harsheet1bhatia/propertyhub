import { useState, useEffect, useRef, useCallback } from 'react'

/* Full-screen photo + video viewer
   - finger follows the swipe (smooth), next / previous photos are pre-loaded
   - endless loop: after the last one it goes back to the first (and the other way round)
   - videos are part of the slides and play right inside the viewer
   - swipe down to close */

const isVid = (url) => /video\/upload/i.test(url) || /\.(mp4|mov|webm)(\?|$)/i.test(url)
const cld = (url) => /res\.cloudinary\.com/.test(url || '') && /\/upload\//.test(url || '') && !/\/upload\/(?!v\d)[^/]+\//.test(url)
const size = (url, w) => (cld(url) && !isVid(url)) ? url.replace('/upload/', `/upload/f_auto,q_auto:eco,w_${w}/`) : url

export function videoPoster(url) {
  if (!url || !isVid(url) || !cld(url)) return null
  return url.replace('/upload/', '/upload/so_0,f_jpg,q_auto:eco,w_700/').replace(/\.[a-z0-9]+(\?.*)?$/i, '.jpg')
}

function Slide({ item, active, onBlank }) {
  const vid = isVid(item.url)
  const poster = vid ? videoPoster(item.url) : null
  return (
    <div className="pv-slide" onClick={e => { if (e.target === e.currentTarget) onBlank() }}
      style={!vid ? { backgroundImage: `url(${size(item.url, 500)})` } : undefined}>
      {vid
        ? (active
          ? <video key={item.url} src={item.url} poster={poster || undefined} controls autoPlay playsInline preload="auto" />
          : <div className="pv-poster">{poster && <img loading="lazy" src={poster} alt="" draggable={false} />}<span className="pv-play">▶</span></div>)
        : <img loading="lazy" src={size(item.url, 1000)} alt="" draggable={false} decoding="async" />}
    </div>
  )
}

export default function ImagePreview({ images, initialIndex = 0, onClose }) {
  const n = images.length
  const wrap = useCallback(i => ((i % n) + n) % n, [n])
  const [index, setIndex] = useState(Math.min(Math.max(0, initialIndex), Math.max(0, n - 1)))
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [settle, setSettle] = useState(null) // null | -1 | 0 | 1  (where the strip is sliding to)
  const touch = useRef(null)
  const moved = useRef(false)
  const timer = useRef(null)
  const stageRef = useRef(null)

  const go = useCallback((dir) => {
    if (n < 2 || settle !== null) return
    setDragging(false)
    setSettle(dir)
    timer.current = setTimeout(() => { setIndex(i => wrap(i + dir)); setSettle(null); setDx(0) }, 270)
  }, [n, settle, wrap])

  useEffect(() => () => clearTimeout(timer.current), [])

  // pre-load the neighbours so the next slide is already there
  useEffect(() => {
    ;[1, -1, 2, -2].forEach(k => {
      const it = images[wrap(index + k)]
      if (it && !isVid(it.url)) { const im = new Image(); im.src = size(it.url, 1000) }
    })
  }, [index, images, wrap])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, onClose])

  const onTouchStart = (e) => {
    if (settle !== null) return
    const t = e.touches[0]
    touch.current = { x: t.clientX, y: t.clientY, t: Date.now(), lock: null, dy: 0 }
    moved.current = false
  }
  const onTouchMove = (e) => {
    const s = touch.current
    if (!s) return
    const t = e.touches[0]
    const ddx = t.clientX - s.x
    const ddy = t.clientY - s.y
    if (s.lock === null && (Math.abs(ddx) > 8 || Math.abs(ddy) > 8)) s.lock = Math.abs(ddx) > Math.abs(ddy) ? 'x' : 'y'
    if (s.lock === 'x') { moved.current = true; setDragging(true); setDx(n > 1 ? ddx : 0) }
    if (s.lock === 'y') { moved.current = true; s.dy = ddy }
  }
  const onTouchEnd = () => {
    const s = touch.current
    touch.current = null
    if (!s) return
    if (s.lock === 'y' && s.dy > 110) { onClose(); return }
    if (s.lock !== 'x') return
    const w = stageRef.current?.clientWidth || 360
    const speed = Math.abs(dx) / Math.max(1, Date.now() - s.t)
    if (n > 1 && (Math.abs(dx) > w * 0.18 || (speed > 0.4 && Math.abs(dx) > 28))) go(dx < 0 ? 1 : -1)
    else {
      setDragging(false); setSettle(0)
      timer.current = setTimeout(() => { setSettle(null); setDx(0) }, 270)
    }
  }

  if (!n) return null
  const prev = images[wrap(index - 1)]
  const cur = images[index]
  const next = images[wrap(index + 1)]
  const blank = () => { if (!moved.current) onClose() }

  const style = dragging
    ? { transform: `translateX(calc(-33.3333% + ${dx}px))`, transition: 'none' }
    : settle !== null
      ? { transform: `translateX(${-33.3333 - settle * 33.3333}%)`, transition: 'transform .27s cubic-bezier(.22,.7,.2,1)' }
      : { transform: 'translateX(-33.3333%)', transition: 'none' }

  const caption = [cur.propertyId ? `Property #${cur.propertyId}` : '', cur.folder && cur.folder !== 'Photos & Videos' ? cur.folder : '', cur.label].filter(Boolean).join(' · ')

  return (
    <div className="pv-overlay">
      <div className="pv-top">
        <span className="pv-count">{index + 1} / {n}</span>
        <button type="button" className="pv-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="pv-stage" ref={stageRef} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
        <div className="pv-track" style={style}>
          <Slide item={prev} active={false} onBlank={blank} />
          <Slide item={cur} active onBlank={blank} />
          <Slide item={next} active={false} onBlank={blank} />
        </div>
        {n > 1 && <>
          <button type="button" className="pv-nav pv-prev" onClick={() => go(-1)} aria-label="Previous">‹</button>
          <button type="button" className="pv-nav pv-next" onClick={() => go(1)} aria-label="Next">›</button>
        </>}
      </div>
      <p className="pv-caption">{caption}</p>
    </div>
  )
}
