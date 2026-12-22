import { msg } from '@/i18n/catalog'
import { ClubTemplatesPage } from '@/features/club/templates/ClubTemplatesPage'
import { useClub } from '@/features/club/templates/useClubTemplates'
import { TemplatesBrowser } from '@/features/templates/TemplatesBrowser'
import { usePageTitle } from '@/lib/usePageTitle'
import styles from './pageStyles.module.css'

export default function DashboardTemplatesPage() {
  return useClub() ? <ClubTemplatesPage /> : <CatalogTemplatesPage />
}

function CatalogTemplatesPage() {
  usePageTitle(msg("Start from a template"))
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <h1 className={styles.title}>{msg("Templates")}</h1>
        <p className={styles.lead}>{msg("Open a template to preview it, then add a copy to your designs.")}</p>
      </header>
      <TemplatesBrowser showMine />
    </div>
  )
}
