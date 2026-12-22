import { pageSize } from '@/editor/engine/docOps'
import type { FontManager } from '@/editor/engine/fonts'
import { THUMBNAIL_WIDTH } from '@/editor/engine/persistence'
import { canvasToBlob, renderPageToCanvas } from '@/editor/engine/render'
import { clubTemplatesApi } from '@/lib/api'
import type { DoryDocument } from '@/types/document'

/**
 * Puts the imported pages among the club's templates, with a picture of the first one: `document` has its own pictures
 * inside, `source` is what the server stores, a design just made of it or the document with its pictures uploaded.
 */
export async function saveForClub(title: string, document: DoryDocument, source: { design: string } | { document: DoryDocument }, fonts: FontManager): Promise<void> {
  const template = await clubTemplatesApi.create({ title, is_private: false, ...source })
  const size = pageSize(document, document.pages[0])
  try {
    const canvas = await renderPageToCanvas(document.pages[0], size, { resolveSrc: async (src) => src, ensureFonts: (uses) => fonts.ensure(uses) }, { multiplier: Math.min(1, THUMBNAIL_WIDTH / size.width) })
    await clubTemplatesApi.uploadThumbnail(template.id, await canvasToBlob(canvas, 'image/webp', 0.85))
  } catch (error) {
    // The template is there and works: it only shows a blank sheet in the list.
    console.error(error)
  }
}
