import { Check, ChevronRight } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { DocPage } from '@/types/document'
import { useEditor } from '../../context'
import { usePageSnapshot } from '../../workspace/useSnapshot'
import styles from './phone.module.css'

/*
 * The parts of the export window on a phone, on the club's instance: the pages to look at and choose, and one row per
 * thing to do. The dialog keeps the state and what the buttons do.
 */

function PageTile({ page, index, chosen, onToggle }: { page: DocPage; index: number; chosen: boolean; onToggle?: () => void }) {
  const editor = useEditor()
  const size = editor.pageSizeOf(page.id)
  const url = usePageSnapshot(page, size)
  const picture = <span className={styles.picture} style={{ aspectRatio: `${size.width / size.height}` }}>{url ? <img src={url} alt="" draggable={false} /> : null}</span>
  if (!onToggle) return <div className={styles.tile}>{picture}</div>
  return (
    <label className={`${styles.tile} ${chosen ? styles.on : styles.off}`}>
      <input type="checkbox" checked={chosen} onChange={onToggle} aria-label={`Pagina ${index + 1}`} />
      {picture}
      <span className={styles.badge} aria-hidden="true">
        {chosen ? <Check size={15} /> : null}
        {index + 1}
      </span>
    </label>
  )
}

/** The pages in a row to swipe; a tap leaves one out or takes it back. */
export function PagePicker({ pages, chosen, onToggle }: { pages: DocPage[]; chosen: ReadonlySet<number>; onToggle: (index: number) => void }) {
  return (
    <div className={styles.tiles} role="group" aria-label="Pagine">
      {pages.map((page, index) => (
        <PageTile key={page.id} page={page} index={index} chosen={chosen.has(index)} onToggle={pages.length > 1 ? () => onToggle(index) : undefined} />
      ))}
    </div>
  )
}

interface RowProps {
  icon: ReactNode
  title: string
  hint: string
  tone?: 'ok' | 'bad'
  /** Something to press at the end of a row that says how an action went. */
  children?: ReactNode
}

function RowBody({ icon, title, hint, tone, children }: RowProps) {
  return (
    <>
      <span className={`${styles.rowIcon} ${tone ? styles[tone] : ''}`} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.rowText}>
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      {children}
    </>
  )
}

export function StatusRow({ testId, ...row }: RowProps & { testId?: string }) {
  return (
    <div className={styles.row} role="status" data-testid={testId}>
      <RowBody {...row} />
    </div>
  )
}

export function ActionRow({ icon, title, hint, ...rest }: Omit<RowProps, 'tone' | 'children'> & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'>) {
  return (
    <button type="button" className={styles.row} {...rest}>
      <RowBody icon={icon} title={title} hint={hint}>
        {rest['aria-expanded'] === undefined ? null : <ChevronRight size={18} className={styles.chevron} aria-hidden="true" />}
      </RowBody>
    </button>
  )
}
