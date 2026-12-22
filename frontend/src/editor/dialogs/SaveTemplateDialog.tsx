import { useEffect, useState } from 'react'
import { SaveTemplateDialog as SaveDesignAsTemplate } from '@/features/club/templates/SaveTemplateDialog'
import { designsApi } from '@/lib/api'
import type { DoryDocument } from '@/types/document'
import { useEditor } from '../context'
import { assertSaveable } from '../engine/assets'
import { pageSize } from '../engine/docOps'
import { THUMBNAIL_WIDTH } from '../engine/persistence'
import { canvasToBlob, renderPageToCanvas } from '../engine/render'

/**
 * “Save as template” in the editor. The template gets the document as it is on screen, with a fresh picture: what the
 * server has of the design may be older while autosave or the live connection catches up.
 */
export function SaveTemplateDialog() {
  const editor = useEditor()
  const [doc] = useState(() => editor.getDocument())
  const size = pageSize(doc, doc.pages[0])
  const [picture] = useState(() =>
    renderPageToCanvas(doc.pages[0], size, editor.loadContext, { multiplier: Math.min(1, THUMBNAIL_WIDTH / size.width) })
      .then((canvas) => canvasToBlob(canvas, 'image/webp', 0.85))
      .catch(() => null), // no preview: the design's stored picture is used
  )
  const [preview, setPreview] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    let gone = false
    void picture.then((blob) => {
      if (gone || !blob) return
      url = URL.createObjectURL(blob)
      setPreview(url)
    })
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [picture])

  async function current(): Promise<DoryDocument> {
    const document = await editor.assets.persistInline(doc)
    assertSaveable(document)
    // The server copies the design's picture, and autosave sends a new one only now and then.
    const blob = await picture
    if (blob) await designsApi.uploadThumbnail(editor.designId, blob)
    return document
  }

  return (
    <SaveDesignAsTemplate
      design={{ id: editor.designId, title: editor.state.title, ...size, preset: doc.meta?.presetId ?? '', page_count: doc.pages.length, thumbnail_url: preview }}
      current={current}
      onClose={() => editor.closeDialog()}
    />
  )
}
