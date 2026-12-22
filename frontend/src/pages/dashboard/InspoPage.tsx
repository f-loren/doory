import { msg } from '@/i18n/catalog'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, FileUp } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'
import { inspoApi } from '@/lib/api'
import { usePageTitle } from '@/lib/usePageTitle'
import { Button, Skeleton } from '@/ui'
import pageStyles from './pageStyles.module.css'
import styles from './InspoPage.module.css'

const NewDesignFromFigma = lazy(() => import('@/features/figmaImport/NewDesignFromFigma').then((m) => ({ default: m.NewDesignFromFigma })))

/** The ids are the server's (`apps/assets/inspo.py`). */
const SITES = [
  { id: 'typographicposters', name: 'typo/graphic posters', about: 'Archive of typographic posters', url: 'https://www.typographicposters.com/' },
  { id: 'visuelle', name: 'Visuelle', about: 'Visual identities and photography', url: 'https://visuelle.co.uk/' },
  { id: 'type01', name: 'TYPE01', about: 'Lettering and typographic posters', url: 'https://type-01.com/' },
  { id: 'itsnicethat', name: 'It’s Nice That', about: 'Posters, illustration and zines', url: 'https://www.itsnicethat.com/media/poster' },
  { id: 'peopleofprint', name: 'People of Print', about: 'Risograph printing', url: 'https://peopleofprint.com/' },
] as const

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const

/** A site with a picture of its own, loaded from the site and linked to its page there; without one, its name in large type. */
function SiteTile({ site, pictures }: { site: (typeof SITES)[number]; pictures: boolean }) {
  // Never kept: opening the page again asks for another picture. The second try is for the day's first opening, when
  // the server may still be reading the site for someone else and has no picture to show meanwhile.
  const { data, isLoading } = useQuery({ queryKey: ['inspo', site.id], queryFn: ({ signal }) => inspoApi.picture(site.id, signal), enabled: pictures, retry: 1, retryDelay: 3000, staleTime: Infinity, gcTime: 0 })
  const [broken, setBroken] = useState(false)
  const picture = broken ? undefined : data

  return (
    <li className={styles.tile} data-site={site.id}>
      <a href={picture?.page_url ?? site.url} {...NEW_TAB} className={styles.picture} tabIndex={-1} aria-hidden="true">
        {picture ? (
          <img src={picture.image_url} alt="" onError={() => setBroken(true)} />
        ) : isLoading ? (
          <Skeleton height="100%" radius="0" />
        ) : (
          <span className={styles.big}>{site.name}</span>
        )}
      </a>
      <div className={styles.text}>
        <a href={site.url} {...NEW_TAB} className={styles.name}>
          {site.name}
          <ExternalLink size={16} aria-hidden="true" />
        </a>
        <p>{msg(site.about)}</p>
        {picture ? (
          <a href={picture.page_url} {...NEW_TAB} className={styles.credit} title={picture.title || undefined}>
            {picture.title || msg('Page of the picture')}
          </a>
        ) : null}
      </div>
    </li>
  )
}

export default function InspoPage() {
  usePageTitle(msg('Inspo'))
  const { config } = useAuth()
  const pictures = config.features.inspo_images === true
  const [importing, setImporting] = useState(false)

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.heading}>
        <h1 className={pageStyles.title}>{msg('Inspo')}</h1>
        <p className={pageStyles.lead}>
          {pictures ? `${msg('A new picture every time you open this page.')} ` : null}
          {msg('The sites open in another tab.')}
        </p>
      </header>
      <ul className={styles.grid}>
        {SITES.map((site) => (
          <SiteTile key={site.id} site={site} pictures={pictures} />
        ))}
        <li className={styles.tile} data-site="figma">
          <a href="https://www.figma.com/community" {...NEW_TAB} className={styles.figma}>
            <span className={styles.big}>Figma Community</span>
            <span className={styles.figmaText}>
              {msg('Templates to edit: pick one, export it as SVG and open it in Doory')}
              <ExternalLink size={16} aria-hidden="true" />
            </span>
          </a>
          <Button variant="secondary" fullWidth leftIcon={<FileUp size={18} />} onClick={() => setImporting(true)}>
            {msg('Import from Figma')}
          </Button>
        </li>
      </ul>
      {importing ? (
        <Suspense fallback={null}>
          <NewDesignFromFigma onClose={() => setImporting(false)} />
        </Suspense>
      ) : null}
    </div>
  )
}
