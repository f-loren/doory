/**
 * Turns an SVG exported from Figma into a design page whose parts stay editable: text as text boxes, photos as
 * pictures with their crop, shapes as shapes. What has no equivalent (grain, inner shadows, tiles…) becomes a picture.
 */
import { type FabricObject, Circle, Color, Ellipse, FabricImage, type FabricText, loadSVGFromString, Path, Point, Rect, Shadow, Textbox, type TMat2D, util } from 'fabric'
import { rgbaToHex } from '@/editor/engine/colors'
import type { FontManager } from '@/editor/engine/fonts'
import { weightToNumber } from '@/editor/engine/fonts'
import '@/editor/engine/objects/builtinKinds'
import { asDory } from '@/editor/engine/objects/dory'
import { applyEffects } from '@/editor/engine/objects/effects'
import { captureOriginalColors } from '@/editor/engine/objects/elements'
import { isGradient, sortStops } from '@/editor/engine/objects/fills'
import { applyMask } from '@/editor/engine/objects/masks'
import { MAX_SHAPE_BLUR } from '@/editor/engine/objects/shapeBlur'
import { serializeObject } from '@/editor/engine/serialization'
import { fontStack, primaryFamily } from '@/editor/engine/text/fontStack'
import { newId } from '@/lib/document'
import type { DocPage, MaskShape, PageBackground, ShadowSpec } from '@/types/document'
import { hrefOf, type PhotoSource, readSvg, type SvgSource } from './svgSource'

export type PartKind = 'text' | 'photo' | 'shape' | 'effect'

/** One object of the page and the box around it, in page px. */
export interface ImportedPart {
  kind: PartKind
  box: { left: number; top: number; width: number; height: number }
}

export interface ImportedPage {
  width: number
  height: number
  page: DocPage
  parts: ImportedPart[]
  /** Some effect has no equivalent and was left out or made simpler. */
  lostEffects: boolean
  /** Pictures that are only linked, or text written as a web page, could not be brought in. */
  lostParts: boolean
}

/** Longer runs of shapes become one element: an illustration is moved and recoloured as a whole. */
const MAX_LOOSE_SHAPES = 20
/** Pixels per page px of the parts drawn as pictures, and the longest side of one. */
const PICTURE_SCALE = 2
const PICTURE_SIDE = 4096
/** Fabric's own proportions: a line is 1.13 times the font size, with 22.2 % of it under the baseline. */
const LINE_BOX = 1.13
const ASCENT = LINE_BOX * (1 - 0.222)

interface Made {
  object: FabricObject
  kind: PartKind
  /** The element of the file it comes from. */
  el: Element
}

/** Changes `object`, then puts its centre, scale and rotation back to `matrix`. */
function place(object: FabricObject, matrix: TMat2D): void {
  object.set({ originX: 'center', originY: 'center' })
  util.applyTransformToObject(object, matrix)
}

/** Any SVG colour (`black`, `rgb(…)`, `#abc`) the way documents store it; null when there is none to paint with. */
function colorOf(paint: unknown): { hex: string; alpha: number } | null {
  if (typeof paint !== 'string' || !paint || paint.startsWith('url(')) return null
  const [r, g, b, a] = new Color(paint).getSource()
  return a > 0 ? { hex: rgbaToHex({ r, g, b, a }), alpha: a } : null
}

const near = (a: number, b: number, tolerance = 0.5): boolean => Math.abs(a - b) <= tolerance

/* ---------------------------------------------------------------------------------------------- text */

interface Line {
  x: number
  y: number
  text: string
}

/** The lines of a `<text>`, each where its first letter starts (or where its anchor is). */
function readLines(el: Element, fontSize: number): Line[] {
  const keepSpaces = el.getAttribute('xml:space') === 'preserve' || (el.getAttribute('white-space') ?? '').startsWith('pre')
  const lines: Line[] = []
  let x = 0
  let y = 0
  const read = (node: Element): void => {
    const at = (name: string): number | null => (node.hasAttribute(name) ? util.parseUnit((node.getAttribute(name) ?? '').trim().split(/[\s,]+/)[0], fontSize) : null)
    x = (at('x') ?? x) + (at('dx') ?? 0)
    y = (at('y') ?? y) + (at('dy') ?? 0)
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        read(child as Element)
        continue
      }
      const data = child.nodeType === 3 || child.nodeType === 4 ? child.nodeValue ?? '' : ''
      const text = keepSpaces ? data : data.replace(/\s+/g, ' ')
      if (!text || (!keepSpaces && text === ' ')) continue
      const last = lines.at(-1)
      if (last && near(last.y, y, 0.01)) last.text += text
      else lines.push({ x, y, text })
    }
  }
  read(el)
  return lines
}

