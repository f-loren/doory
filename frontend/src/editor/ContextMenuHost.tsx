import { QueryClientContext } from '@tanstack/react-query'
import { Bookmark } from 'lucide-react'
import { useContext } from 'react'
import { clubTemplatesApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import { currentMyTemplatesOwner, saveMyTemplate } from '@/lib/myTemplates'
import { useLocale } from '@/i18n/useLocale'
import { contextMenuItems } from './contextMenuItems'
import { useEditor, useEditorState } from './context'
import { selectionTemplate } from './panels/templateOps'
import { stillsOnly } from './stillsOnly'
import { t } from './strings'
import { Menu } from './ui/Menu'

/** Right-click menu built from the command registry. */
export function ContextMenuHost() {
  useLocale()
  const editor = useEditor()
  const queries = useContext(QueryClientContext)
  const menu = useEditorState((s) => s.ui.contextMenu)
  const selection = useEditorState((s) => s.selection)
  // Built on every render (not memoized), so the labels follow a language change.
  const items = menu ? contextMenuItems(editor, selection) : []

  // From the page, not `selection.objects`: in a multi-selection those are placed relative to its centre.
  const selected = menu && selection.pageId ? (editor.getPage(selection.pageId)?.objects.filter((object) => selection.ids.includes(object.id)) ?? []) : []

  function saveSelectionAsTemplate(): void {
    const box = editor.activeView()?.canvas.getActiveObject()?.getBoundingRect()
    if (!box || selected.length === 0) return
    const templateDocument = selectionTemplate(selected, box)
    const title = `${editor.state.title?.trim() || t.untitled} (${t.templates.selection})`
    if (stillsOnly(editor)) {
      editor.assets
        .persistInline(templateDocument)
        .then((document) => clubTemplatesApi.create({ title: title.slice(0, 200), is_private: true, document }))
        .then(() => {
          void queries?.invalidateQueries({ queryKey: qk.clubTemplates.all })
          editor.toast(t.templates.savedSelection, 'success')
        })
        .catch(() => editor.toast(t.templates.selectionFailed, 'error'))
      return
    }
    const result = saveMyTemplate(currentMyTemplatesOwner(), { title, document: templateDocument })
    if (result.ok) editor.toast(t.templates.savedSelection, 'success')
    else if (result.reason === 'too-large') editor.toast(t.templates.selectionTooLarge, 'error')
    else editor.toast(t.templates.saveFailed, 'error')
  }

  if (menu && selected.length > 0) {
    items.push({ id: 'my-template-sep', separator: true })
    items.push({ id: 'my-template.save', label: t.templates.saveSelection, icon: <Bookmark size={16} />, onSelect: saveSelectionAsTemplate })
  }

  if (!menu) return null
  return <Menu label={t.context.copy} items={items} at={{ x: menu.x, y: menu.y }} onClose={() => editor.patchUi({ contextMenu: null })} />
}
