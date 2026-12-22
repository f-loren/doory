import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthProvider'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { msg } from '@/i18n/catalog'
import { clubTemplatesApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import { myTemplatesOwner } from '@/lib/myTemplates'
import type { ClubTemplate } from '@/types/api'
import { useToast } from '@/ui'
import { moveBrowserTemplates } from './moveBrowserTemplates'

const NONE: ClubTemplate[] = []

/** Whether this is a club's instance, where templates are kept on the server and shared (see `CLUB_EXPORT_ENABLED`). */
export function useClub(): boolean {
  const { config, user } = useAuth()
  return config.features.club_export === true && user !== null
}

/** The club's templates, this member's own and the ones removed; empty where there is no club. */
export function useClubTemplates() {
  const enabled = useClub()
  const { user } = useAuth()
  const query = useQuery({
    queryKey: qk.clubTemplates.list,
    queryFn: async ({ signal }) => {
      await moveBrowserTemplates(myTemplatesOwner(user?.id))
      return clubTemplatesApi.list(signal)
    },
    // Other members change them too.
    staleTime: 0,
    enabled,
  })
  const all = query.data ?? NONE
  return {
    query,
    club: all.filter((template) => !template.is_removed && !template.is_private),
    mine: all.filter((template) => !template.is_removed && template.is_private),
    removed: all.filter((template) => template.is_removed),
  }
}

/** What the menu of a template offers, with consistent toasts and undo. */
export function useClubTemplateActions() {
  const { toast } = useToast()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [working, setWorking] = useState<string | null>(null)

  async function run(template: ClubTemplate, failed: string, action: () => Promise<void>): Promise<void> {
    setWorking(template.id)
    try {
      await action()
    } catch (error) {
      toast({ title: failed, description: errorMessage(error), variant: 'error' })
    } finally {
      setWorking(null)
    }
  }
  const refresh = () => client.invalidateQueries({ queryKey: qk.clubTemplates.all })

  function setRemoved(template: ClubTemplate, removed: boolean): Promise<void> {
    return run(template, removed ? msg('Couldn’t remove the template') : msg('Couldn’t put the template back'), async () => {
      await clubTemplatesApi.setRemoved(template.id, removed)
      await refresh()
      if (removed) toast({ title: msg('Template removed'), description: template.title, action: { label: msg('Undo'), onClick: () => void setRemoved(template, false) } })
      else toast({ title: msg('Template put back'), description: template.title, variant: 'success' })
    })
  }

  return {
    working,
    use: (template: ClubTemplate) =>
      run(template, msg('Couldn’t create a design from this template'), async () => {
        const design = await clubTemplatesApi.use(template.id)
        navigate(`/design/${design.id}`)
      }),
    /** The same copy to work on; saving it as a template then offers to update this one. */
    edit: (template: ClubTemplate) =>
      run(template, msg('Couldn’t create a design from this template'), async () => {
        const design = await clubTemplatesApi.use(template.id)
        navigate(`/design/${design.id}`)
        toast({ title: msg('Change what you need, then choose “Save as template” to update it.') })
      }),
    duplicate: (template: ClubTemplate) =>
      run(template, msg('Couldn’t duplicate the template'), async () => {
        await clubTemplatesApi.create({ title: msg('{title} (copy)', { title: template.title }).slice(0, 200), is_private: template.is_private, template: template.id })
        await refresh()
        toast({ title: msg('Template duplicated'), description: template.title, variant: 'success' })
      }),
    remove: (template: ClubTemplate) => setRemoved(template, true),
    putBack: (template: ClubTemplate) => setRemoved(template, false),
  }
}
