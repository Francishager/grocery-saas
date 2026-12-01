import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { X } from 'lucide-react'

type Announcement = { id: string; title: string; message: string; imageUrl: string | null; ctaLabel: string | null; ctaPath: string | null; frequencyHours: number }

export default function PublicAnnouncementPopup() {
  const location = useLocation()
  const [announcement, setAnnouncement] = useState<Announcement | null>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    setVisible(false); setAnnouncement(null)
    fetch(`/api/public/announcements/active?path=${encodeURIComponent(location.pathname)}`)
      .then(response => response.ok ? response.json() : { announcement: null })
      .then(data => {
        const item = data.announcement as Announcement | null
        if (cancelled || !item) return
        const seenUntil = Number(localStorage.getItem(`jibusales-public-popup-${item.id}`) || 0)
        if (seenUntil > Date.now()) return
        setAnnouncement(item)
        timer = setTimeout(() => { if (!cancelled) setVisible(true) }, 2800)
      }).catch(() => {})
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [location.pathname])
  useEffect(() => {
    if (!visible) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [visible, announcement])
  const dismiss = () => {
    if (announcement) localStorage.setItem(`jibusales-public-popup-${announcement.id}`, String(Date.now() + Math.max(1, announcement.frequencyHours || 24) * 60 * 60 * 1000))
    setVisible(false)
  }
  if (!visible || !announcement) return null
  return <div className="public-popup-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) dismiss() }}><section className="public-popup" role="dialog" aria-modal="true" aria-labelledby="public-popup-title"><button type="button" className="public-popup-close" onClick={dismiss} aria-label="Close announcement"><X size={19} /></button>{announcement.imageUrl && <img className="public-popup-image" src={announcement.imageUrl} alt="" />}
    <div className="public-popup-content"><span className="public-eyebrow">JibuSales update</span><h2 id="public-popup-title">{announcement.title}</h2><p>{announcement.message}</p>{announcement.ctaPath && announcement.ctaLabel && <Link className="public-button" to={announcement.ctaPath} onClick={dismiss}>{announcement.ctaLabel}</Link>}</div>
  </section></div>
}
