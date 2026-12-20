import { ChevronLeft } from 'lucide-react'
import { useContext } from 'react'
import { AuthContext } from '@/features/auth/AuthProvider'
import { inFrame } from './frame'
import styles from './ClubBackPill.module.css'

function safeClubUrl(raw?: string): string | null {
  const value = raw?.trim() ?? ''
  if (!value) return null
  return value.startsWith('https://') || value.startsWith('http://') ? value : null
}

/** Return pill to FrameClub Home; renders nothing when `club_home_url` is unset or Doory sits in the Home frame. */
export function ClubBackPill({ variant, className }: { variant: 'dashboard' | 'editor'; className?: string }) {
  const auth = useContext(AuthContext)
  const href = safeClubUrl(auth?.config.club_home_url)
  if (!href || inFrame()) return null // in the frame the Home already has its own way back
  const cls = [styles.pill, variant === 'editor' ? styles.editor : styles.dashboard, className].filter(Boolean).join(' ')
  return (
    <a href={href} className={cls} title="Torna a FrameClub" aria-label="Torna a FrameClub">
      <ChevronLeft size={variant === 'editor' ? 14 : 16} strokeWidth={2.2} aria-hidden="true" />
      <span>FrameClub</span>
    </a>
  )
}
