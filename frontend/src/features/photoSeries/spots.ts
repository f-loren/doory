import { util, type TMat2D } from 'fabric'
import { gridCellFrame, gridCellFrames } from '@/editor/grids/geometry'
import { readImageGridSpec } from '@/editor/grids/model'
import { pageSize } from '@/editor/engine/docOps'
import { objectCenter } from '@/editor/engine/magicResize'
import { coverSlotTransform, slotOf, validSlot } from '@/editor/engine/objects/slot'
import { deserializeObjects } from '@/editor/engine/serialization'
import type { DocObject, DocPage, DoryDocument, SlotSpec } from '@/types/document'

/*
 * Where a template takes photos, and putting one there. It all works on the document's JSON, so trying another order or
 * another template costs nothing.
 */

/** A photo of the club, already among this member's uploads. */
export interface Photo {
  id: string
  assetId: string
  url: string
  /** A small picture of it, for what is only looked at. */
  thumb: string
  width: number
  height: number
  name: string
}

/** A box on the page, in page pixels, tilted about its centre. */
export interface Frame {
  cx: number
  cy: number
  width: number
  height: number
  angle: number
}

export interface Spot {
  kind: 'background' | 'image' | 'frame' | 'cell'
  /** Indexes that lead to the object: into the page's objects, then into each group's. Empty for the page's background. */
  path: number[]
  /** Where the photo shows, for choosing it on the page. */
  frame: Frame
  /** `frame` spots: the box the photo fills. `cell` spots: which cell of the grid. */
  slot?: SlotSpec
  /** For a frame in a group: the group's place on the page, since `slot` is on the page and the object in the group. */
  group?: TMat2D
  cell?: string
}

export interface SpotPage {
  page: DocPage
  size: { width: number; height: number }
  spots: Spot[]
}

/** Pictures smaller than this part of the page are marks and icons, whatever their format. */
const MIN_AREA = 0.02
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const childrenOf = (object: DocObject): DocObject[] => (Array.isArray(object.objects) ? (object.objects as DocObject[]) : [])
const isPicture = (object: DocObject): boolean => object.type.toLowerCase() === 'image' && !object.videoSrc && !object.qr

/**
 * shortcut: a template's file says nothing about where its pictures come from, so photos are told from logos and drawings
 * by their format. When templates can mark their photos, use the mark.
 */
