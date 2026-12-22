import { t } from '../strings'
import { setBrandText } from '../engine/text/brandText'
import { registerPalette } from '../ui/swatches'
import type { BrandKit } from '@/types/api'

let unregister: (() => void) | null = null

/**
 * Gives new text the active brand kit's fonts and colour, and makes its colours a "Brand colors" row in every colour picker, or removes
 * the row when there is no kit (or it has no colours). Pickers read the registry, so this is the only call needed.
 */
export function setBrandPalette(kit: BrandKit | null): void {
  setBrandText(kit)
  unregister?.()
  unregister = null
  if (!kit || kit.colors.length === 0) return
  unregister = registerPalette({ id: 'brand', label: t.brand.palette(kit.name), order: -10, colors: kit.colors.map((c) => c.hex) })
}