/**
 * The lines in groups one text box can hold, where every line stands as far from the next. A gap of whole lines is
 * filled with empty ones; any other (the space between two paragraphs) starts another group.
 */
function splitBlocks(lines: readonly Line[]): { blocks: Line[][]; step: number } {
  const gaps = lines.slice(1).map((line, i) => line.y - lines[i].y)
  const step = Math.min(...gaps.filter((gap) => gap > 0))
  const blocks = [lines.slice(0, 1)]
  gaps.forEach((gap, i) => {
    const count = Math.round(gap / step)
    if (count < 1 || Math.abs(gap - count * step) > step * 0.05) blocks.push([])
    else for (let k = 1; k < count; k++) blocks.at(-1)?.push({ x: lines[i].x, y: lines[i].y + k * step, text: '' })
    blocks.at(-1)?.push(lines[i + 1])
  })
  return { blocks, step: Number.isFinite(step) ? step : 0 }
}

/** Joins the lines Figma wrapped by itself (they keep the space they were broken at); the others end a paragraph. */
function joinWrapped(lines: readonly Line[]): string {
  return lines.map(({ text }, i) => {
    const plain = text.replace(/\n/g, '')
    return i < lines.length - 1 && (!/[^\S\n]$/.test(text) || !lines[i + 1].text) ? `${plain}\n` : plain
  }).join('').trimEnd()
}

const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values)
const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length

/** One colour in the place of a gradient or a photo: text in Doory only takes plain ones. */
function flatColor(paint: unknown): string | null {
  // shortcut: a gradient gives the first colour that shows, until text in Doory can have gradients that follow its box.
  if (isGradient(paint)) return sortStops(paint.colorStops).map((stop) => colorOf(stop.color)?.hex).find(Boolean) ?? null
  return typeof paint === 'string' && paint.startsWith('url(') ? '#000000' : colorOf(paint)?.hex ?? null
}

/** The text boxes of a `<text>`: one, or one per paragraph when they stand apart. `unit` is the matrix of its own coordinates on the page. */
function makeTexts(el: Element, style: FabricText, unit: TMat2D, pageWidth: number, category: Parameters<typeof fontStack>[1]): Textbox[] {
  const size = style.fontSize
  const lines = readLines(el, size).filter((line) => line.text.trim())
  const outline = style.strokeWidth > 0 ? flatColor(style.stroke) : null
  const fill = flatColor(style.fill)
  if (lines.length === 0 || !(fill || outline)) return []
  const { blocks, step } = splitBlocks(lines)
  const newBox = (text: string): Textbox => new Textbox(text, {
    // Wide enough for any line: the real width comes from measuring them.
    width: 100_000,
    fontFamily: fontStack(style.fontFamily, category),
    fontSize: size,
    fontWeight: weightToNumber(style.fontWeight),
    fontStyle: style.fontStyle === 'italic' ? 'italic' : 'normal',
    underline: style.underline,
    linethrough: style.linethrough,
    charSpacing: Number.isFinite(style.charSpacing) ? style.charSpacing : 0,
    lineHeight: step > 0 ? step / (size * LINE_BOX) : 1.16,
    fill: fill ?? 'transparent',
    opacity: style.opacity,
    strokeUniform: true,
  })
  const measure = newBox(lines.map((line) => line.text.trimEnd()).join('\n'))
  const anchor = { middle: 0.5, end: 1 }[el.closest('[text-anchor]')?.getAttribute('text-anchor') ?? ''] ?? 0
  const spans = new Map(lines.map((line, i) => {
    const width = measure.getLineWidth(i)
    const left = line.x - width * anchor
    return [line, { left, middle: left + width / 2, right: left + width, width }]
  }))
  const all = [...spans.values()]
  const level = near(unit[1], 0, 1e-6) && near(unit[2], 0, 1e-6)
  let textAlign: 'left' | 'center' | 'right' = 'left'
  if (lines.length === 1) {
    const onPage = util.transformPoint(new Point(all[0].middle, 0), unit).x
    if (anchor === 1) textAlign = 'right'
    else if (anchor || (level && near(onPage, pageWidth / 2, pageWidth / 100))) textAlign = 'center'
  } else if (spread(all.map((span) => span.left)) > 0.5) textAlign = spread(all.map((span) => span.middle)) <= spread(all.map((span) => span.right)) ? 'center' : 'right'

  return blocks.map((block) => {
    const own = block.flatMap((line) => spans.get(line) ?? [])
    const width = Math.ceil(Math.max(...own.map((span) => span.width))) + 1
    const start = textAlign === 'left' ? Math.min(...own.map((span) => span.left)) : textAlign === 'center' ? mean(own.map((span) => span.middle)) - width / 2 : Math.max(...own.map((span) => span.right)) - width
    const box = newBox(joinWrapped(block))
    box.set({ textAlign, width })
    box.initDimensions()
    const sameLines = box.textLines.length === block.length && box.textLines.every((line, i) => line.trim() === block[i].text.trim())
    if (!sameLines) {
      box.set({ text: block.map((line) => line.text.trimEnd()).join('\n') })
      box.initDimensions()
    }
    const centre = util.createTranslateMatrix(start + box.width / 2, block[0].y - ASCENT * size + box.height / 2)
    place(box, util.multiplyTransformMatrices(unit, centre))
    if (near(box.scaleX, box.scaleY, 1e-3) && near(box.skewX, 0, 1e-3) && box.scaleX > 0) {
      // A scaled text box shows a font size that is not the one on the page.
      box.set({ fontSize: size * box.scaleX, width: box.width * box.scaleX, scaleX: 1, scaleY: 1 })
      box.initDimensions()
    }
    if (outline) applyEffects(box, { outline: { color: outline, width: style.strokeWidth } })
    return box
  })
}

