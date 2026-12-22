import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AssetManager } from '@/editor/engine/assets'
import { FontManager } from '@/editor/engine/fonts'
import { UserFonts } from '@/editor/fonts/userFonts'
import { useClub } from '@/features/club/templates/useClubTemplates'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { assetToRef, createUserFontsService } from '@/features/editor/adapters/services'
import { msg } from '@/i18n/catalog'
import { assetsApi, designsApi, fontsApi } from '@/lib/api'
import { qk } from '@/lib/api/keys'
import type { DoryDocument } from '@/types/document'
import { useToast } from '@/ui'
import { FigmaImportDialog } from './FigmaImportDialog'
import { saveForClub } from './saveForClub'
import { storePictures, storingProblem } from './storePictures'

/** What the window needs outside the editor, where there is no editor to lend its fonts and uploads. */
function createTools() {
  const list = fontsApi.list
  const fonts = new FontManager((query) => list(query))
  const userFonts = new UserFonts(fonts)
  userFonts.attach({ list, mine: createUserFontsService() })
  const assets = new AssetManager({ resolveSrc: async (src) => src, uploadAsset: async (file, options) => assetToRef(await assetsApi.upload(file, options)) })
  return { fonts, userFonts, assets }
}

/** The import window on the dashboard: the files become a new design, which opens. */
export function NewDesignFromFigma({ onClose }: { onClose(): void }) {
  const navigate = useNavigate()
  const { toast } = useToast()
  const client = useQueryClient()
  const club = useClub()
  // Kept for as long as the window is open: after a failure the pictures already uploaded aren't sent again.
  const [{ fonts, userFonts, assets }] = useState(createTools)

  const create = async (document: DoryDocument, title: string, asTemplate: boolean): Promise<string | null> => {
    try {
      const { width, height } = document
      const design = await designsApi.create({ title, width, height, document: await storePictures(assets, document) })
      if (asTemplate) {
        // The design is there by now: a failure here must not have it made a second time.
        try {
          await saveForClub(title, document, { design: design.id }, fonts)
          void client.invalidateQueries({ queryKey: qk.clubTemplates.all })
          toast({ title: msg('Template saved'), description: title, variant: 'success' })
        } catch (error) {
          toast({ title: msg('Couldn’t save the template'), description: errorMessage(error), variant: 'error' })
        }
      }
      navigate(`/design/${design.id}`)
      return null
    } catch (error) {
      return storingProblem(error)
    }
  }

  return <FigmaImportDialog fonts={fonts} userFonts={userFonts} action={msg('Create the design')} club={club} onClose={onClose} onImport={create} />
}
