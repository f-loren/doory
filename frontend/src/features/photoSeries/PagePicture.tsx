import { useEffect, useState } from 'react'
import type { DocPage } from '@/types/document'
import type { Size } from './compose'
import styles from './PhotoSeries.module.css'

interface Pictures {
  get(page: DocPage, size: Size, signal: AbortSignal): Promise<string>
}

export function PagePicture({ page, size, previews }: { page: DocPage; size: Size; previews: Pictures | null }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const { width, height } = size
  useEffect(() => {
    if (!previews) return
    const interest = new AbortController()
    previews.get(page, { width, height }, interest.signal).then(
      (made) => {
        if (interest.signal.aborted || !made) return
        setUrl(made)
        setFailed(false)
      },
      () => !interest.signal.aborted && setFailed(true),
    )
    return () => interest.abort()
  }, [previews, page, width, height])
  if (failed) return <span className={styles.noPicture}>Anteprima non riuscita</span>
  // The page as it was, until the new one is drawn, is better than a blank sheet.
  return url ? <img src={url} alt="" draggable={false} className={styles.pagePicture} /> : null
}
