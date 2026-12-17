import { Link } from 'react-router-dom'
import { ClubBackPill } from '@/features/club/ClubBackPill'
import { Logo } from '@/ui'
import styles from './EditorHomeLink.module.css'

/** Logo mark in the editor top bar: back to the dashboard (signed in) or the landing page, beside a discrete FrameClub exit pill. */
export function EditorHomeLink({ to }: { to: '/dashboard' | '/' }) {
  return (
    <div className={styles.group}>
      <Link to={to} className={styles.link} aria-label={to === '/dashboard' ? 'Back to your dashboard' : 'Doory home'}>
        <Logo variant="mark" height={28} />
      </Link>
      <ClubBackPill variant="editor" />
    </div>
  )
}
