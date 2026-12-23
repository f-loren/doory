import { msg } from '@/i18n/catalog'
import { ArrowRight, Images, LayoutGrid, Lightbulb } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LazyCreateDesignDialog } from '@/features/create/LazyCreateDesignDialog'
import { ClubTemplateCard } from '@/features/club/templates/ClubTemplateCard'
import { useClubTemplateActions, useClubTemplates } from '@/features/club/templates/useClubTemplates'
import clubStyles from '@/features/club/templates/ClubTemplates.module.css'
import { useClubLibrary } from '@/features/photoSeries/usePhotos'
import { DesignTile } from '@/features/dashboard/DesignTile'
import { RestoreProjectButton } from '@/features/landing/LocalDesignsStrip'
import bunny from '@/assets/bunny-sticker.webp'
import { createUrl, presetParts } from '@/features/presets'
import { useSizePresets } from '@/lib/sizePresets'
import { noteUsedSize, useSizeChoices, yourSizes } from '@/lib/sizePresets/choices'
import { TemplateCard } from '@/features/templates/TemplateCard'
import { useDesignsList, useTemplatesList } from '@/lib/api/hooks'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, EmptyState, LinkButton, Skeleton } from '@/ui'
import styles from './pageStyles.module.css'
import homeStyles from './HomePage.module.css'

function TileSkeletons({ count }: { count: number }) {
  return (
    <ul className={styles.grid} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className={styles.skeletonCard}>
          <Skeleton height="10rem" radius="var(--radius-lg)" />
          <Skeleton width="60%" height={16} />
        </li>
      ))}
    </ul>
  )
}

/** The club's own sizes: Instagram first, then print; the fanzine is laid out in another program, so its sizes close the row. */
const CLUB_ORDER = ['instagram-carousel-3-4', 'instagram-portrait', 'instagram-post', 'instagram-story', 'a3', 'a4', 'a5', 'a5-spread']
const rank = (id: string): number => (CLUB_ORDER.includes(id) ? CLUB_ORDER.indexOf(id) : CLUB_ORDER.length)

export default function HomePage() {
  const catalogue = useSizePresets()
  const choices = useSizeChoices()
  const [dialog, setDialog] = useState<'sizes' | 'custom' | null>(null)
  usePageTitle(msg("Home"))
  const recent = useDesignsList({ ordering: '-updated_at', page_size: 8 })
  const starred = useDesignsList({ starred: true, ordering: '-updated_at', page_size: 4 })
  const templates = useTemplatesList({ page_size: 8 })
  const { club } = useClubTemplates()
  const clubActions = useClubTemplateActions()
  const library = useClubLibrary().data === true
  const recentItems = recent.data?.pages[0]?.results ?? []
  const starredItems = starred.data?.pages[0]?.results ?? []
  const templateItems = templates.data?.pages[0]?.results ?? []
  const quickPresets = [...yourSizes(catalogue, choices)].sort((a, b) => rank(a.id) - rank(b.id))
  const hasMoreSizes = catalogue.presets.length > quickPresets.length

  return (
    <div className={styles.page}>
      <section aria-labelledby="quick-create" className={homeStyles.hero}>
        <div className={homeStyles.heroHead}>
          <h1 id="quick-create" className={homeStyles.heroTitle}>
            {msg("Create a design")}</h1>
          <div className={homeStyles.heroLinks}>
            <button type="button" onClick={() => setDialog('custom')}>{msg("Custom size")}</button>
            <Link to="/dashboard/templates">{msg("Start from a template")}</Link>
            {library ? <LinkButton to="/dalle-foto" variant="secondary" leftIcon={<Images size={16} aria-hidden="true" />}>{msg("Start from the photos")}</LinkButton> : null}
            <LinkButton to="/dashboard/inspo" variant="secondary" leftIcon={<Lightbulb size={16} aria-hidden="true" />}>{msg("Inspo")}</LinkButton>
          </div>
        </div>
        <ul className={homeStyles.chips}>
          {quickPresets.map((preset) => {
            const { name, detail } = presetParts(preset)
            const wide = preset.width >= preset.height
            return (
              <li key={preset.id}>
                <Link to={createUrl({ presetId: preset.id })} className={homeStyles.chip} onClick={() => noteUsedSize(preset.id)}>
                  <span className={homeStyles.shapeBox} aria-hidden="true">
                    <span className={homeStyles.shape} style={{ aspectRatio: `${preset.width} / ${preset.height}`, ...(wide ? { width: '100%' } : { height: '100%' }) }} />
                  </span>
                  <span className={homeStyles.chipName}>{name}</span>
                  <span className={homeStyles.chipSize}>{detail}</span>
                </Link>
              </li>
            )
          })}
          {hasMoreSizes ? (
            <li>
              <button type="button" className={`${homeStyles.chip} ${homeStyles.allSizes}`} onClick={() => setDialog('sizes')}>
                <span className={homeStyles.shapeBox} aria-hidden="true">
                  <LayoutGrid size={24} />
                </span>
                <span className={homeStyles.chipName}>{msg("All sizes")}</span>
                <span className={homeStyles.chipSize}>{catalogue.presets.length} {msg("sizes")}</span>
              </button>
            </li>
          ) : null}
        </ul>
        <LazyCreateDesignDialog open={dialog !== null} onClose={() => setDialog(null)} initialTab={dialog === 'custom' ? 'custom' : 'sizes'} />
        <img className={homeStyles.bunny} src={bunny} alt="" width={523} height={713} draggable={false} />
      </section>

      {club.length > 0 ? (
        <section aria-labelledby="club-templates" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 id="club-templates" className={styles.sectionTitle}>
              {msg('Club templates')}
            </h2>
            <Link to="/dashboard/templates">{msg('View all')}</Link>
          </div>
          <ul className={clubStyles.strip}>
            {club.slice(0, 8).map((template) => (
              <li key={template.id}>
                <ClubTemplateCard template={template} actions={clubActions} compact />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="recent" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 id="recent" className={styles.sectionTitle}>
            {msg("Recent designs")}</h2>
          <div className={styles.sectionActions}>
            <RestoreProjectButton quiet />
            <Link to="/dashboard/designs">{msg("View all")}</Link>
          </div>
        </div>
        {recent.isPending ? (
          <TileSkeletons count={4} />
        ) : recent.isError ? (
          <EmptyState compact title={msg("Your designs didn’t load")} role="alert" action={<Button onClick={() => void recent.refetch()}>{msg("Try again")}</Button>} />
        ) : recentItems.length === 0 ? (
          <p className={homeStyles.none}>{msg("Designs you make show up here.")}</p>
        ) : (
          <ul className={`${styles.grid} ${styles.row}`}>
            {recentItems.map((design) => (
              <li key={design.id}>
                <DesignTile design={design} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {starredItems.length > 0 ? (
        <section aria-labelledby="starred" className={styles.section}>
          <h2 id="starred" className={styles.sectionTitle}>
            {msg("Starred")}</h2>
          <ul className={styles.grid}>
            {starredItems.map((design) => (
              <li key={design.id}>
                <DesignTile design={design} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {templateItems.length > 0 && club.length === 0 ? (
        <section aria-labelledby="start-template" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 id="start-template" className={styles.sectionTitle}>
              {msg("Start from a template")}</h2>
            <Link to="/dashboard/templates" className={homeStyles.more}>
              {msg("Browse templates ")}<ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <ul className={`${styles.grid} ${styles.row}`}>
            {templateItems.map((template) => (
              <li key={template.id}>
                <TemplateCard template={template} frame={4 / 3} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
