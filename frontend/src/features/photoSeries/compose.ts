import { cloneObjects } from '@/editor/engine/docOps'
import { normalizeSizes } from '@/editor/engine/pageSizes'
import { newId } from '@/lib/document'
import { type DocPage, type DoryDocument, SCHEMA_VERSION } from '@/types/document'
import { coverCrop, fillPage, type Frame, inSlot, type Photo, pictureOf, readSpots, type SpotPage } from './spots'

export interface Size {
  width: number
  height: number
}

/** How "Solo foto" lays a photo on its page. */
export interface SoloLook {
  fit: 'whole' | 'fill'
  background: string
}

/** One page of the series: what it draws, and where each photo is, so it can be tapped. */
export interface SeriesPage {
  page: DocPage
  size: Size
  photos: { photo: Photo; frame: Frame }[]
}

/** A template with the photos in it, and what had to give for them to fit. */
export interface Series {
  pages: SeriesPage[]
  /** Photos that got a page of their own, beyond the template's places. */
  extra: number
  /** Pages of the template left out: there weren't enough photos for them. */
  dropped: number
  /** Places still empty on the first page. */
  empty: number
  /** Whether a page without photos ends it. */
  closing: boolean
}

/** Instagram takes this many pictures in one post. */
export const CAROUSEL_MAX = 20

/** One photo on a page of its own: whole with a margin around, or filling the page. */
export function soloPage(photo: Photo, size: Size, look: SoloLook): SeriesPage {
  const { width, height } = size
  const [cx, cy] = [width / 2, height / 2]
  const fill = look.fit === 'fill'
  const margin = Math.round(Math.min(width, height) / 18)
  const scale = Math.min((width - 2 * margin) / photo.width, (height - 2 * margin) / photo.height)
  const picture = fill
    ? inSlot(photo, { cx, cy, width, height, angle: 0 })
    : { ...pictureOf(photo), left: cx, top: cy, ...coverCrop(photo, photo.width * scale, photo.height * scale) }
  const frame = { cx, cy, width: fill ? width : photo.width * scale, height: fill ? height : photo.height * scale, angle: 0 }
  return {
    page: { id: `solo:${photo.id}`, background: { type: 'solid', color: look.background }, objects: [{ id: `photo:${photo.id}`, ...picture }] },
    size,
    photos: [{ photo, frame }],
  }
}

function withPhotos(from: SpotPage, photos: Photo[], id: string): SeriesPage {
  return {
    page: { ...fillPage(from, photos), id },
    size: from.size,
    photos: photos.map((photo, i) => ({ photo, frame: from.spots[i].frame })),
  }
}

/**
 * The template's pages with the photos in reading order. The first page and those without photos always stay; a page that
 * would keep empty places goes. Photos left over get a page each, like the template's inner page for one photo, before a
 * closing page without photos.
 */
export function composeTemplate(template: SpotPage[], photos: Photo[]): Series {
  const left = [...photos]
  const pages: SeriesPage[] = []
  template.forEach((source, index) => {
    const wanted = source.spots.length
    if (wanted > left.length && index > 0) return
    pages.push(withPhotos(source, left.splice(0, wanted), source.page.id))
  })
  const dropped = template.length - pages.length
  const empty = template[0].spots.length - pages[0].photos.length
  const closing = template.length > 1 && template[template.length - 1].spots.length === 0
  const single = template.find((source, index) => source.spots.length === 1 && (index > 0 || template.length === 1))
  const plain = template[0].page.background
  const extra = left.map((photo) =>
    single ? withPhotos(single, [photo], `${single.page.id}:${photo.id}`) : soloPage(photo, template[0].size, { fit: 'whole', background: plain.type === 'solid' ? plain.color : '#ffffff' }),
  )
  pages.splice(closing ? pages.length - 1 : pages.length, 0, ...extra)
  return { pages, extra: extra.length, dropped, empty, closing }
}

/** What a template offers for photos; null when it has no place for one. */
export async function photoTemplate(document: DoryDocument): Promise<SpotPage[] | null> {
  const pages = await readSpots(document)
  return pages.some(({ spots }) => spots.length > 0) ? pages : null
}

/** The document of a new design: pages and objects used twice get names of their own. */
export function seriesDocument(pages: SeriesPage[], base: Pick<DoryDocument, 'unit' | 'meta'>): DoryDocument {
  return normalizeSizes({
    schemaVersion: SCHEMA_VERSION,
    ...pages[0].size,
    ...base,
    pages: pages.map(({ page, size }) => ({ ...page, ...size, id: newId(), objects: cloneObjects(page.objects) })),
  })
}
