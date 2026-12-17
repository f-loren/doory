import { describe, expect, it } from 'vitest'
import type { DocObject, DocPage } from '@/types/document'
import { cycleEditorialTag, detectEditorialBlocks, editorialTagOf, filterExportPages, isA5PortraitSize, isA5SpreadSize } from './layerFilters'

function makePage(id: string, objects: DocObject[]): { page: DocPage; index: number } {
  return {
    index: 0,
    page: { id, background: { type: 'solid', color: '#ffffff' }, objects },
  }
}

describe('editorial layer filters', () => {
  it('detects citations and credits at top level and inside groups', () => {
    const pages = [
      makePage('p1', [
        { id: 't1', type: 'textbox', name: 'Titolo' },
        { id: 'g1', type: 'group', name: 'Footer', objects: [{ id: 'c1', type: 'textbox', name: 'Crediti foto' }] },
      ]),
      makePage('p2', [{ id: 'q1', type: 'textbox', name: '[Citazione] Pasolini' }]),
    ]
    expect(detectEditorialBlocks(pages)).toEqual({ hasCitations: true, hasCredits: true })
  })

  it('ignores ordinary layers without matching names', () => {
    const pages = [makePage('p1', [{ id: 't1', type: 'textbox', name: 'Testo principale' }])]
    expect(detectEditorialBlocks(pages)).toEqual({ hasCitations: false, hasCredits: false })
  })

  it('filters matching top-level and nested objects without mutating the source document', () => {
    const childCredit: DocObject = { id: 'c1', type: 'textbox', name: 'crediti' }
    const childBody: DocObject = { id: 'b1', type: 'textbox', name: 'Didascalia' }
    const group: DocObject = { id: 'g1', type: 'group', name: 'Piede', objects: [childBody, childCredit] }
    const quote: DocObject = { id: 'q1', type: 'group', name: 'Citazioni finali', objects: [{ id: 'qt', type: 'textbox' }] }
    const source = [makePage('p1', [group, quote])]

    const filtered = filterExportPages(source, { hideCitations: true, hideCredits: true })
    expect(filtered[0].page.objects).toHaveLength(1)
    expect((filtered[0].page.objects[0].objects as DocObject[]).map((o) => o.id)).toEqual(['b1'])
    // Source remains untouched
    expect(source[0].page.objects).toHaveLength(2)
    expect(source[0].page.objects[0].objects as DocObject[]).toHaveLength(2)
  })

  it('recognizes A5 portrait and A5 spread pixel sizes', () => {
    expect(isA5PortraitSize({ width: 559, height: 794 })).toBe(true)
    expect(isA5PortraitSize({ width: 1080, height: 1440 })).toBe(false)
    expect(isA5SpreadSize({ width: 1119, height: 794 })).toBe(true)
    expect(isA5SpreadSize({ width: 559, height: 794 })).toBe(false)
  })

  it('cycles editorial tags cleanly without duplicating prefixes', () => {
    expect(editorialTagOf('[citazione] Nota')).toBe('citazione')
    expect(editorialTagOf('crediti')).toBe('crediti')
    expect(editorialTagOf('Titolo')).toBeNull()

    const step1 = cycleEditorialTag('Nota finale', 'Nota finale')
    expect(step1).toBe('[citazione] Nota finale')
    const step2 = cycleEditorialTag(step1, 'Nota finale')
    expect(step2).toBe('[crediti] Nota finale')
    const step3 = cycleEditorialTag(step2, 'Nota finale')
    expect(step3).toBe('Nota finale')
  })
})
