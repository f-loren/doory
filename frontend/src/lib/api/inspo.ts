import type { InspoPicture } from '@/types/api'
import { http } from './client'

export const inspoApi = {
  /** A random picture of one of the Inspo page's sites; 502 when the site gives none. */
  picture: (site: string, signal?: AbortSignal) => http.get<InspoPicture>(`/inspo/${site}/`, { signal }),
}
