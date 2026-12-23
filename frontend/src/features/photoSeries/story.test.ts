import { describe, expect, it } from 'vitest'
import type { DocObject, DoryDocument } from '@/types/document'
import { type Story, toStory } from './story'

const story: Story = { width: 1080, height: 1920, presetId: 'instagram-story', safeZone: { top: 250 / 1920, bottom: 320 / 1920 } }
const box = (id: string, left: number, top: number, width: number, height: number, extra: Partial<DocObject> = {}): DocObject => ({ id, type: 'rect', originX: 'left', originY: 'top', left, top, width, height, strokeWidth: 0, ...extra })
const design = (objects: DocObject[], size = { width: 1080, height: 1440 }): DoryDocument => ({
  schemaVersion: 1,
  ...size,
  unit: 'px',
  meta: { presetId: 'instagram-carousel-3-4', brandKitId: 'club' },
  pages: [
    { id: 'a', background: { type: 'solid', color: '#ffffff' }, objects, guides: [{ orientation: 'vertical', pos: 20 }] },
    { id: 'b', background: { type: 'solid', color: '#ffffff' }, objects: [] },
  ],
})
const one = (objects: DocObject[], size?: { width: number; height: number }) => toStory(design(objects, size), new Set(['a']), story).pages[0].objects
/** Top, bottom and width of an object as shown. */
const shown = (o: DocObject) => {
  const [w, h] = [(o.width as number) * ((o.scaleX as number) ?? 1), (o.height as number) * ((o.scaleY as number) ?? 1)]
  const top = (o.top as number) - (o.originY === 'center' ? h / 2 : 0)
  return [top, top + h, w].map(Math.round)
}

describe('a carousel as stories', () => {
  it('makes a new design of the chosen pages and leaves the carousel alone', () => {
    const doc = design([box('t', 100, 100, 200, 50)])
    const before = structuredClone(doc)
    const made = toStory(doc, new Set(['b']), story)
    expect(made).toMatchObject({ width: 1080, height: 1920, meta: { presetId: 'instagram-story', brandKitId: 'club' } })
    expect(made.pages.map(({ id }) => id)).toEqual(['b'])
    expect(doc).toEqual(before)
  })

  it('keeps the page whole, in the middle of the part Instagram leaves free', () => {
    // Free from 250 to 1600: a 1440 page is a little taller, so it is centred on that part.
    expect(shown(one([box('t', 100, 0, 200, 50)])[0])).toEqual([205, 255, 200])
    // A square page fits inside it.
    expect(shown(one([box('t', 100, 0, 200, 50)], { width: 1080, height: 1080 })[0])).toEqual([385, 435, 200])
    // A story stays where it is.
    expect(shown(one([box('t', 100, 0, 200, 50)], { width: 1080, height: 1920 })[0])).toEqual([0, 50, 200])
  })

  it('takes bands and photos that reach the edge on to the edge of the story', () => {
    const [band, foot, inner, tilted] = one([box('band', 0, 0, 1080, 200), box('foot', 0, 1240, 1080, 200), box('inner', 0, 400, 1080, 200), box('tilted', 0, 0, 1080, 200, { angle: 5 })])
    expect(shown(band)).toEqual([0, 405, 1080])
    expect(shown(foot)).toEqual([1445, 1920, 1080])
    expect(shown(inner)).toEqual([605, 805, 1080])
    expect(tilted.height).toBe(200)
  })

  it('crops a full photo closer instead of stretching it', () => {
    const [photo] = one([box('p', 0, 0, 540, 720, { type: 'image', scaleX: 2, scaleY: 2, cropX: 100, cropY: 50 })])
    expect(shown(photo)).toEqual([0, 1920, 1080])
    expect(photo.scaleX).toBeCloseTo(photo.scaleY as number)
    expect(photo.cropX as number).toBeGreaterThan(100)
    expect((photo.cropX as number) + (photo.width as number)).toBeLessThanOrEqual(640)
  })

  it('leaves whole a strip of marks, and a photo that would lose over half of itself', () => {
    const strip = (height: number, src: string) => one([{ ...box('s', 0, 1440 - height, 2160, height * 2), type: 'image', src, scaleX: 0.5, scaleY: 0.5 }])[0]
    // Down to the edge there are 275 px more.
    expect(strip(300, '/media/sponsor.png')).toMatchObject({ width: 2160, height: 600 })
    expect(strip(274, '/media/sea.jpg')).toMatchObject({ width: 2160, height: 548 })
    expect(shown(strip(276, '/media/sea.jpg'))).toEqual([1369, 1920, 1080])
  })

  it('grows the frame of a photo that can be moved, and keeps it covered', () => {
    const [photo] = one([box('p', 540, 720, 3000, 2000, { type: 'image', originX: 'center', originY: 'center', scaleX: 0.72, scaleY: 0.72, slot: { cx: 540, cy: 720, width: 1080, height: 1440, angle: 0 } })])
    expect(photo.slot).toMatchObject({ cx: 540, cy: 960, width: 1080, height: 1920 })
    expect(shown(photo)[0]).toBeLessThanOrEqual(0)
    expect(shown(photo)[1]).toBeGreaterThanOrEqual(1920)
  })

  it('moves the frame of a photo inside a group with it', () => {
    const child = box('p', 0, 0, 300, 200, { type: 'image', slot: { cx: 540, cy: 720, width: 300, height: 200, angle: 0 } })
    const [group] = one([box('g', 540, 720, 300, 200, { type: 'group', originX: 'center', originY: 'center', objects: [child] })])
    expect((group.objects as DocObject[])[0].slot).toMatchObject({ cx: 540, cy: 925 })
    expect(group.top).toBe(925)
  })
})
