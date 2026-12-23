import { useQueries, useQuery } from '@tanstack/react-query'
import { useClub } from '@/features/club/templates/useClubTemplates'
import { isApiError, stockApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import type { Asset } from '@/types/api'
import type { Photo } from './spots'

/** The most photos the club's Home hands over at once; more would be longer than any post. */
export const MAX_PHOTOS = 60

/** Whether this is a club's instance with its photo archive connected. */
export function useClubLibrary() {
  return useQuery({
    queryKey: qk.stockProviders,
    queryFn: stockApi.providers,
    select: ({ providers }) => providers.some(({ name }) => name === 'library'),
    enabled: useClub(),
    staleTime: Infinity,
  })
}

/** The photos named in the address, in order: `?foto=12,15,18`. The ids are the library's (see docs/integrations/stock-media.md). */
export function photoIds(value: string | null): string[] {
  return [...new Set((value ?? '').split(',').filter((id) => /^[\w-]{1,64}$/.test(id)))].slice(0, MAX_PHOTOS)
}

/** The server downloads each photo from the archive: three at a time, so the others' requests get through too. */
let free = 3
const waiting: (() => void)[] = []
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (free > 0) free -= 1
  else await new Promise<void>((resolve) => waiting.push(resolve))
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else free += 1
  }
}

const toPhoto = (id: string, asset: Asset): Photo => ({ id, assetId: asset.id, url: asset.url, thumb: asset.thumb_url || asset.url, width: asset.width, height: asset.height, name: asset.name })

/** The longest side of an upload's small picture (`make_thumbnail` on the server). */
const THUMB_SIDE = 480

/** The same photo from its small picture: the pages are laid out alike, without decoding every original. */
export function small(photo: Photo): Photo {
  if (photo.thumb === photo.url) return photo
  const scale = Math.min(1, THUMB_SIDE / Math.max(photo.width, photo.height))
  return { ...photo, url: photo.thumb, width: Math.max(1, Math.floor(photo.width * scale)), height: Math.max(1, Math.floor(photo.height * scale)) }
}

/** Private to its author, or taken out of the archive since it was chosen. */
const isGone = (error: unknown): boolean => isApiError(error) && error.isNotFound

/** Brings the chosen photos of the club into this member's uploads; one already there isn't downloaded again. */
export function usePhotos(ids: string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: [...qk.clubPhotos, id],
      queryFn: () => inTurn(() => stockApi.importPhoto({ provider: 'library', id })).then((asset) => toPhoto(id, asset)),
      staleTime: Infinity,
      retry: (count: number, error: Error) => isApiError(error) && (error.isRateLimited || error.isNetwork || error.status >= 500) && count < 2,
      retryDelay: (_count: number, error: Error) => (isApiError(error) && error.retryAfter !== null ? error.retryAfter * 1000 : 1500),
    })),
    combine: (results) => {
      const failed = results.filter(({ isError, isFetching, error }) => isError && !isFetching && !isGone(error))
      return {
        photos: results.flatMap(({ data }) => (data ? [data] : [])),
        loading: results.filter(({ isError, isFetching, data }) => !data && (isFetching || !isError)).length,
        missing: results.filter(({ isFetching, error }) => !isFetching && isGone(error)).length,
        /** Which of `ids` did not arrive, for a reason that may pass. */
        failed: failed.map((result) => results.indexOf(result)),
        /** This member's uploads are full: trying again won't help before some are deleted. */
        full: failed.some(({ error }) => isApiError(error) && error.code === 'quota_exceeded'),
        retry: () => failed.forEach((result) => void result.refetch()),
      }
    },
  })
}
