import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { designKind } from '@/features/presets'
import { msg } from '@/i18n/catalog'
import { clubTemplatesApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import { useSizePresets } from '@/lib/sizePresets'
import type { DesignSummary } from '@/types/api'
import type { DoryDocument } from '@/types/document'
import { Button, Dialog, Input, RadioGroup, Skeleton, Thumbnail, useToast } from '@/ui'
import styles from './ClubTemplates.module.css'

export interface SaveTemplateDialogProps {
  design: Pick<DesignSummary, 'id' | 'title' | 'width' | 'height' | 'preset' | 'page_count' | 'thumbnail_url'>
  /** The document on screen, when it may be newer than what the design has stored. */
  current?(): Promise<DoryDocument>
  onClose(): void
}

/** Saves a design as a template, or updates the template it comes from. */
export function SaveTemplateDialog({ design, current, onClose }: SaveTemplateDialogProps) {
  const { toast } = useToast()
  const client = useQueryClient()
  const catalogue = useSizePresets()
  const from = useQuery({ queryKey: qk.clubTemplates.origin(design.id), queryFn: ({ signal }) => clubTemplatesApi.origin(design.id, signal), staleTime: 0, gcTime: 0 })
  const origin = from.data ?? null
  const [what, setWhat] = useState<'update' | 'new'>('update')
  const [name, setName] = useState(design.title)
  const [who, setWho] = useState<'club' | 'me'>('club')
  const [saving, setSaving] = useState(false)
  const updating = origin !== null && what === 'update'
  const title = origin ? msg('Update the template') : msg('Save as template')

  async function save(): Promise<void> {
    setSaving(true)
    try {
      const content = { design: design.id, document: await current?.() }
      const saved = updating ? await clubTemplatesApi.update(origin.id, content) : await clubTemplatesApi.create({ title: name.trim(), is_private: who === 'me', ...content })
      void client.invalidateQueries({ queryKey: qk.clubTemplates.all })
      toast({ title: updating ? msg('Template updated') : msg('Template saved'), description: saved.title, variant: 'success' })
      onClose()
    } catch (error) {
      toast({ title: msg('Couldn’t save the template'), description: errorMessage(error), variant: 'error' })
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      size="lg"
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {msg('Cancel')}
          </Button>
          <Button loading={saving} disabled={from.isPending || (!updating && !name.trim())} onClick={() => void save()}>
            {updating ? msg('Update template') : msg('Save template')}
          </Button>
        </>
      }
    >
      <div className={styles.save}>
        <div className={styles.preview}>
          <Thumbnail src={design.thumbnail_url} alt="" aspect={Math.min(Math.max(design.width / design.height, 0.6), 1.6)} fit="contain" page={design} />
          <p className={styles.meta}>
            {designKind(design, catalogue)}, {design.page_count === 1 ? msg('1 page') : msg('{count} pages', { count: design.page_count })}
          </p>
        </div>
        <div className={styles.fields}>
          {from.isPending ? (
            <Skeleton height="10rem" radius="var(--radius-lg)" />
          ) : (
            <>
              {origin ? (
                <>
                  <p>{origin.is_private ? msg('This design comes from one of your templates.') : msg('This design comes from a club template.')}</p>
                  <RadioGroup
                    className={styles.choices}
                    legend={msg('What do you want to save?')}
                    value={what}
                    onChange={setWhat}
                    options={[
                      { value: 'update', label: msg('Update “{title}”', { title: origin.title }), description: origin.is_private ? msg('Designs already made stay as they are') : msg('It changes for everyone from now on. Designs already made stay as they are') },
                      { value: 'new', label: msg('Save as a new template'), description: msg('“{title}” stays as it is', { title: origin.title }) },
                    ]}
                  />
                  {updating && origin.changed ? <p className={styles.warning}>{msg('Somebody has updated this template since you started this design. If you update it now, yours takes the place of theirs.')}</p> : null}
                </>
              ) : null}
              {updating ? null : (
                <>
                  <Input label={msg('Name')} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
                  <RadioGroup
                    className={styles.choices}
                    legend={msg('Who sees it')}
                    value={who}
                    onChange={setWho}
                    options={[
                      { value: 'club', label: msg('The whole club'), description: msg('Everyone starts from a copy of it') },
                      { value: 'me', label: msg('Only me'), description: msg('You find it on your computer and on your phone') },
                    ]}
                  />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  )
}
