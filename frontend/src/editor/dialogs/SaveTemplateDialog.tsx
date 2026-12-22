import { useEffect, useState } from 'react'
import { SaveTemplateDialog as SaveDesignAsTemplate } from '@/features/club/templates/SaveTemplateDialog'
import { designsApi } from '@/lib/api'
import { useEditor } from '../context'
import { pageSize } from '../engine/docOps'
import { THUMBNAIL_WIDTH } from '../engine/persistence'
import { canvasToBlob, renderPageToCanvas } from '../engine/render'

/** “Save as template” in the editor: the open design is saved, with a fresh picture, before a template is made from it. */
export function SaveTemplateDialog() {
  const editor = useEditor()
  const [design] = useState(() => {
    const doc = editor.getDocument()
    return { id: editor.designId, title: editor.state.title, ...pageSize(doc, doc.pages[0]), preset: doc.meta?.presetId ?? '', page_count: doc.pages.length }
  })
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null)

  useEffect(() => {
    let url: string | null = null
    let gone = false
    const doc = editor.getDocument()
    const size = pageSize(doc, doc.pages[0])
    renderPageToCanvas(doc.pages[0], size, editor.loadContext, { multiplier: Math.min(1, THUMBNAIL_WIDTH / size.width) })
      .then((canvas) => canvasToBlob(canvas, 'image/webp', 0.85))
      .then((blob) => {
        if (gone) return
        url = URL.createObjectURL(blob)
        setPicture({ blob, url })
      })
      .catch(() => undefined) // no preview: the design's stored picture is used
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [editor])

  async function prepare(): Promise<void> {
    await editor.persistence.saveNow()
    const { status } = editor.state.save
    if (status === 'error' || status === 'conflict') throw new Error('The design could not be saved.')
    // Autosave sends a picture only now and then, so the stored one may be older than the design.
    if (picture) await designsApi.uploadThumbnail(editor.designId, picture.blob)
  }

  return <SaveDesignAsTemplate design={{ ...design, thumbnail_url: picture?.url ?? null }} prepare={prepare} onClose={() => editor.closeDialog()} />
}
