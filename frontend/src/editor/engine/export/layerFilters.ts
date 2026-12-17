import type { DocObject, DocPage } from '@/types/document'
import { childrenOf, walkObjects } from '../docOps'

const CITATION_RE = /^(?:\[\s*)?citazion[ei](?:\s*\])?(?:\b|$)|\[\s*citazion[ei]\s*\]/i
const CREDITS_RE = /^(?:\[\s*)?credit[io](?:\s*\])?(?:\b|$)|\[\s*credit[io]\s*\]/i

const PX_PER_MM = 96 / 25.4
const A5_W_PX = 148 * PX_PER_MM
const A5_H_PX = 210 * PX_PER_MM
const A5_SPREAD_W_PX = 296 * PX_PER_MM

export interface EditorialBlockPresence {
  hasCitations: boolean
  hasCredits: boolean
}

export interface EditorialFilterOptions {
  hideCitations?: boolean
  hideCredits?: boolean
}

export function isCitationName(name: unknown): boolean {
  return typeof name === 'string' && CITATION_RE.test(name.trim())
}

export function isCreditsName(name: unknown): boolean {
  return typeof name === 'string' && CREDITS_RE.test(name.trim())
}

export type EditorialTag = 'citazione' | 'crediti'

/** Returns the editorial block kind if the object/group name is tagged for export filtering. */
export function editorialTagOf(name: unknown): EditorialTag | null {
  if (isCitationName(name)) return 'citazione'
  if (isCreditsName(name)) return 'crediti'
  return null
}

/** Cycles a layer name through untagged -> `[citazione]` -> `[crediti]` -> untagged. */
export function cycleEditorialTag(name: string | undefined, fallbackLabel: string): string {
  const current = editorialTagOf(name)
  const raw = (name?.trim() || fallbackLabel.trim() || 'Livello')
    .replace(/^\[\s*(?:citazion[ei]|credit[io])\s*\]\s*/i, '')
    .replace(/\s*\[\s*(?:citazion[ei]|credit[io])\s*\]\s*/gi, ' ')
    .trim()
  const base = raw && !editorialTagOf(raw) ? raw : fallbackLabel.trim() && !editorialTagOf(fallbackLabel) ? fallbackLabel.trim() : 'Blocco'
  if (current === null) return `[citazione] ${base}`
  if (current === 'citazione') return `[crediti] ${base}`
  return base
}

export function isA5PortraitSize(size: { width: number; height: number }): boolean {
  return Math.abs(size.width - A5_W_PX) <= 3 && Math.abs(size.height - A5_H_PX) <= 3
}

export function isA5SpreadSize(size: { width: number; height: number }): boolean {
  return Math.abs(size.width - A5_SPREAD_W_PX) <= 4 && Math.abs(size.height - A5_H_PX) <= 3
}

/** Scans the selected pages (including nested groups) for layers named `citazione` or `crediti`. */
export function detectEditorialBlocks(pages: readonly { page: DocPage }[]): EditorialBlockPresence {
  let hasCitations = false
  let hasCredits = false
  for (const { page } of pages) {
    walkObjects(page.objects, (obj) => {
      if (!hasCitations && isCitationName(obj.name)) hasCitations = true
      if (!hasCredits && isCreditsName(obj.name)) hasCredits = true
    })
    if (hasCitations && hasCredits) break
  }
  return { hasCitations, hasCredits }
}

function filterObjects(objects: readonly DocObject[], opts: EditorialFilterOptions, depth = 0): DocObject[] {
  if (depth > 32) return objects as DocObject[]
  let changed = false
  const out: DocObject[] = []
  for (const obj of objects) {
    const drop = (opts.hideCitations && isCitationName(obj.name)) || (opts.hideCredits && isCreditsName(obj.name))
    if (drop) {
      changed = true
      continue
    }
    const children = childrenOf(obj)
    if (Array.isArray(obj.objects) && children.length > 0) {
      const nextChildren = filterObjects(children, opts, depth + 1)
      if (nextChildren !== children) {
        changed = true
        out.push({ ...obj, objects: nextChildren })
        continue
      }
    }
    out.push(obj)
  }
  return changed ? out : (objects as DocObject[])
}

/** Returns shallow-cloned pages with matching editorial blocks removed; leaves the live document untouched. */
export function filterExportPages(
  pages: readonly { page: DocPage; index: number }[],
  opts: EditorialFilterOptions,
): { page: DocPage; index: number }[] {
  if (!opts.hideCitations && !opts.hideCredits) return pages as { page: DocPage; index: number }[]
  return pages.map((entry) => {
    const nextObjects = filterObjects(entry.page.objects, opts)
    if (nextObjects === entry.page.objects) return entry
    return { ...entry, page: { ...entry.page, objects: nextObjects } }
  })
}
