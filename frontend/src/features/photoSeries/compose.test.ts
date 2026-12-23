import { util } from 'fabric'
import { describe, expect, it } from 'vitest'
import { registerBuiltinKinds } from '@/editor/engine/objects/builtinKinds'
import { createImageGridSpec } from '@/editor/grids/model'
import type { DocObject, DocPage, DoryDocument } from '@/types/document'
import { composeTemplate, photoTemplate, type Series, seriesDocument, soloPage } from './compose'
import { fillPage, type Photo, readSpots } from './spots'

registerBuiltinKinds()

const photo = (n: number, width = 3000, height = 2000): Photo => ({ id: String(n), assetId: `asset-${n}`, url: `/media/photo-${n}.jpg`, thumb: `/media/thumb-${n}.webp`, width, height, name: `Photo ${n}` })
const photos = (count: number) => Array.from({ length: count }, (_, i) => photo(i + 1))
const at = (id: string, left: number, top: number, width: number, height: number, extra: Partial<DocObject> = {}): DocObject => ({ id, type: 'rect', originX: 'left', originY: 'top', left, top, width, height, strokeWidth: 0, ...extra })
const picture = (id: string, left: number, top: number, width: number, height: number, src: string, extra: Partial<DocObject> = {}) => at(id, left, top, width / 2, height / 2, { type: 'image', src, scaleX: 2, scaleY: 2, ...extra })
const empty = (id: string, left: number, top: number, width: number, height: number, extra: Partial<DocObject> = {}) => at(id, left, top, width, height, { isPlaceholder: true, ...extra })
const page = (id: string, objects: DocObject[], background: DocPage['background'] = { type: 'solid', color: '#f3f1ea' }): DocPage => ({ id, background, objects })
const doc = (...pages: DocPage[]): DoryDocument => ({ schemaVersion: 1, width: 1080, height: 1440, unit: 'px', pages })
const title = at('title', 100, 1200, 800, 100, { type: 'textbox', text: 'Uscita' })

const compose = async (template: DoryDocument, list: Photo[]) => composeTemplate((await photoTemplate(template))!, list)
const shape = ({ pages }: Series) => pages.map((one) => one.photos.map(({ photo: { id } }) => id).join('+') || '-')

