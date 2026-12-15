import { msg } from '@/i18n/catalog'
import { REPO_URL } from '@/lib/links'
import styles from './AuthorCredit.module.css'

/**
 * The attribution the Attribution Assurance License (LICENSE) asks every copy of Doory to display. This copy has no
 * marketing footer, so the sign-in page and the dashboard carry it. Keep it visible.
 */
export function AuthorCredit() {
  return (
    <p className={styles.credit}>
      {msg("Doory by Siam, creator and maintainer of Doory ·")}{' '}
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
        github.com/shaongitbd/doory</a>{' '}
      {msg("· Released under the Attribution Assurance License. No ads. No watermarks.")}</p>
  )
}
