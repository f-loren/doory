import { Copy, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { designKind } from '@/features/presets'
import { msg } from '@/i18n/catalog'
import { useSizePresets } from '@/lib/sizePresets'
import { formatRelative } from '@/lib/time'
import type { ClubTemplate } from '@/types/api'
import { IconButton, Menu, MenuItem, MenuSeparator, Thumbnail } from '@/ui'
import type { useClubTemplateActions } from './useClubTemplates'
import styles from './ClubTemplates.module.css'

export interface ClubTemplateCardProps {
  template: ClubTemplate
  actions: ReturnType<typeof useClubTemplateActions>
  /** Only starts a design from it: the short row on the home page. */
  compact?: boolean
}

/** A template of the club or of this member: pressing it starts a design from a copy, the menu holds the rest. */
export function ClubTemplateCard({ template, actions, compact }: ClubTemplateCardProps) {
  const catalogue = useSizePresets()
  const { title } = template
  const when = formatRelative(template.updated_at)
  const pages = template.page_count === 1 ? msg('1 page') : msg('{count} pages', { count: template.page_count })
  const by = template.is_private ? msg('only yours, {when}', { when }) : template.author ? msg('by {author}, {when}', { author: template.author, when }) : when
  return (
    <article className={styles.card}>
      <button type="button" className={styles.open} aria-label={msg('Use the template {title}', { title })} disabled={actions.working !== null} aria-busy={actions.working === template.id || undefined} onClick={() => void actions.use(template)}>
        <Thumbnail src={template.thumbnail_url} alt="" aspect={1} fit="contain" page={template} className={styles.thumb} />
      </button>
      <div className={styles.foot}>
        <div className={styles.info}>
          <h3 className={styles.name} title={title}>
            {title}
          </h3>
          <p className={styles.meta}>
            {compact ? null : (
              <>
                {designKind(template, catalogue)}, {pages}
                <br />
              </>
            )}
            {by}
          </p>
        </div>
        {compact ? null : (
          <Menu label={msg('Actions for {title}', { title })} placement="bottom-end" trigger={<IconButton size="sm" label={msg('More actions for {title}', { title })} icon={<MoreHorizontal size={18} />} />}>
            <MenuItem icon={<Plus size={16} />} onSelect={() => void actions.use(template)}>
              {msg('Use this template')}
            </MenuItem>
            <MenuItem icon={<Pencil size={16} />} onSelect={() => void actions.edit(template)}>
              {msg('Edit the template')}
            </MenuItem>
            <MenuItem icon={<Copy size={16} />} onSelect={() => void actions.duplicate(template)}>
              {msg('Duplicate')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => void actions.remove(template)}>
              {template.is_private ? msg('Remove') : msg('Remove from the club')}
            </MenuItem>
          </Menu>
        )}
      </div>
    </article>
  )
}