describe('places for photos', () => {
  it('finds photos and empty frames, and leaves marks, drawings, textures and clips alone', async () => {
    const [{ spots }] = await readSpots(
      doc(
        page('p', [
          picture('texture', 0, 0, 1080, 1440, '/media/club/files/paper.jpg', { locked: true }),
          picture('low', 100, 900, 800, 400, '/media/club/files/b.jpeg?v=1'),
          picture('right', 600, 104, 400, 400, '/media/club/files/a.jpg'),
          empty('left', 80, 100, 400, 400),
          picture('logo', 40, 40, 300, 300, '/media/club/files/logo.svg'),
          picture('stamp', 40, 1300, 100, 100, '/media/club/files/stamp.jpg'),
          picture('clip', 0, 0, 900, 900, '/media/poster.webp', { videoSrc: '/media/clip.mp4' }),
          title,
        ]),
      ),
    )
    expect(spots.map(({ path }) => path[0])).toEqual([3, 2, 1]) // left, right, low
  })

  it('takes the page background as a photo only when there is no other', async () => {
    const behind = { type: 'image', src: '/media/club/files/sky.jpg', fit: 'cover', offsetX: 12 } as const
    const [alone, withFrame] = await readSpots(doc(page('a', [title], behind), page('b', [empty('e', 0, 0, 500, 500)], behind)))
    expect(alone.spots.map(({ kind }) => kind)).toEqual(['background'])
    expect(withFrame.spots.map(({ kind }) => kind)).toEqual(['frame'])
    expect(fillPage(alone, photos(1)).background).toMatchObject({ type: 'image', src: '/media/photo-1.jpg', fit: 'cover', offsetX: undefined })
  })

  it('keeps the box of a photo in the template and crops the new one to it, also in a turned group', async () => {
    const inside = picture('in', -200, -100, 400, 200, '/media/club/files/a.jpg', { maskShape: 'circle' })
    const group: DocObject = { id: 'g', type: 'group', originX: 'center', originY: 'center', left: 540, top: 700, width: 400, height: 200, scaleX: 2, scaleY: 2, angle: 90, objects: [inside] }
    const [read] = await readSpots(doc(page('p', [group])))
    expect(read.spots[0].frame.cx).toBeCloseTo(540)
    expect(read.spots[0].frame.cy).toBeCloseTo(700)
    expect(read.spots[0].frame.width).toBeCloseTo(800)
    expect(read.spots[0].frame.angle).toBeCloseTo(90)
    const [{ objects }] = fillPage(read, [photo(1, 1000, 1000)]).objects as unknown as { objects: DocObject[] }[]
    const filled = objects[0] as unknown as Record<string, number>
    expect(objects[0]).toMatchObject({ id: 'in', left: -200, top: -100, maskShape: 'circle', assetId: 'asset-1', cropX: 0, cropY: 250 })
    expect([filled.width * filled.scaleX, filled.height * filled.scaleY]).toEqual([400, 200])
  })

  it('puts the photo of a frame inside a group where the frame is, however the group stands', async () => {
    const slot = { cx: 540, cy: 670, width: 400, height: 300, angle: 30 }
    const child = picture('framed', -200, -200, 400, 300, '/media/club/files/a.jpg', { slot, originX: 'center', originY: 'center' })
    for (const stands of [{}, { angle: 30, scaleX: 0.5, scaleY: 0.5 }, { flipX: true }]) {
      const group = at('group', 540, 720, 800, 600, { type: 'group', originX: 'center', originY: 'center', objects: [child], ...stands })
      const [one] = await readSpots(doc(page('p', [group])))
      const made = fillPage(one, [photo(1)]).objects[0]
      const m = (o: DocObject) => util.composeMatrix({ translateX: o.left as number, translateY: o.top as number, angle: (o.angle as number) ?? 0, scaleX: (o.scaleX as number) ?? 1, scaleY: (o.scaleY as number) ?? 1, flipX: o.flipX === true, flipY: o.flipY === true })
      const { translateX, translateY, scaleX, scaleY, angle } = util.qrDecompose(util.multiplyTransformMatrices(m(made), m((made.objects as DocObject[])[0])))
      expect([translateX, translateY, angle, scaleX, scaleY].map((n) => Number(n.toFixed(4)))).toEqual([540, 670, 30, 0.15, 0.15])
    }
  })

  it('keeps the shadow of a photo as large as it was', async () => {
    const shadow = { color: '#000', blur: 10, offsetX: 4, offsetY: 40 }
    const [one] = await readSpots(doc(page('p', [picture('a', 0, 0, 800, 600, '/media/club/files/a.jpg', { shadow })])))
    const [made] = fillPage(one, [photo(1, 1200, 900)]).objects
    const scale = made.scaleX as number
    expect((made.shadow as typeof shadow).offsetY * scale).toBeCloseTo(40 * 2)
    expect((made.shadow as typeof shadow).blur * scale).toBeCloseTo(10 * 2)
  })

  it('reads frames a few pixels out of line as one row', async () => {
    const order = async (left: number, right: number) => (await readSpots(doc(page('p', [empty('right', 600, right, 400, 400), empty('left', 80, left, 400, 400)]))))[0].spots.map(({ path }) => path[0])
    expect(await order(109, 107)).toEqual([1, 0])
    expect(await order(100, 29)).toEqual([1, 0]) // 71 px apart, less than a twentieth of 1440
    expect(await order(101, 29)).toEqual([0, 1])
  })

  it('fills an empty frame like the editor: whole photo, kept covering a frame of the same shape', async () => {
    const [read] = await readSpots(doc(page('p', [empty('e', 100, 100, 400, 800, { rx: 40, ry: 40, field: { key: 'foto', label: 'Foto' } })])))
    const [object] = fillPage(read, [photo(1, 1000, 1000)]).objects
    expect(object).toMatchObject({ id: 'e', type: 'image', left: 300, top: 500, width: 1000, height: 1000, scaleX: 0.8, field: { key: 'foto', label: 'Foto' } })
    expect(object.slot).toMatchObject({ cx: 300, cy: 500, width: 400, height: 800, mask: 'rounded', radius: 0.1 })
    expect(object.isPlaceholder).toBeUndefined()
  })

  it('fills the cells of a grid in order and empties the ones left over', async () => {
    const grid = createImageGridSpec('two-columns')
    const old = grid.cells.map((cell, i) => picture(`old-${i}`, 0, 0, 10, 10, '/media/club/files/x.jpg', { gridCellId: cell.gridCellId }))
    const [read] = await readSpots(doc(page('p', [{ id: 'g', type: 'group', originX: 'left', originY: 'top', left: 0, top: 0, width: 1000, height: 600, imageGrid: grid, objects: old }])))
    expect(read.spots.map(({ kind }) => kind)).toEqual(['cell', 'cell'])
    const [{ objects }] = fillPage(read, photos(1)).objects as unknown as { objects: DocObject[] }[]
    expect(objects.map(({ src }) => src)).toEqual(['/media/photo-1.jpg'])
  })
})

