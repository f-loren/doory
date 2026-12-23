import { pageSize } from '@/editor/engine/docOps'
import { objectCenter, resizePageContent } from '@/editor/engine/magicResize'
import { clampSlotTransform, validSlot } from '@/editor/engine/objects/slot'
import type { SafeZone } from '@/lib/sizePresets'
import type { DocObject, DocPage, DoryDocument } from '@/types/document'
import { isPhotoFile } from './spots'

export interface Story {
  width: number
  height: number
  presetId: string
  /** The parts Instagram covers with its own controls, as fractions of the page. */
  safeZone: SafeZone | null
}

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

/** Placeholder frames of pictures in groups are in page coordinates, and the resize leaves them where they were. */
function moveInnerFrames(object: DocObject, k: number, dx: number, dy: number): DocObject {
  if (!Array.isArray(object.objects)) return object
  const objects = (object.objects as DocObject[]).map((child) => {
    const slot = validSlot(child.slot)
    const next = slot ? { ...child, slot: { ...slot, cx: slot.cx * k + dx, cy: slot.cy * k + dy, width: slot.width * k, height: slot.height * k } } : child
    return moveInnerFrames(next, k, dx, dy)
  })
  return { ...object, objects }
}

/** Moves the top or bottom edge of an upright box or picture; a picture grows with it, cropped a little closer. */
function stretch(object: DocObject, top: number, bottom: number): DocObject {
  const center = objectCenter(object)
  const width = num(object.width, 0) * Math.abs(num(object.scaleX, 1))
  const height = bottom - top
  const cy = (top + bottom) / 2
  const slot = validSlot(object.slot)
  if (slot) {
    const wider = { ...slot, cy, height }
    const picture = { width: num(object.width, 1), height: num(object.height, 1), angle: num(object.angle, 0), scaleX: num(object.scaleX, 1), scaleY: num(object.scaleY, 1), cx: center.x, cy: center.y + cy - slot.cy }
    const fit = clampSlotTransform(wider, picture)
    return { ...object, slot: wider, originX: 'center', originY: 'center', left: fit.cx, top: fit.cy, scaleX: fit.scale, scaleY: fit.scale }
  }
  const placed = { ...object, originX: 'center', originY: 'center', left: center.x, top: cy }
  if (object.type !== 'image') return { ...placed, height: height / Math.abs(num(object.scaleY, 1)) }
  const [oldWidth, oldHeight] = [num(object.width, 1), num(object.height, 1)]
  const scale = Math.max(width / oldWidth, height / oldHeight)
  const [w, h] = [width / scale, height / scale]
  return { ...placed, cropX: num(object.cropX, 0) + (oldWidth - w) / 2, cropY: num(object.cropY, 0) + (oldHeight - h) / 2, width: w, height: h, scaleX: scale, scaleY: scale }
}

/** What reaches the page's edges goes on to the story's, so a full photo or a band of colour isn't cut short. */
function reachEdges(object: DocObject, content: { top: number; bottom: number }, story: Story): DocObject {
  const slot = object.type === 'image' ? validSlot(object.slot) : undefined
  const plain = object.type === 'rect' ? !num(object.rx, 0) && object.isPlaceholder !== true : object.type === 'image' && !object.maskShape && !object.videoSrc && !object.qr
  if (slot ? slot.angle !== 0 || slot.mask !== undefined : !plain || num(object.angle, 0) !== 0) return object
  const center = slot ? { x: slot.cx, y: slot.cy } : objectCenter(object)
  const [width, height] = slot ? [slot.width, slot.height] : [num(object.width, 0) * Math.abs(num(object.scaleX, 1)), num(object.height, 0) * Math.abs(num(object.scaleY, 1))]
  const near = story.width / 100
  if (center.x - width / 2 > near || center.x + width / 2 < story.width - near) return object
  const [top, bottom] = [center.y - height / 2, center.y + height / 2]
  const [nextTop, nextBottom] = [top <= content.top + near ? 0 : top, bottom >= content.bottom - near ? story.height : bottom]
  if (nextTop === top && nextBottom === bottom) return object
  // A strip of marks, or a photo that would lose over half of itself, stays whole.
  const whole = nextTop === 0 && nextBottom === story.height
  if (object.type === 'image' && ((!whole && !slot && !isPhotoFile(object.src)) || nextBottom - nextTop > 2 * height)) return object
  return stretch(object, nextTop, nextBottom)
}

/** One page as a story: the same page, as wide as fits, in the part Instagram leaves free. */
function storyPage(page: DocPage, size: { width: number; height: number }, story: Story): DocPage {
  const k = Math.min(story.width / size.width, story.height / size.height)
  const height = size.height * k
  const free = { top: (story.safeZone?.top ?? 0) * story.height, bottom: (1 - (story.safeZone?.bottom ?? 0)) * story.height }
  const top = Math.min(story.height - height, Math.max(0, (free.top + free.bottom - height) / 2))
  const resized = resizePageContent({ ...page, guides: undefined }, { w: size.width, h: size.height }, { w: story.width, h: story.height }, 'scale')
  const down = top - (story.height - height) / 2
  const objects = resized.objects.map((object) => {
    const slot = validSlot(object.slot)
    const moved = { ...object, top: num(object.top, 0) + down, ...(slot ? { slot: { ...slot, cy: slot.cy + down } } : {}) }
    return reachEdges(moveInnerFrames(moved, k, (story.width - size.width * k) / 2, top), { top, bottom: top + height }, story)
  })
  return { ...resized, objects, width: undefined, height: undefined }
}

/** The chosen pages as a new design of stories; the design they come from stays as it is. */
export function toStory(doc: DoryDocument, pageIds: ReadonlySet<string>, story: Story): DoryDocument {
  const pages = doc.pages.filter(({ id }) => pageIds.has(id)).map((page) => storyPage(page, pageSize(doc, page), story))
  return { ...doc, width: story.width, height: story.height, unit: 'px', pages, audioTracks: undefined, meta: { ...doc.meta, presetId: story.presetId, bleedPx: undefined } }
}
