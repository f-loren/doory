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
  /** Some effect has no equivalent and was left out. */
  lostEffects: boolean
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

/** Joins the lines Figma wrapped by itself (they keep the space they were broken at); the others end a paragraph. */
function joinWrapped(lines: readonly Line[]): string {
  return lines.map(({ text }, i) => (i < lines.length - 1 && !/[^\S\n]$/.test(text) ? `${text.replace(/\n/g, '')}\n` : text.replace(/\n/g, ''))).join('').trimEnd()
}

const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values)
const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length

/** `unit` is the matrix of the text's own coordinates on the page. */
function makeText(el: Element, style: FabricText, unit: TMat2D, pageWidth: number, category: Parameters<typeof fontStack>[1]): Textbox | null {
  const size = style.fontSize
  const lines = readLines(el, size)
  const broken = lines.map((line) => line.text.trimEnd()).join('\n')
  if (!broken.trim()) return null
  const step = lines.length > 1 ? (lines[lines.length - 1].y - lines[0].y) / (lines.length - 1) : 0
  // shortcut: a gradient text takes the first colour, until text in Doory can have gradients that follow its box.
  const fill = colorOf(isGradient(style.fill) ? sortStops(style.fill.colorStops)[0]?.color : style.fill)
  const box = new Textbox(broken, {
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
    fill: fill?.hex ?? '#000000',
    opacity: style.opacity,
    strokeUniform: true,
  })
  const widths = lines.map((_, i) => box.getLineWidth(i))
  const anchor = { middle: 0.5, end: 1 }[el.closest('[text-anchor]')?.getAttribute('text-anchor') ?? ''] ?? 0
  const left = lines.map((line, i) => line.x - widths[i] * anchor)
  const middle = left.map((x, i) => x + widths[i] / 2)
  const right = left.map((x, i) => x + widths[i])
  const width = Math.ceil(Math.max(...widths)) + 1
  const level = near(unit[1], 0, 1e-6) && near(unit[2], 0, 1e-6)
  let textAlign: 'left' | 'center' | 'right' = 'left'
  if (lines.length === 1) {
    const onPage = util.transformPoint(new Point(middle[0], 0), unit).x
    if (anchor === 1) textAlign = 'right'
    else if (anchor || (level && near(onPage, pageWidth / 2, pageWidth / 100))) textAlign = 'center'
  } else if (spread(left) > 0.5) textAlign = spread(middle) <= spread(right) ? 'center' : 'right'
  const start = textAlign === 'left' ? Math.min(...left) : textAlign === 'center' ? mean(middle) - width / 2 : Math.max(...right) - width

  box.set({ text: joinWrapped(lines), textAlign, width })
  box.initDimensions()
  const sameLines = box.textLines.length === lines.length && box.textLines.every((line, i) => line.trim() === lines[i].text.trim())
  if (!sameLines) {
    box.set({ text: broken })
    box.initDimensions()
  }
  const centre = util.createTranslateMatrix(start + box.width / 2, lines[0].y - ASCENT * size + box.height / 2)
  place(box, util.multiplyTransformMatrices(unit, centre))
  if (near(box.scaleX, box.scaleY, 1e-3) && near(box.skewX, 0, 1e-3) && box.scaleX > 0) {
    // A scaled text box shows a font size that is not the one on the page.
    box.set({ fontSize: size * box.scaleX, width: box.width * box.scaleX, scaleX: 1, scaleY: 1 })
    box.initDimensions()
  }
  const outline = colorOf(style.stroke)
  if (outline && style.strokeWidth > 0) applyEffects(box, { outline: { color: outline.hex, width: style.strokeWidth } })
  return box
}

/* ------------------------------------------------------------------------------------------- pictures */