/* ------------------------------------------------------------------------------------------- pictures */

function withoutFilter(el: Element): void {
  el.removeAttribute('filter')
  el.setAttribute('style', (el.getAttribute('style') ?? '').replace(/(^|;)\s*filter\s*:[^;]*/i, '$1'))
}

/** The part of the file under element `n`, alone, with what it needs to be drawn the way it was. */
function isolate(source: SvgSource, n: string, plain: boolean): Element {
  const { original } = source
  const root = original.documentElement
  const target = original.querySelector(`[data-n="${n}"]`)
  let branch = target?.cloneNode(true) as Element
  if (plain) withoutFilter(branch)
  for (let parent = target?.parentElement; parent && parent !== root; parent = parent.parentElement) {
    const shell = parent.cloneNode(false) as Element
    // The effect of the whole group is read on its own (or was left out).
    withoutFilter(shell)
    shell.append(branch)
    branch = shell
  }
  const svg = root.cloneNode(false) as Element
  svg.append(branch)
  const brought = new Set<string>()
  const bring = (from: Element): void => {
    for (const el of [from, ...from.querySelectorAll('*')]) {
      const ids = [...el.attributes].flatMap(({ value }) => [...value.slice(0, 2000).matchAll(/url\(\s*["']?#([^"')]+)/g)].map((m) => m[1]))
      if (hrefOf(el).startsWith('#')) ids.push(hrefOf(el).slice(1))
      for (const id of ids) {
        const definition = brought.has(id) ? null : original.getElementById(id)
        brought.add(id)
        if (!definition) continue
        const holder = original.createElementNS('http://www.w3.org/2000/svg', 'defs')
        holder.append(definition.cloneNode(true))
        svg.append(holder)
        bring(definition)
      }
    }
  }
  bring(svg)
  return svg
}

/** Draws element `n` as a picture, cut to what shows; null when nothing does. `plain`: without its own effect, which is added later. */
async function drawPicture(source: SvgSource, n: string, plain = false): Promise<FabricImage | null> {
  const svg = isolate(source, n, plain)
  // Grain is as fine as the picture is large: drawn larger and shown smaller, it would fade.
  const scale = Math.min(svg.querySelector('feTurbulence') ? 1 : PICTURE_SCALE, PICTURE_SIDE / Math.max(source.width, source.height))
  svg.setAttribute('width', String(source.width * scale))
  svg.setAttribute('height', String(source.height * scale))
  const image = await util.loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`)
  const canvas = util.createCanvasElement()
  canvas.width = Math.round(source.width * scale)
  canvas.height = Math.round(source.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let [x0, y0, x1, y1] = [canvas.width, canvas.height, -1, -1]
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) continue
    const x = ((i - 3) / 4) % canvas.width
    const y = Math.floor((i - 3) / 4 / canvas.width)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (x1 < 0) return null
  const width = x1 - x0 + 1
  const height = y1 - y0 + 1
  const cut = util.createCanvasElement()
  cut.width = width
  cut.height = height
  cut.getContext('2d')?.drawImage(canvas, -x0, -y0)
  // Browsers that can't write WebP write PNG: larger, just as good.
  const object = await pictureObject(cut.toDataURL('image/webp', 0.92), '')
  place(object, [1 / scale, 0, 0, 1 / scale, (x0 + width / 2) / scale, (y0 + height / 2) / scale])
  return object
}

async function pictureObject(src: string, name: string): Promise<FabricImage> {
  const object = new FabricImage(await util.loadImage(src), { strokeWidth: 0 })
  const d = asDory(object)
  d.docSrc = src
  if (name) d.name = shortName(name)
  return object
}

/** Cut without leaving half an emoji, which the server refuses with the whole design. */
const shortName = (name: string): string => [...name].slice(0, 80).join('')

/* --------------------------------------------------------------------------------------------- photos */

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

const overlap = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) })
const sameBox = (a: Box, b: Box): boolean => near(a.x0, b.x0) && near(a.y0, b.y0) && near(a.x1, b.x1) && near(a.y1, b.y1)

/** A rectangle with square corners, drawn as one or as a path. */
function isPlainRect(object: FabricObject): boolean {
  if (object instanceof Rect) return !object.rx && !object.ry
  if (!(object instanceof Path) || object.path.length > 6) return false
  const { x, y } = object.pathOffset
  return object.path.every(([command, ...c], i) =>
    command === 'Z' || ((command === 'M' ? i === 0 : command === 'L') && near(Math.abs(c[0]! - x), object.width / 2, 0.01) && near(Math.abs(c[1]! - y), object.height / 2, 0.01)))
}

/** `shape`, as it is on the page, as the mask of a picture that has exactly its box; null when Doory has no such mask. */
function maskOf(shape: FabricObject): { shape: MaskShape; radius?: number } | null {
  if (shape instanceof Circle || shape instanceof Ellipse) return { shape: 'circle' }
  if (shape instanceof Rect) {
    const { x, y } = shape.getObjectScaling()
    return near(x, y, 1e-3) && near(shape.rx, shape.ry) ? { shape: 'rounded', radius: Math.min(0.5, shape.rx / Math.min(shape.width, shape.height)) } : null
  }
  if (!(shape instanceof Path) || shape.fillRule === 'evenodd') return null
  const { width, height, pathOffset } = shape
  return { shape: { path: util.joinPath(util.transformPath(shape.path, [100 / width, 0, 0, 100 / height, 50, 50], pathOffset), 3) } }
}

/** The photo inside the shape it filled, or null when only a drawing of it can look the same. */
async function makePhoto(photo: PhotoSource, shape: FabricObject, clips: readonly FabricObject[]): Promise<FabricImage | null> {
  const object = await pictureObject(photo.src, photo.name)
  const natural = { w: object.width, h: object.height }
  const { width: w, height: h } = shape
  if (!(natural.w > 0 && natural.h > 0 && w > 0 && h > 0)) return null
  let box = photo.box
  if (!box) {
    const { meetOrSlice, alignX, alignY } = util.parsePreserveAspectRatioAttribute(photo.fit ?? '')
    const scales = [w / natural.w, h / natural.h]
    const k = meetOrSlice === 'slice' ? Math.max(...scales) : Math.min(...scales)
    const [bw, bh] = alignX === 'none' ? [1, 1] : [(natural.w * k) / w, (natural.h * k) / h]
    const at = (align: string, size: number): number => ({ Min: 0, Max: 1 - size }[align] ?? (1 - size) / 2)
    box = { x: at(alignX, bw), y: at(alignY, bh), w: bw, h: bh }
  }
  // From here on in the shape's own px, from its centre.
  const whole: Box = { x0: (box.x - 0.5) * w, y0: (box.y - 0.5) * h, x1: (box.x + box.w - 0.5) * w, y1: (box.y + box.h - 0.5) * h }
  const own: Box = { x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2 }
  let frame = overlap(whole, own)
  const cutters: { shape: FabricObject; box: Box }[] = isPlainRect(shape) ? [] : [{ shape, box: own }]
  const toShape = util.invertTransform(shape.calcTransformMatrix())
  for (const clip of clips) {
    const [a, b, c, d, x, y] = util.multiplyTransformMatrices(toShape, clip.calcTransformMatrix())
    const [halfW, halfH] = [(clip.width * Math.abs(a)) / 2, (clip.height * Math.abs(d)) / 2]
    // Turned against the photo, or mirrored where that shows.
    if (!near(b * clip.width, 0) || !near(c * clip.height, 0) || (clip instanceof Path && !isPlainRect(clip) && (a < 0 || d < 0))) return null
    const clipBox = { x0: x - halfW, y0: y - halfH, x1: x + halfW, y1: y + halfH }
    frame = overlap(frame, clipBox)
    if (!isPlainRect(clip)) cutters.push({ shape: clip, box: clipBox })
  }
  if (frame.x1 - frame.x0 < 0.5 || frame.y1 - frame.y0 < 0.5 || cutters.length > 1) return null
  if (cutters[0]) {
    const mask = sameBox(cutters[0].box, frame) ? maskOf(cutters[0].shape) : null
    if (!mask) return null
    asDory(object).maskShape = mask.shape
    asDory(object).maskRadius = mask.radius
  }
  const kx = natural.w / (whole.x1 - whole.x0)
  const ky = natural.h / (whole.y1 - whole.y0)
  object.set({ cropX: (frame.x0 - whole.x0) * kx, cropY: (frame.y0 - whole.y0) * ky, width: (frame.x1 - frame.x0) * kx, height: (frame.y1 - frame.y0) * ky })
  const inShape: TMat2D = [1 / kx, 0, 0, 1 / ky, (frame.x0 + frame.x1) / 2, (frame.y0 + frame.y1) / 2]
  place(object, util.multiplyTransformMatrices(shape.calcTransformMatrix(), inShape))
  object.set({ opacity: shape.opacity * (colorOf(shape.fill)?.alpha ?? 1) })
  applyMask(object)
  return object
}

/* --------------------------------------------------------------------------------------------- shapes */

/** Whether a clip leaves the whole object visible. With `slack`, that many px outside it and its round corners don't count. */
function clipCovers(clip: FabricObject, object: FabricObject, slack?: number): boolean {
  if (slack === undefined && !isPlainRect(clip)) return false
  const margin = slack ?? 0.5
  const border = object.stroke ? object.strokeWidth / 2 : 0
  const toClip = util.multiplyTransformMatrices(util.invertTransform(clip.calcTransformMatrix()), object.calcTransformMatrix())
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sy]) => {
    const corner = new Point(sx * (object.width / 2 + border), sy * (object.height / 2 + border)).transform(toClip)
    return Math.abs(corner.x) <= clip.width / 2 + margin && Math.abs(corner.y) <= clip.height / 2 + margin
  })
}

/** The clips of the file by their `data-clip` number, each one object with no paint of its own. */
function readClips(parsed: readonly { object: FabricObject; el: Element }[]): Map<string, FabricObject> {
  const shapes = new Map<string, FabricObject[]>()
  for (const { object, el } of parsed) {
    const id = el.closest('[data-clip-shape]')?.getAttribute('data-clip-shape')
    if (!id) continue
    const matrix = object.calcTransformMatrix()
    object.set({ fill: '#000000', stroke: null, strokeWidth: 0, opacity: 1 })
    place(object, matrix)
    shapes.set(id, [...(shapes.get(id) ?? []), object])
  }
  return new Map([...shapes].map(([id, list]) => [id, util.groupSVGElements(list)]))
}

/** The clips that do cut `object`: not the frame of the page, nor one that goes around the object or around another clip. */
function cutting(el: Element, clips: ReadonlyMap<string, FabricObject>, object: FabricObject, page: FabricObject, slack?: number): FabricObject[] {
  const around: FabricObject[] = []
  for (let at = el.closest('[data-clip]'); at; at = at.parentElement?.closest('[data-clip]') ?? null) {
    around.push(...(at.getAttribute('data-clip') ?? '').split(' ').flatMap((id) => clips.get(id) ?? []))
  }
  const cut = around.filter((clip) => !clipCovers(clip, page) && !clipCovers(clip, object, slack))
  return cut.filter((clip, i) => !cut.some((other, j) => j !== i && clipCovers(clip, other) && (j < i || !clipCovers(other, clip))))
}

async function makeShape(object: FabricObject, clip?: FabricObject): Promise<FabricObject | null> {
  const paint = (value: unknown): FabricObject['fill'] => (isGradient(value) ? value : colorOf(value)?.hex ?? null)
  const fill = paint(object.fill)
  const stroke = object.strokeWidth > 0 ? paint(object.stroke) : null
  if (!fill && !stroke) return null
  const matrix = object.calcTransformMatrix()
  // Borders in Doory keep their width when a shape is resized: the scale of the file goes into the width instead.
  const { x, y } = object.getObjectScaling()
  const scale = (x + y) / 2
  object.set({
    strokeUniform: true,
    fill: fill ?? 'transparent',
    stroke,
    strokeWidth: stroke ? object.strokeWidth * scale : 0,
    strokeDashArray: object.strokeDashArray?.map((dash) => dash * scale) ?? null,
  })
  place(object, matrix)
  if (clip) {
    object.clipPath = await clip.clone()
    place(object.clipPath as FabricObject, util.multiplyTransformMatrices(util.invertTransform(matrix), clip.calcTransformMatrix()))
  }
  return object
}

/** Whether only the border of a shape is painted. */
const isLine = (object: FabricObject): boolean => !(object instanceof FabricImage) && object.fill === 'transparent'

/** Whether a shadow would show through the shape that casts it: in Figma it never does. */
function isGlass(object: FabricObject): boolean {
  if (object instanceof FabricImage) return false
  const paints = isGradient(object.fill) ? object.fill.colorStops.map((stop) => stop.color) : [object.fill]
  return paints.some((paint) => (colorOf(paint)?.alpha ?? 0) < 1) && !paints.every((paint) => colorOf(paint) === null)
}

/** The colour of a rectangle that covers the page, which is then the page's background. */
function backgroundColor(object: FabricObject, source: SvgSource): string | null {
  const color = colorOf(object.fill)
  if (color?.alpha !== 1 || object.stroke || object.opacity !== 1 || object.clipPath || !isPlainRect(object) || !near(object.angle % 90, 0, 0.01)) return null
  const { left, top, width, height } = object.getBoundingRect()
  const covers = left <= 0.5 && top <= 0.5 && left + width >= source.width - 0.5 && top + height >= source.height - 0.5
  return covers ? color.hex : null
}

function withEffect(object: FabricObject, effect: { shadow?: ShadowSpec; shapeBlur?: number }): void {
  const { x, y } = object.getObjectScaling()
  const scale = (x + y) / 2 || 1
  const shadow = effect.shadow && { ...effect.shadow, blur: effect.shadow.blur / scale, offsetX: effect.shadow.offsetX / (x || 1), offsetY: effect.shadow.offsetY / (y || 1) }
  const effects = { ...asDory(object).effects, ...(shadow ? { shadow } : {}), ...(effect.shapeBlur ? { shapeBlur: effect.shapeBlur / scale } : {}) }
  if (object instanceof FabricImage) {
    asDory(object).effects = effects
    object.shadow = shadow ? new Shadow(shadow) : null
  } else applyEffects(object, effects)
}

/** A shape that can go in an element with others: they have no effects of their own there. */
const isBareShape = ({ object, kind }: Made): boolean => kind === 'shape' && !asDory(object).effects

/** Whether any two of the parts lie over each other, by the boxes around them. */
function overlapping(group: readonly Made[]): boolean {
  const boxes = group.map(({ object }) => object.getBoundingRect())
  return boxes.some((p, i) => boxes.slice(0, i).some((q) => p.left < q.left + q.width && q.left < p.left + p.width && p.top < q.top + q.height && q.top < p.top + p.height))
}

const contains = (outer: FabricObject, inner: FabricObject): boolean => {
  const [a, b] = [outer.getBoundingRect(), inner.getBoundingRect()]
  return a.left <= b.left + 1 && a.top <= b.top + 1 && a.left + a.width >= b.left + b.width - 1 && a.top + a.height >= b.top + b.height - 1
}

/** Many shapes as one element, whose colours can still be changed. */
function joinShapes(shapes: readonly Made[]): FabricObject {
  const object = util.groupSVGElements(shapes.map((shape) => shape.object))
  captureOriginalColors(object)
  asDory(object).elementId = 'upload:svg'
  return object
}

/** What a `<g>` does to everything in it at once. */
const TOGETHER = '[data-shadow], g[opacity], g[mix-blend-mode]'

const opacityOf = (el: Element): number => {
  const value = Number.parseFloat(el.getAttribute('opacity') ?? '')
  return Number.isFinite(value) ? value : 1
}

function blendOf(el: Element): GlobalCompositeOperation {
  const blend = el.closest('[mix-blend-mode]')?.getAttribute('mix-blend-mode')
  return !blend || blend === 'normal' || blend === 'pass-through' ? 'source-over' : (blend === 'plus-lighter' ? 'lighter' : blend) as GlobalCompositeOperation
}

/** Makes one element of the parts of `el`, which then fades, blends and casts its shadow as a whole. */
function joinGroup(group: readonly Made[], el: Element): Made {
  let whole = 1
  for (let at: Element | null = el; at; at = at.parentElement) whole *= opacityOf(at)
  for (const { object, el: own } of group) {
    object.set({ opacity: object.opacity / whole })
    // The nearest blend mode is that of the group or of one around it.
    if (own.closest('[mix-blend-mode]')?.contains(el)) object.globalCompositeOperation = 'source-over'
  }
  const object = joinShapes(group)
  object.set({ opacity: whole })
  object.globalCompositeOperation = blendOf(el)
  asDory(object).id = newId()
  if (el.id) asDory(object).name = shortName(el.id)
  return { object, kind: 'shape', el }
}

/** Long runs of shapes become one element each. */
function groupRuns(made: readonly Made[]): Made[] {
  const out: Made[] = []
  let run: Made[] = []
  const flush = (): void => {
    if (run.length > MAX_LOOSE_SHAPES) out.push({ ...run[0], object: joinShapes(run) })
    else out.push(...run)
    run = []
  }
  for (const item of made) {
    // A blend mode counts on the page only when the shape is there by itself.
    if (isBareShape(item) && item.object.globalCompositeOperation === 'source-over' && !asDory(item.object).elementId) run.push(item)
    else {
      flush()
      out.push(item)
    }
  }
  flush()
  return out
}

export async function importSvg(text: string, fonts: FontManager): Promise<ImportedPage> {
  const source = readSvg(text)
  const { objects, elements } = await loadSVGFromString(source.svg)
  const parsed = objects.flatMap((object, i) => (object ? [{ object, el: elements[i], n: elements[i].getAttribute('data-n') ?? '' }] : []))

  const texts = parsed.filter((p) => p.el.localName === 'text').map((p) => p.object as FabricText)
  await fonts.ensure(texts.map((o) => ({ family: primaryFamily(o.fontFamily), weight: String(o.fontWeight), style: o.fontStyle, chars: o.text })))

  const { width: pageWidth, height: pageHeight } = source
  const frame = new Rect({ originX: 'center', originY: 'center', left: pageWidth / 2, top: pageHeight / 2, width: pageWidth, height: pageHeight, strokeWidth: 0 })
  const clips = readClips(parsed)
  let { lostEffects } = source
  let made: Made[] = []
  /** The parts of every element that does something to all of them at once. */
  const together = new Map<Element, Made[]>()
  let unit: TMat2D = [1, 0, 0, 1, 0, 0]
  for (const { object, el, n } of parsed) {
    if (el.closest('[data-clip-shape]')) continue
    if (el.hasAttribute('data-probe')) {
      // The probe is the square from (0, 0) to (1, 1); its matrix is that of its centre.
      unit = util.multiplyTransformMatrices(object.calcTransformMatrix(), util.createTranslateMatrix(-0.5, -0.5))
      continue
    }
    const photo = source.photos.get(n)
    // The shadow of the element itself is added to the picture of it.
    const plain = source.shadows.has(n)
    let parts: (FabricObject | null)[]
    let kind: PartKind
    if (source.pictures.has(n)) {
      parts = [await drawPicture(source, n)]
      kind = source.pictures.get(n) ? 'photo' : 'effect'
    } else if (photo) {
      parts = [(await makePhoto(photo, object, cutting(el, clips, object, frame))) ?? (await drawPicture(source, n, plain))]
      kind = 'photo'
    } else if (el.localName === 'text') {
      const style = object as FabricText
      parts = makeTexts(el, style, unit, pageWidth, (await fonts.lookup(primaryFamily(style.fontFamily)))?.category)
      kind = 'text'
      // A text box is a little larger than its letters.
      if ([style.fill, style.stroke].some((paint) => isGradient(paint) || String(paint).startsWith('url(')) || parts.some((part) => part && cutting(el, clips, part, frame, style.fontSize * 0.3).length > 0)) lostEffects = true
    } else {
      const { x, y } = object.getObjectScaling()
      const blur = source.blurs.get(n)
      // A small shape drawn large would need more blur than Doory gives.
      const tooSoft = blur && blur.size > MAX_SHAPE_BLUR * ((x + y) / 2)
      const cuts = cutting(el, clips, object, frame)
      // Fabric cuts with one clip: where two frames both cut a shape, only a picture of it looks the same.
      kind = tooSoft || cuts.length > 1 ? 'effect' : 'shape'
      parts = object.visible ? [kind === 'shape' ? await makeShape(object, cuts[0]) : await drawPicture(source, blur?.from ?? n, plain)] : []
    }
    for (const part of parts) {
      if (!part || part.opacity === 0) continue
      const d = asDory(part)
      d.id = newId()
      if (el.id && !d.name && kind !== 'text') d.name = shortName(el.id)
      part.globalCompositeOperation = blendOf(el)
      const blur = source.blurs.get(n)
      if (blur && kind === 'shape') withEffect(part, { shapeBlur: blur.size })
      const item: Made = { object: part, kind, el }
      for (let at = el.closest(TOGETHER); at; at = at.parentElement?.closest(TOGETHER) ?? null) {
        const group = together.get(at)
        if (group) group.push(item)
        else together.set(at, [item])
      }
      made.push(item)
    }
  }

  const gone = new Set<Made>()
  const replace = (group: readonly Made[], by: Omit<Made, 'el'>): Made[] => {
    group.slice(1).forEach((item) => gone.add(item))
    return [Object.assign(group[0], by)]
  }
  // From the inside out: what became one element is one part of the group around it.
  for (const [el, all] of [...together].sort(([a], [b]) => Number(b.getAttribute('data-n')) - Number(a.getAttribute('data-n')))) {
    let group = all.filter((item) => !gone.has(item))
    const shadow = source.shadows.get(el.getAttribute('data-shadow') ?? '')
    const crossed = group.length > 1 && overlapping(group)
    if (crossed && (opacityOf(el) < 1 || (el.hasAttribute('mix-blend-mode') && blendOf(el) !== 'source-over'))) {
      if (group.every(isBareShape)) group = replace(group, joinGroup(group, el))
      else lostEffects = true
    }
    if (!shadow || !group[0]) continue
    // The shadow of a card is cast by the card, not by each thing on it.
    const holdsAll = ({ object }: Made, others: readonly Made[]): boolean => !isLine(object) && others.every((other) => contains(object, other.object))
    let casting = holdsAll(group[0], group) ? group.slice(0, 1) : group
    if (casting.some(({ object }) => isGlass(object))) {
      const picture = group.every(({ kind }) => kind === 'shape') ? await drawPicture(source, el.getAttribute('data-shadow') ?? '') : null
      if (!picture) lostEffects = true
      else {
        asDory(picture).id = newId()
        picture.globalCompositeOperation = blendOf(el)
        replace(group, { object: picture, kind: 'effect' })
      }
      continue
    }
    if (crossed && casting.length > 1) {
      if (group.every(isBareShape)) casting = replace(group, joinGroup(group, el))
      else {
        lostEffects = true
        // A border around a photo would cast its shadow on the photo.
        casting = group.filter((item) => !isLine(item.object) || !group.some((other) => other !== item && contains(item.object, other.object)))
        if (casting[0] && holdsAll(casting[0], casting)) casting = casting.slice(0, 1)
      }
    }
    for (const { object } of casting) withEffect(object, { shadow })
  }
  made = made.filter((item) => !gone.has(item))

  let background: PageBackground = { type: 'solid', color: '#ffffff' }
  const color = made[0]?.kind === 'shape' ? backgroundColor(made[0].object, source) : null
  if (color) {
    background = { type: 'solid', color }
    made.shift()
  }
  made = groupRuns(made)
  return {
    width: source.width,
    height: source.height,
    page: { id: newId(), background, objects: made.map((m) => serializeObject(m.object)) },
    parts: made.map(({ object, kind }) => {
      const { left, top, width, height } = object.getBoundingRect()
      return { kind, box: { left, top, width, height } }
    }),
    lostEffects,
    lostParts: source.lostParts,
  }
}
