import { useQueries } from '@tanstack/react-query'
import { migrateDocument } from '@/editor/engine/migrations'
import { useClubTemplates } from '@/features/club/templates/useClubTemplates'
import { clubTemplatesApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import { photoTemplate } from './compose'

/**
 * The club's templates and this member's own that have places for photos, ready to be filled.
 * shortcut: reads every template to know which ones have places; with hundreds of them the server should say it in the list.
 */
export function usePhotoTemplates() {
  const { club, mine } = useClubTemplates()
  return useQueries({
    queries: [...club, ...mine].map((template) => ({
      queryKey: [...qk.clubTemplates.all, 'photos', template.id, template.updated_at],
      queryFn: async () => {
        const document = migrateDocument((await clubTemplatesApi.get(template.id)).document)
        return { template, document, pages: await photoTemplate(document) }
      },
      staleTime: Infinity,
    })),
    combine: (results) => ({
      loading: results.some(({ isPending }) => isPending),
      templates: results.flatMap(({ data }) => (data?.pages ? [{ ...data, pages: data.pages }] : [])),
    }),
  })
}

export type PhotoTemplate = ReturnType<typeof usePhotoTemplates>['templates'][number]
