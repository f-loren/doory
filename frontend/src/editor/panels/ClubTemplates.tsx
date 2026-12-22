import type { ReactNode } from 'react'
import { useClubTemplates } from '@/features/club/templates/useClubTemplates'
import type { ClubTemplate } from '@/types/api'
import ed from '../chrome/ed.module.css'
import { t } from '../strings'
import { Skeleton } from '../ui/Skeleton'
import stickers from './Sticker.module.css'
import styles from './Templates.module.css'

interface ClubTemplatesProps {
  /** Only the templates whose title holds these words. */
  q: string
  busy: string | null
  onPick(template: ClubTemplate, button: HTMLElement): void
}

/** The club's templates and this member's own, above the ones that come with Doory. */
export function ClubTemplates({ q, busy, onPick }: ClubTemplatesProps) {
  const { query, club, mine } = useClubTemplates()
  if (query.isPending) return <Skeleton className={styles.skel} height="8rem" />
  if (query.isError) {
    return (
      <div className={stickers.state} role="alert">
        <span>{t.templates.failed}</span>
        <button type="button" className={`${ed.btn} ${ed.ghost}`} onClick={() => void query.refetch()}>
          {t.templates.retry}
        </button>
      </div>
    )
  }
  const section = (title: string, all: ClubTemplate[], none: ReactNode) => {
    const shown = all.filter((template) => template.title.toLowerCase().includes(q.toLowerCase()))
    if (shown.length === 0 && !none) return null
    return (
      <section className={styles.club} aria-label={title}>
        <h3>{title}</h3>
        {shown.length === 0 ? <p>{none}</p> : null}
        <div className={styles.grid}>
          {shown.map((template) => (
            <button key={template.id} type="button" className={styles.clubCard} aria-label={t.templates.use(template.title)} aria-busy={busy === template.id || undefined} disabled={busy !== null} data-testid="club-template" onClick={(e) => onPick(template, e.currentTarget)}>
              <span className={styles.clubThumb}>
                {template.thumbnail_url ? <img src={template.thumbnail_url} alt="" loading="lazy" draggable={false} /> : <PageShape width={template.width} height={template.height} />}
                {template.page_count > 1 ? <span className={styles.pages}>{t.templates.pageCount(template.page_count)}</span> : null}
              </span>
              <span className={styles.clubName} title={template.title}>{template.title}</span>
            </button>
          ))}
        </div>
      </section>
    )
  }
  return (
    <>
      {section(t.templates.club, club, q ? null : t.templates.noneSaved)}
      {section(t.templates.onlyMine, mine, null)}
    </>
  )
}

/** Stands in for the picture a template does not have, such as one made from a selection. */
function PageShape({ width, height }: { width: number; height: number }) {
  return (
    <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <rect width={width} height={height} fill="var(--ed-surface)" />
    </svg>
  )
}
