import { QueryClientContext } from '@tanstack/react-query'
import { useContext } from 'react'
import { FigmaImportDialog as ImportWindow } from '@/features/figmaImport/FigmaImportDialog'
import { saveForClub } from '@/features/figmaImport/saveForClub'
import { storePictures, storingProblem } from '@/features/figmaImport/storePictures'
import { msg } from '@/i18n/catalog'
import { qk } from '@/lib/api/keys'
import { type DoryDocument, MAX_PAGES } from '@/types/document'
import { useEditor } from '../context'
import { applyTemplate } from '../panels/templateOps'
import { stillsOnly } from '../stillsOnly'
import { t } from '../strings'

/** The import window in the editor: the files become new pages after the active one. */
export function FigmaImportDialog() {
  const editor = useEditor()
  const queries = useContext(QueryClientContext)

  const add = async (document: DoryDocument, title: string, asTemplate: boolean): Promise<string | null> => {
    try {
      const noRoom = () => editor.getDocument().pages.length + document.pages.length > MAX_PAGES
      if (noRoom()) return t.templates.noRoom
      const stored = await storePictures(editor.assets, document)
      if (asTemplate) {
        // The design may have filled up during the uploads: it must not leave a template behind at every try.
        if (noRoom()) return t.templates.noRoom
        // Before the pages: if it fails, trying again must not add them twice.
        await saveForClub(title, document, { document: stored }, editor.fonts)
        void queries?.invalidateQueries({ queryKey: qk.clubTemplates.all })
        editor.toast(msg('Template saved'), 'success')
      }
      // Read again: with live editing the design may have changed during the uploads.
      const applied = noRoom() ? null : applyTemplate(editor.getDocument(), editor.state.activePageId, stored, 'add-all')
      if (!applied) return t.templates.noRoom
      editor.applyDocument(applied.doc, { label: t.history.applyTemplate, activePageId: applied.activePageId })
      editor.closeDialog()
      editor.view.scrollToPage(applied.activePageId)
      editor.announce(t.templates.applied(title))
      editor.toast(t.templates.applied(title), 'success', { label: t.templates.undo, run: () => void editor.undo() })
      return null
    } catch (error) {
      return storingProblem(error)
    }
  }

  return <ImportWindow fonts={editor.fonts} userFonts={editor.userFonts} action={msg('Add as new pages')} club={stillsOnly(editor)} onClose={() => editor.closeDialog()} onImport={add} />
}
