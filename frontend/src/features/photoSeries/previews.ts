import { FontManager } from '@/editor/engine/fonts'
import { PageSnapshots } from '@/editor/engine/snapshots'
import { UserFonts } from '@/editor/fonts/userFonts'
import { createUserFontsService } from '@/features/editor/adapters/services'
import { fontsApi } from '@/lib/api'
import type { DocPage } from '@/types/document'
import type { Size } from './compose'

/** Draws pages outside the editor, each content once: another order or template brings back pages already drawn. */
export class Previews {
  private readonly pages = new Map<string, DocPage>()
  private readonly snapshots: PageSnapshots

  constructor() {
    const list = fontsApi.list
    const fonts = new FontManager((query) => list(query))
    new UserFonts(fonts).attach({ list, mine: createUserFontsService() })
    this.snapshots = new PageSnapshots(() => ({ resolveSrc: async (src) => src, ensureFonts: (uses) => fonts.ensure(uses) }))
  }

  get(page: DocPage, size: Size, signal: AbortSignal): Promise<string> {
    const key = JSON.stringify(page)
    // Pictures are kept by page and dropped by page id: every content is a page of its own here.
    const known = this.pages.get(key) ?? { ...page, id: String(this.pages.size) }
    this.pages.set(key, known)
    return this.snapshots.get(known, size, signal)
  }

  dispose(): void {
    this.snapshots.dispose()
  }
}
