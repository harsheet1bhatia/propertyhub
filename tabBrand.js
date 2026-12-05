import { useEffect } from 'react'
import { logoIcon } from './pwa'

// Browser tab: company logo as favicon + company name as tab title (PC / Android / any browser)
export function useTabBrand(info, suffix = '') {
  const name = info && info.name
  const logo = info && info.logo_url
  useEffect(() => {
    if (name) document.title = name + suffix
    const links = Array.from(document.querySelectorAll('link[rel~="icon"]'))
    if (!links.length) { const l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); links.push(l) }
    links.forEach(l => {
      if (l.dataset.phOrig === undefined) l.dataset.phOrig = l.getAttribute('href') || ''
      if (logo) {
        l.removeAttribute('type'); l.removeAttribute('sizes')
        l.setAttribute('href', logoIcon(logo, 96, false))
      } else if (l.dataset.phOrig) {
        l.setAttribute('href', l.dataset.phOrig)
      }
    })
  }, [name, logo, suffix])
}