/** The part of the file under element `n`, alone, with what it needs to be drawn the way it was. */
function isolate(source: SvgSource, n: string): Element {
  const { original } = source
  const root = original.documentElement
  const target = original.querySelector(`[data-n="${n}"]`)
  let branch = target?.cloneNode(true) as Element
  for (let parent = target?.parentElement; parent && parent !== root; parent = parent.parentElement) {
    const shell = parent.cloneNode(false) as Element
    // The effect of the whole group is read on its own (or was left out).
    shell.removeAttribute('filter')
    shell.setAttribute('style', (shell.getAttribute('style') ?? '').replace(/(^|;)\s*filter\s*:[^;]*/i, '$1'))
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

/** Draws element `n` as a picture, cut to what shows; null when nothing does. */
async function drawPicture(source: SvgSource, n: string): Promise<FabricImage | null> {
  const svg = isolate(source, n)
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
  if (name) d.name = name
  return object
}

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

/** `shape` as the mask of a picture that has exactly its box; null when Doory has no such mask. */
function maskOf(shape: FabricObject): { shape: MaskShape; radius?: number } | null {
  const short = Math.min(shape.width * shape.scaleX, shape.height * shape.scaleY)
  if (shape instanceof Circle || shape instanceof Ellipse) return { shape: 'circle' }
  if (shape instanceof Rect) return near(shape.scaleX, shape.scaleY, 1e-3) && near(shape.rx, shape.ry) ? { shape: 'rounded', radius: Math.min(0.5, (shape.rx * shape.scaleX) / short) } : null
  if (!(shape instanceof Path) || shape.fillRule === 'evenodd') return null
  const { width, height, pathOffset } = shape
  return { shape: { path: util.joinPath(util.transformPath(shape.path, [100 / width, 0, 0, 100 / height, 50, 50], pathOffset), 3) } }
}

/** The photo inside the shape it filled, or null when only a drawing of it can look the same. */
async function makePhoto(photo: PhotoSource, shape: FabricObject): Promise<FabricImage | null> {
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
  const clip = shape.clipPath as FabricObject | undefined
  if (clip && !clipCovers(clip, shape)) {
    if (!near(clip.angle, 0, 0.01) || !near(clip.skewX, 0, 0.01) || clip.scaleX < 0 || clip.scaleY < 0) return null
    const { x, y } = clip.getCenterPoint()
    const [halfW, halfH] = [(clip.width * clip.scaleX) / 2, (clip.height * clip.scaleY) / 2]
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

/** Whether a clip leaves the whole object visible (Figma clips every page to its own frame). */
function clipCovers(clip: FabricObject, object: FabricObject): boolean {
  if (!isPlainRect(clip)) return false
  const border = object.stroke ? object.strokeWidth / 2 : 0
  const toClip = util.invertTransform(clip.calcTransformMatrix())
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sy]) => {
    const corner = new Point(sx * (object.width / 2 + border), sy * (object.height / 2 + border)).transform(toClip)
    return Math.abs(corner.x) <= clip.width / 2 + 0.5 && Math.abs(corner.y) <= clip.height / 2 + 0.5
  })
}

function makeShape(object: FabricObject): FabricObject | null {
  const paint = (value: unknown): FabricObject['fill'] => (isGradient(value) ? value : colorOf(value)?.hex ?? null)
  const fill = paint(object.fill)
  const stroke = object.strokeWidth > 0 ? paint(object.stroke) : null
  if (!fill && !stroke) return null
  // shortcut: Fabric keeps the nearest clip only, until a file has two frames inside each other that both cut a shape.
  if (object.clipPath && clipCovers(object.clipPath as FabricObject, object)) object.clipPath = undefined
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
  return object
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

const contains = (outer: FabricObject, inner: FabricObject): boolean => {
  const [a, b] = [outer.getBoundingRect(), inner.getBoundingRect()]
  return a.left <= b.left + 1 && a.top <= b.top + 1 && a.left + a.width >= b.left + b.width - 1 && a.top + a.height >= b.top + b.height - 1
}

/** Long runs of shapes become one element each; an element keeps its colours changeable. */
function groupRuns(made: readonly Made[]): Made[] {
  const out: Made[] = []
  let run: Made[] = []
  const flush = (): void => {
    if (run.length > MAX_LOOSE_SHAPES) {
      const object = util.groupSVGElements(run.map((m) => m.object))
      captureOriginalColors(object)
      asDory(object).elementId = 'upload:svg'
      out.push({ object, kind: 'shape' })
    } else out.push(...run)
    run = []
  }
  for (const item of made) {
    if (item.kind === 'shape' && !asDory(item.object).effects) run.push(item)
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

  let made: Made[] = []
  const casts = new Map<string, FabricObject[]>()
  let unit: TMat2D = [1, 0, 0, 1, 0, 0]
  for (const { object, el, n } of parsed) {
    if (el.hasAttribute('data-probe')) {
      // The probe is the square from (0, 0) to (1, 1); its matrix is that of its centre.
      unit = util.multiplyTransformMatrices(object.calcTransformMatrix(), util.createTranslateMatrix(-0.5, -0.5))
      continue
    }
    const photo = source.photos.get(n)
    let part: FabricObject | null
    let kind: PartKind
    if (source.pictures.has(n)) {
      part = await drawPicture(source, n)
      kind = source.pictures.get(n) ? 'photo' : 'effect'
    } else if (photo) {
      part = (await makePhoto(photo, object)) ?? (await drawPicture(source, n))
      kind = 'photo'
    } else if (el.localName === 'text') {
      const style = object as FabricText
      part = makeText(el, style, unit, source.width, (await fonts.lookup(primaryFamily(style.fontFamily)))?.category)
      kind = 'text'
    } else {
      part = object.visible ? makeShape(object) : null
      kind = 'shape'
    }
    if (!part || part.opacity === 0) continue
    const d = asDory(part)
    d.id = newId()
    if (el.id && !d.name && kind !== 'text') d.name = el.id.slice(0, 80)
    const blend = el.closest('[mix-blend-mode]')?.getAttribute('mix-blend-mode')
    if (blend && blend !== 'normal' && blend !== 'pass-through') part.globalCompositeOperation = (blend === 'plus-lighter' ? 'lighter' : blend) as GlobalCompositeOperation
    const blur = source.blurs.get(n)
    if (blur && kind === 'shape') withEffect(part, { shapeBlur: blur })
    const caster = el.closest('[data-shadow]')?.getAttribute('data-shadow')
    if (caster) casts.set(caster, [...(casts.get(caster) ?? []), part])
    made.push({ object: part, kind })
  }
  for (const [n, group] of casts) {
    const shadow = source.shadows.get(n)
    // The shadow of a card is cast by the card, not by each thing on it.
    const casting = group.every((object) => contains(group[0], object)) ? group.slice(0, 1) : group
    if (shadow) for (const object of casting) withEffect(object, { shadow })
  }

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
    lostEffects: source.lostEffects,
  }
}
