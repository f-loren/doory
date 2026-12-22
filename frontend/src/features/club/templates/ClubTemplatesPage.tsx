import { LayoutTemplate, Search } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthProvider'
import { TemplateCard } from '@/features/templates/TemplateCard'
import { useMyTemplates } from '@/features/templates/useMyTemplates'
import { msg } from '@/i18n/catalog'
import { flattenPages, useTemplatesList } from '@/lib/api/hooks'
import { myTemplatesOwner } from '@/lib/myTemplates'
import { useDebouncedValue } from '@/lib/useDebouncedValue'
import { usePageTitle } from '@/lib/usePageTitle'
import type { ClubTemplate } from '@/types/api'
import { Button, EmptyState, Input, Skeleton } from '@/ui'
import pageStyles from '@/pages/dashboard/pageStyles.module.css'
import { ClubTemplateCard } from './ClubTemplateCard'
import { useClubTemplateActions, useClubTemplates } from './useClubTemplates'
import styles from './ClubTemplates.module.css'

/** The Templates page of a club: the club's first, then this member's own, and the ones that come with Doory folded away. */
export function ClubTemplatesPage() {
  usePageTitle(msg('Templates'))
  const [text, setText] = useState('')
  const wanted = text.trim().toLowerCase()
  const q = useDebouncedValue(text.trim(), 300)
  const { query, club, mine, removed } = useClubTemplates()
  const actions = useClubTemplateActions()
  const catalogue = useTemplatesList({ q: q || undefined })
  const doory = flattenPages(catalogue.data)
  const { user } = useAuth()
  const left = useMyTemplates(myTemplatesOwner(user?.id)).length
  const matching = (templates: ClubTemplate[]) => templates.filter((template) => template.title.toLowerCase().includes(wanted))
  const grid = (templates: ClubTemplate[], none: ReactNode) =>
    templates.length === 0 ? (
      <p className={styles.none}>{none}</p>
    ) : (
      <ul className={styles.grid}>
        {templates.map((template) => (
          <li key={template.id}>
            <ClubTemplateCard template={template} actions={actions} />
          </li>
        ))}
      </ul>
    )
  const nothing = wanted ? msg('No templates match') : null

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <h1 className={pageStyles.title}>{msg('Templates')}</h1>
        <Input wrapperClassName={styles.search} label={msg('Search templates')} hideLabel type="search" placeholder={msg('Search templates')} leftIcon={<Search size={16} />} value={text} onChange={(event) => setText(event.target.value)} />
      </header>

      {query.isPending ? (
        <ul className={styles.grid} aria-label={msg('Loading templates')}>
          {Array.from({ length: 4 }, (_, index) => (
            <li key={index}>
              <Skeleton height="13rem" radius="var(--radius-lg)" />
            </li>
          ))}
        </ul>
      ) : query.isError ? (
        <EmptyState icon={<LayoutTemplate size={28} />} title={msg('Templates didn’t load')} description={msg('Check your connection and try again.')} role="alert" action={<Button onClick={() => void query.refetch()}>{msg('Try again')}</Button>} />
      ) : (
        <>
          <section className={pageStyles.section} aria-labelledby="club-templates">
            <div className={styles.head}>
              <h2 id="club-templates" className={pageStyles.sectionTitle}>
                {msg('Club templates')}
              </h2>
              <p className={styles.meta}>{msg('everyone sees and uses them')}</p>
            </div>
            {grid(matching(club), nothing ?? msg('None yet. Open a design and choose “Save as template”: the others find it here.'))}
          </section>
          <section className={pageStyles.section} aria-labelledby="own-templates">
            <div className={styles.head}>
              <h2 id="own-templates" className={pageStyles.sectionTitle}>
                {msg('Only mine')}
              </h2>
              <p className={styles.meta}>{msg('only you see them, on every device')}</p>
            </div>
            {grid(matching(mine), nothing ?? msg('None yet. When you save a template, choose “Only me” to keep it here.'))}
            {left > 0 ? (
              <p className={styles.none}>
                {msg('Some templates are still only in this browser.')} <Link to="/dashboard/my-templates">{msg('See them')}</Link>
              </p>
            ) : null}
          </section>
        </>
      )}

      <details className={styles.fold} open={q !== '' && doory.length > 0}>
        <summary>
          {msg('Doory’s templates')}
          {catalogue.data ? ` (${catalogue.data.pages[0].count})` : ''}
        </summary>
        <ul className={pageStyles.grid}>
          {doory.map((template) => (
            <li key={template.id}>
              <TemplateCard template={template} frame={1} />
            </li>
          ))}
        </ul>
        {catalogue.hasNextPage ? (
          <Button variant="secondary" loading={catalogue.isFetchingNextPage} onClick={() => void catalogue.fetchNextPage()}>
            {msg('Load more templates')}
          </Button>
        ) : null}
      </details>

      {removed.length > 0 ? (
        <details className={styles.fold}>
          <summary>
            {msg('Removed templates')} ({removed.length})
          </summary>
          <ul className={styles.removed}>
            {removed.map((template) => (
              <li key={template.id}>
                <span className={styles.name}>{template.title}</span>
                <Button size="sm" variant="secondary" aria-label={msg('Put {title} back', { title: template.title })} loading={actions.working === template.id} onClick={() => void actions.putBack(template)}>
                  {msg('Put back')}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}
