import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AssetManager } from '@/editor/engine/assets'
import { FontManager } from '@/editor/engine/fonts'
import { UserFonts } from '@/editor/fonts/userFonts'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { assetToRef, createUserFontsService } from '@/features/editor/adapters/services'
import { msg } from '@/i18n/catalog'
import { assetsApi, designsApi, fontsApi } from '@/lib/api'
import type { DoryDocument } from '@/types/document'
import { FigmaImportDialog } from './FigmaImportDialog'
import { storePictures } from './storePictures'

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
  // Kept for as long as the window is open: after a failure the pictures already uploaded aren't sent again.
  const [{ fonts, userFonts, assets }] = useState(createTools)

  const create = async (document: DoryDocument, title: string): Promise<string | null> => {
    try {
      const { width, height } = document
      const design = await designsApi.create({ title, width, height, document: await storePictures(assets, document) })
      navigate(`/design/${design.id}`)
      return null
    } catch (error) {
      return errorMessage(error)
    }
  }

  return <FigmaImportDialog fonts={fonts} userFonts={userFonts} action={msg('Create the design')} onClose={onClose} onImport={create} />
}
