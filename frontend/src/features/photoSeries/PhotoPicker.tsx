import { Search, X } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAsyncList } from '@/editor/hooks/useAsyncList'
import { useDebounced } from '@/editor/hooks/useDebounced'
import { isApiError, stockApi } from '@/lib/api'
import type { StockPhoto } from '@/types/api'
import { Button, Spinner } from '@/ui'
import styles from './PhotoSeries.module.css'
import { MAX_PHOTOS } from './usePhotos'

const aspectOf = (photo: StockPhoto): number => (photo.width > 0 && photo.height > 0 ? Math.min(4, Math.max(0.4, photo.width / photo.height)) : 1.5)

/** The club's photos, newest first; the numbers say in which order they go. */
export function PhotoPicker({ chosen, onChange, onDone, withTemplate }: { chosen: string[]; onChange: (ids: string[]) => void; onDone: () => void; withTemplate: boolean }) {
  const [query, setQuery] = useState('')
  const q = useDebounced(query.trim(), 300)
  const [busy, setBusy] = useState(false)
  const list = useAsyncList<StockPhoto>(async (page) => {
    try {
      const found = await stockApi.search(q, page, { provider: 'library' })
      setBusy(false)
      return { count: found.total, next: found.next_page === null ? null : String(found.next_page), previous: null, results: found.results }
    } catch (error) {
      setBusy(isApiError(error) && error.isRateLimited)
      throw error
    }
  }, q)

  const observer = useRef<IntersectionObserver | null>(null)
  const { loadMore } = list
  const more = list.hasMore && !list.loading && !list.error && list.items.length > 0
  const end = useCallback(
    (element: HTMLDivElement | null) => {
      observer.current?.disconnect()
      if (!element || !more || typeof IntersectionObserver === 'undefined') return
      observer.current = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && loadMore(), { rootMargin: '600px' })
      observer.current.observe(element)
    },
    [more, loadMore],
  )

  // The archive may gain photos between two pages, and then repeats the last ones.
  const photos = [...new Map(list.items.map((photo) => [photo.id, photo])).values()]
  const full = chosen.length >= MAX_PHOTOS
  const count = chosen.length
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Link to="/dashboard" className={styles.icon} aria-label="Chiudi">
          <X size={22} aria-hidden="true" />
        </Link>
        <h1 className={styles.title}>Scegli le foto</h1>
      </header>
      <label className={styles.search}>
        <Search size={20} aria-hidden="true" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cerca fra le foto" aria-label="Cerca fra le foto" enterKeyHint="search" />
      </label>
      <div className={styles.body} aria-busy={list.loading || undefined}>
        <ul className={styles.wall}>
          {photos.map((photo) => {
            const place = chosen.indexOf(photo.id) + 1
            const name = photo.author ? `Foto di ${photo.author}` : 'Foto'
            return (
              <li key={photo.id} style={{ '--aspect': aspectOf(photo) } as React.CSSProperties}>
                <label className={styles.photo} data-chosen={place > 0 || undefined}>
                  <input
                    type="checkbox"
                    checked={place > 0}
                    disabled={full && place === 0}
                    aria-label={place > 0 ? `${name}, scelta numero ${place}` : name}
                    onChange={() => onChange(place > 0 ? chosen.filter((id) => id !== photo.id) : [...chosen, photo.id])}
                  />
                  <img src={photo.thumb_url} alt="" loading="lazy" draggable={false} />
                  {place > 0 ? <span className={styles.number}>{place}</span> : null}
                </label>
              </li>
            )
          })}
        </ul>
        {list.loading ? (
          <p className={styles.state} role="status">
            <Spinner size={18} /> Cerco le foto
          </p>
        ) : list.error ? (
          <div className={styles.state} role="alert">
            <p>{busy ? 'L’archivio è occupato. Aspetta un minuto e riprova.' : 'Le foto del club non arrivano.'}</p>
            <Button variant="secondary" onClick={list.items.length > 0 ? loadMore : list.reload}>
              Riprova
            </Button>
          </div>
        ) : photos.length === 0 ? (
          <p className={styles.state}>{q ? `Nessuna foto per «${q}»` : 'Non ci sono ancora foto nei Frame'}</p>
        ) : null}
        <div ref={end} />
      </div>
      <footer className={styles.foot}>
        <Button className={styles.main} disabled={count === 0} onClick={onDone}>
          {count === 0 || withTemplate ? 'Vedi le pagine' : count === 1 ? 'Vedi la pagina' : `Vedi le ${count} pagine`}
        </Button>
        <p aria-live="polite">{full ? `Al massimo ${MAX_PHOTOS} foto per volta` : count === 0 ? 'Tocca le foto nell’ordine che vuoi' : 'I numeri dicono l’ordine nel carosello'}</p>
      </footer>
    </div>
  )
}
