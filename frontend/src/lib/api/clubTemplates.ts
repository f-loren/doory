import type { ClubTemplate, ClubTemplateDetail, ClubTemplateInput, ClubTemplateOrigin, DesignSummary } from '@/types/api'
import type { DoryDocument } from '@/types/document'
import { http } from './client'

/** The templates the members save themselves. Any member may update, remove and restore the club's. */
export const clubTemplatesApi = {
  /** Every template this member can see, removed ones included, last changed first. */
  list: (signal?: AbortSignal) => http.get<ClubTemplate[]>('/club-templates/', { signal }),
  get: (id: string) => http.get<ClubTemplateDetail>(`/club-templates/${id}/`),
  create: (input: ClubTemplateInput) => http.post<ClubTemplate>('/club-templates/', { json: input }),
  /** The template takes the content of a design; designs already made from it stay as they are. */
  update: (id: string, content: { design: string; document?: DoryDocument }) => http.patch<ClubTemplate>(`/club-templates/${id}/`, { json: content }),
  /** A picture for a template made from a document alone; one made from a design has the design's. */
  uploadThumbnail: (id: string, image: Blob) => {
    const form = new FormData()
    form.append('image', image, image.type === 'image/png' ? 'thumbnail.png' : 'thumbnail.webp')
    return http.put<ClubTemplate>(`/club-templates/${id}/thumbnail/`, { form })
  },
  setRemoved: (id: string, removed: boolean) => http.patch<ClubTemplate>(`/club-templates/${id}/`, { json: { is_removed: removed } }),
  /** A new design of this member, started from the template. */
  use: (id: string) => http.post<DesignSummary>(`/club-templates/${id}/use/`),
  /** The template `design` comes from, or null. */
  origin: async (design: string, signal?: AbortSignal) => (await http.get<ClubTemplateOrigin | undefined>('/club-templates/origin/', { query: { design }, signal })) ?? null,
}