describe('a series from a template', () => {
  const cover = page('cover', [picture('c', 0, 0, 1080, 900, '/media/club/files/c.jpg'), title])
  const inner = page('inner', [empty('i', 100, 100, 880, 1000)])
  const pair = page('pair', [empty('x', 0, 0, 500, 1000), empty('y', 540, 0, 500, 1000)])
  const closing = page('closing', [title])

  it.each([
    [1, ['1', '-']],
    [2, ['1', '2', '-']],
    [3, ['1', '2', '3', '-']], // not enough for the pair: it goes, and the photo gets a page
    [4, ['1', '2', '3+4', '-']],
    [6, ['1', '2', '3+4', '5', '6', '-']],
  ])('places %i photos before the closing page', async (count, expected) => {
    expect(shape(await compose(doc(cover, inner, pair, closing), photos(count)))).toEqual(expected)
  })

  it('repeats a template of one page, and gives extra photos a plain page when no page fits them', async () => {
    expect(shape(await compose(doc(inner), photos(3)))).toEqual(['1', '2', '3'])
    const made = await compose(doc(cover, closing), photos(2))
    expect(shape(made)).toEqual(['1', '2', '-'])
    expect(made).toMatchObject({ extra: 1, dropped: 0, empty: 0, closing: true })
    expect(made.pages[1].page.background).toEqual({ type: 'solid', color: '#f3f1ea' })
  })

  it('never leaves the photo of another project on a cover with more places than photos', async () => {
    const { pages, empty: places } = await compose(doc(page('two', [picture('a', 0, 0, 1000, 600, '/media/club/files/a.jpg'), picture('b', 0, 700, 1000, 600, '/media/club/files/b.jpg'), title])), photos(1))
    expect(JSON.stringify(pages[0].page)).not.toContain('club/files')
    expect(pages[0].page.objects).toHaveLength(2)
    expect(places).toBe(1)
  })

  it('says when a template has no place for a photo', async () => {
    expect(await photoTemplate(doc(closing))).toBeNull()
  })

  it('makes a document whose pages and objects all have their own ids, and whose sizes hold', async () => {
    const made = seriesDocument((await compose({ ...doc(inner), unit: 'mm' }, photos(3))).pages, { unit: 'mm', meta: { presetId: 'x' } })
    const ids = made.pages.flatMap((one) => [one.id, ...one.objects.map(({ id }) => id)])
    expect(new Set(ids).size).toBe(6)
    expect(made).toMatchObject({ width: 1080, height: 1440, unit: 'mm', meta: { presetId: 'x' } })
    expect(made.pages[2].width).toBeUndefined()
  })
})

describe('photo on its own page', () => {
  const size = { width: 1080, height: 1440 }
  it('shows it whole inside the margin, whatever its shape', () => {
    for (const one of [photo(1), photo(2, 2000, 3000), photo(3, 9000, 1000)]) {
      const { page: made, photos: [{ frame }] } = soloPage(one, size, { fit: 'whole', background: '#ffffff' })
      expect(made.objects[0]).toMatchObject({ cropX: 0, cropY: 0, width: one.width, height: one.height, left: 540, top: 720 })
      expect(frame.width).toBeLessThanOrEqual(960.001)
      expect(frame.height).toBeLessThanOrEqual(1320.001)
      expect(frame.width / frame.height).toBeCloseTo(one.width / one.height)
    }
  })
  it('fills the page with a photo that can still be moved', () => {
    const [object] = soloPage(photo(1), size, { fit: 'fill', background: '#ffffff' }).page.objects
    expect(object.slot).toMatchObject({ width: 1080, height: 1440 })
    expect((object.width as number) * (object.scaleX as number)).toBeGreaterThanOrEqual(1080)
  })
})
