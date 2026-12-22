import type { BrandKit } from '@/types/api'
import type { PageBackground } from '@/types/document'
import { contrastRatio, parseColor } from '../colors'
import type { TextPreset } from '../objects/factories'
import { fontStack } from './fontStack'

/** Below this a brand colour does not read on the page (WCAG AA), so the preset's own colour stays. */
const READABLE = 4.5

let active: BrandKit | null = null

/** The kit new text takes its fonts and colour from; null: the presets' own. */
export function setBrandText(kit: BrandKit | null): void {
  active = kit
}

/** What the active brand kit changes on a new text of this style: its font, and the brand colour that reads best on a plain, opaque page. */
export function brandText(preset: TextPreset, background?: PageBackground): { fontFamily?: string; fill?: string } {
  if (!active) return {}
  const family = active.fonts.find((f) => f.role === preset)?.family
  const page = background?.type === 'solid' ? parseColor(background.color) : null
  let fill: string | undefined
  let best = READABLE
  if (page && page.a === 1) {
    for (const { hex } of active.colors) {
      const color = parseColor(hex)
      const ratio = color ? contrastRatio(color, page) : 0
      if (ratio >= best) [fill, best] = [hex, ratio]
    }
  }
  return { ...(family ? { fontFamily: fontStack(family, 'sans-serif') } : {}), ...(fill ? { fill } : {}) }
}