export const isPhotoFile = (src: unknown): boolean => typeof src === 'string' && /\.(jpe?g|webp|avif|heic)$/i.test(src.split(/[?#]/)[0])

const shownWidth = (o: DocObject): number => Math.abs(num(o.width, 0) * num(o.scaleX, 1))
const shownHeight = (o: DocObject): number => Math.abs(num(o.height, 0) * num(o.scaleY, 1))

function frameOf(object: DocObject, parent: TMat2D): Frame {
  const center = objectCenter(object)
  const m = util.multiplyTransformMatrices(parent, util.composeMatrix({ translateX: center.x, translateY: center.y, angle: num(object.angle, 0) }))
  const { angle, scaleX, scaleY, translateX, translateY } = util.qrDecompose(m)
  return { cx: translateX, cy: translateY, width: shownWidth(object) * Math.abs(scaleX), height: shownHeight(object) * Math.abs(scaleY), angle }
}

function groupMatrix(group: DocObject, parent: TMat2D): TMat2D {
  const center = objectCenter(group)
  return util.multiplyTransformMatrices(
    parent,
    util.composeMatrix({ translateX: center.x, translateY: center.y, angle: num(group.angle, 0), scaleX: num(group.scaleX, 1), scaleY: num(group.scaleY, 1), flipX: group.flipX === true, flipY: group.flipY === true }),
  )
}

async function spotsOf(page: DocPage, size: { width: number; height: number }): Promise<Spot[]> {
  const found: Spot[] = []
  const visit = async (objects: DocObject[], parent: TMat2D, above: number[]): Promise<void> => {
    for (const [index, object] of objects.entries()) {
      if (object.visible === false) continue
      const path = [...above, index]
      const slot = isPicture(object) ? validSlot(object.slot) : undefined
      const grid = readImageGridSpec(object.imageGrid)
      if (slot) found.push({ kind: 'frame', path, frame: slot, slot, ...(above.length > 0 ? { group: parent } : {}) })
      else if (object.isPlaceholder === true && above.length === 0) {
        const box = isPicture(object) ? pictureSlot(object) : await shapeSlot(object)
        found.push({ kind: 'frame', path, frame: box, slot: box })
      } else if (isPicture(object)) {
        const frame = frameOf(object, parent)
        const big = frame.width * frame.height >= MIN_AREA * size.width * size.height
        if (isPhotoFile(object.src) && object.locked !== true && big) found.push({ kind: 'image', path, frame })
      } else if (grid) {
        const m = groupMatrix(object, parent)
        const [width, height] = [num(object.width, 0), num(object.height, 0)]
        for (const cell of gridCellFrames(grid, width, height)) {
          const box: DocObject = { id: '', type: 'rect', originX: 'center', originY: 'center', left: cell.left + (cell.width - width) / 2, top: cell.top + (cell.height - height) / 2, width: cell.width, height: cell.height }
          found.push({ kind: 'cell', path, frame: frameOf(box, m), cell: cell.gridCellId })
        }
      } else if (childrenOf(object).length > 0) await visit(childrenOf(object), groupMatrix(object, parent), path)
    }
  }
  await visit(page.objects, [1, 0, 0, 1, 0, 0], [])
  // A photo behind everything is the page's photo only where there is no other: elsewhere it is a texture.
  if (found.length === 0 && page.background.type === 'image' && page.background.fit !== 'tile' && isPhotoFile(page.background.src)) {
    found.push({ kind: 'background', path: [], frame: { cx: size.width / 2, cy: size.height / 2, ...size, angle: 0 } })
  }
  // Reading order: rows a twentieth of the page apart, then left to right.
  const top = ({ frame }: Spot): number => frame.cy - frame.height / 2
  const rows: Spot[][] = []
  for (const spot of found.sort((a, b) => top(a) - top(b))) {
    const row = rows.at(-1)
    if (row && top(spot) - top(row[0]) < size.height / 20) row.push(spot)
    else rows.push([spot])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.frame.cx - b.frame.cx))
}

function pictureSlot(object: DocObject): SlotSpec {
  const slot: SlotSpec = { ...frameOf(object, [1, 0, 0, 1, 0, 0]) }
  if (object.maskShape) slot.mask = object.maskShape as SlotSpec['mask']
  if (typeof object.maskRadius === 'number') slot.radius = object.maskRadius
  if (typeof object.src === 'string') slot.src = object.src
  return slot
}

/** The editor's own reading of an empty frame: its crop shape follows from the kind of object it is. */
async function shapeSlot(object: DocObject): Promise<SlotSpec> {
  const [live] = await deserializeObjects([object], { resolveSrc: async (src) => src, ensureFonts: async () => undefined })
  const slot = slotOf(live)
  live.dispose()
  return slot
}

/** The pages of a template with the places where photos go. */
export function readSpots(document: DoryDocument): Promise<SpotPage[]> {
  return Promise.all(
    document.pages.map(async (page) => {
      const size = pageSize(document, page)
      return { page, size, spots: await spotsOf(page, size) }
    }),
  )
}

/** The part of the photo that fills a box, centred. */
export function coverCrop(photo: Photo, width: number, height: number) {
  const scale = Math.max(width / photo.width, height / photo.height)
  const [w, h] = [Math.min(photo.width, width / scale), Math.min(photo.height, height / scale)]
  return { cropX: (photo.width - w) / 2, cropY: (photo.height - h) / 2, width: w, height: h, scaleX: scale, scaleY: scale }
}

export const pictureOf = (photo: Photo) => ({ type: 'image', src: photo.url, assetId: photo.assetId, name: photo.name, originX: 'center', originY: 'center', strokeWidth: 0 })

/** The photo filling a frame, as the editor makes it: it can be moved inside the frame afterwards. */
export function inSlot(photo: Photo, slot: SlotSpec) {
  const { scale, cx, cy } = coverSlotTransform(slot, photo.width, photo.height)
  return { ...pictureOf(photo), left: cx, top: cy, width: photo.width, height: photo.height, cropX: 0, cropY: 0, scaleX: scale, scaleY: scale, angle: slot.angle, slot }
}

/** The same place on the page, for an object that sits in a group. */
function inGroup(object: ReturnType<typeof inSlot>, group: TMat2D) {
  const onPage = util.composeMatrix({ translateX: object.left, translateY: object.top, angle: object.angle, scaleX: object.scaleX, scaleY: object.scaleY })
  const { translateX, translateY, scaleX, scaleY, skewX, angle } = util.qrDecompose(util.multiplyTransformMatrices(util.invertTransform(group), onPage))
  return { ...object, left: translateX, top: translateY, angle, scaleX, scaleY: Math.abs(scaleY), skewX, flipX: false, flipY: scaleY < 0 }
}

/** A shadow is drawn at its object's scale, and another photo in the same place has another one: this keeps it as it was. */
function sameShadow(old: DocObject, scale: number): Partial<DocObject> {
  const shadow = old.shadow as { blur?: number; offsetX?: number; offsetY?: number; nonScaling?: boolean } | null | undefined
  if (!shadow || typeof shadow !== 'object' || shadow.nonScaling) return {}
  const k = Math.abs(num(old.scaleX, 1)) / Math.abs(scale)
  return { shadow: { ...shadow, blur: num(shadow.blur, 0) * k, offsetX: num(shadow.offsetX, 0) * k, offsetY: num(shadow.offsetY, 0) * k } }
}

/** What an empty frame passes on to its photo. */
const KEPT = ['id', 'opacity', 'flipX', 'flipY', 'shadow', 'field', 'locked', 'link', 'animation', 'effects', 'filters'] as const

function filled(spot: Spot, object: DocObject, photo: Photo): DocObject {
  if (spot.kind === 'frame' && spot.slot) {
    const kept = Object.fromEntries(KEPT.flatMap((key) => (object[key] === undefined ? [] : [[key, object[key]]])))
    const placed = inSlot(photo, spot.slot)
    const picture = spot.group ? inGroup(placed, spot.group) : placed
    return { ...kept, id: object.id, ...picture, ...sameShadow(object, picture.scaleX) }
  }
  if (spot.kind === 'cell') {
    const spec = readImageGridSpec(object.imageGrid)
    const [width, height] = [num(object.width, 0), num(object.height, 0)]
    const cell = spec && spot.cell ? gridCellFrame(gridCellFrames(spec, width, height), spot.cell) : null
    if (!cell) return object
    const old = childrenOf(object).find((child) => child.gridCellId === spot.cell)
    const picture: DocObject = {
      id: old?.id ?? `${object.id}:${cell.gridCellId}`,
      ...pictureOf(photo),
      ...coverCrop(photo, cell.width, cell.height),
      left: cell.left + (cell.width - width) / 2,
      top: cell.top + (cell.height - height) / 2,
      gridCellId: cell.gridCellId,
    }
    return { ...object, objects: old ? childrenOf(object).map((child) => (child === old ? picture : child)) : [...childrenOf(object), picture] }
  }
  const crop = coverCrop(photo, shownWidth(object), shownHeight(object))
  return { ...object, src: photo.url, assetId: photo.assetId, name: photo.name, ...crop, ...sameShadow(object, crop.scaleX) }
}

function replaceAt(objects: DocObject[], [index, ...rest]: number[], change: (object: DocObject) => DocObject | null): DocObject[] {
  return objects.flatMap((object, i) => {
    if (i !== index) return [object]
    if (rest.length > 0) return [{ ...object, objects: replaceAt(childrenOf(object), rest, change) }]
    const next = change(object)
    return next ? [next] : []
  })
}

/** The page with a photo in each of its places; places left over are emptied, never left with the template's own photo. */
export function fillPage({ page, spots }: SpotPage, photos: Photo[]): DocPage {
  let next = page
  spots.slice(0, photos.length).forEach((spot, i) => {
    if (spot.kind === 'background') next = { ...next, background: { ...(page.background as Extract<DocPage['background'], { type: 'image' }>), src: photos[i].url, fit: 'cover', offsetX: undefined, offsetY: undefined, scale: undefined } }
    else next = { ...next, objects: replaceAt(next.objects, spot.path, (object) => filled(spot, object, photos[i])) }
  })
  // From the last one back: taking an object out moves the ones after it.
  const left = spots.slice(photos.length).sort((a, b) => comparePaths(b.path, a.path))
  for (const spot of left) {
    if (spot.kind === 'background') next = { ...next, background: { type: 'solid', color: '#ffffff' } }
    else next = { ...next, objects: replaceAt(next.objects, spot.path, (object) => emptied(spot, object)) }
  }
  return next
}

function comparePaths(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}

function emptied(spot: Spot, object: DocObject): DocObject | null {
  if (spot.kind === 'cell') return { ...object, objects: childrenOf(object).filter((child) => child.gridCellId !== spot.cell) }
  // An empty frame stays: it isn't printed, and in the editor it is where the next photo goes.
  return object.isPlaceholder === true && !isPicture(object) ? object : null
}
