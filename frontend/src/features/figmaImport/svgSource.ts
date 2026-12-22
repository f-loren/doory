/**
 * Reads an SVG exported from Figma (or another program) and gets it ready for Fabric's SVG parser, which knows
 * shapes, gradients and clips but not photos in a pattern, masks, effects or lines of text. Everything happens in an
 * inert document: nothing of the file is ever inserted in the page, and nothing outside the file is ever loaded.
 */
import { type TMat2D, util } from 'fabric'
import { rgbaToHex } from '@/editor/engine/colors'
import { MAX_SHAPE_BLUR } from '@/editor/engine/objects/shapeBlur'
import { clampDimension } from '@/lib/document'
import { MAX_DIMENSION_PX, type ShadowSpec } from '@/types/document'

export const IMPORT_LIMITS = {
  /** Characters in one file. */
  chars: 40_000_000,
  /** Shapes a page may hold; more would make the design too heavy to edit. */
  shapes: 2000,
  /** Over that number, stretches with more shapes than this, and no text or photo, come in as one picture. */
  bundle: 500,
} as const

export type FigmaImportProblem = 'not_svg' | 'too_large' | 'too_complex'

export class FigmaImportError extends Error {
  constructor(readonly code: FigmaImportProblem) {
    super(code)
    this.name = 'FigmaImportError'
  }
}

export interface PhotoSource {
  /** Always a `data:` picture that was inside the file. */
  src: string
  name: string
  /** Where the whole picture sits in the box of the shape it fills, in fractions of that box. */
  box?: { x: number; y: number; w: number; h: number }
  /** `preserveAspectRatio` of a plain `<image>`, whose box depends on the picture's own size. */
  fit?: string
}

/** The file, ready for Fabric. Maps are keyed by the `data-n` number every element carries. */
export interface SvgSource {
  width: number
  height: number
  /** For Fabric's parser: shapes, text, and a stand-in rectangle for everything else. */
  svg: string
  /** The file as it came (minus what is unsafe), to draw parts of it as pictures. */
  original: Document
  photos: Map<string, PhotoSource>
  /** Elements to draw as pictures; true when one holds a photo. */
  pictures: Map<string, boolean>
  /** Shadows by the `data-shadow` number of the element that casts them. */
  shadows: Map<string, ShadowSpec>
  blurs: Map<string, number>
  /** Some effect has no equivalent and was left out (it was on a part with text). */
  lostEffects: boolean
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const SHAPES = 'path, rect, circle, ellipse, line, polyline, polygon'
const DRAWN = `${SHAPES}, image, text`
const DEFINITIONS = 'defs, clipPath, mask, symbol, marker, pattern, filter, linearGradient, radialGradient, title, desc, metadata'
/** Pictures inside the file only: any other address would make the browser call an outside site. */
const EMBEDDED_PICTURE = /^data:image\/(?:png|jpe?g|webp|gif);base64,/i
const PRESENTATION = /^(?:(?:fill|stroke|font|clip|letter|text)(?:-[a-z]+)*|opacity|mask|mask-type|filter|display|visibility|mix-blend-mode|white-space)$/

export function hrefOf(el: Element): string {
  return (el.getAttribute('href') ?? el.getAttributeNS(XLINK_NS, 'href') ?? '').trim()
}

function number(el: Element, name: string, fallback = 0): number {
  const value = Number.parseFloat(el.getAttribute(name) ?? '')
  return Number.isFinite(value) ? value : fallback
}

/** The definition `el` uses for an attribute written `url(#id)`. */
function used(el: Element, name: string): Element | null {
  const id = /url\(\s*["']?#([^"')]+)/.exec(el.getAttribute(name) ?? '')?.[1]
  return id ? el.ownerDocument.getElementById(id) : null
}

/** Moves the rules of `<style>` sheets, then inline styles, into attributes: from here on only attributes count. */
function flattenStyles(root: Element): void {
  const rules = [...root.querySelectorAll('style')].flatMap((sheet) => {
    sheet.remove()
    return [...(sheet.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  })
  for (const [, selector, body] of rules.reverse()) {
    let targets: Element[] = []
    try {
      targets = [...root.querySelectorAll(selector.trim())]
    } catch {
      // `@font-face` and the like: not a selector.
    }
    for (const el of targets) el.setAttribute('style', `${body};${el.getAttribute('style') ?? ''}`)
  }
  for (const el of [root, ...root.querySelectorAll('[style]')]) {
    for (const declaration of (el.getAttribute('style') ?? '').split(';')) {
      const [name, ...value] = declaration.split(':')
      const property = name.trim().toLowerCase()
      if (PRESENTATION.test(property)) el.setAttribute(property, value.join(':').replace('!important', '').trim())
    }
  }
}

/** Takes out what can run and every address outside the file. */
function removeUnsafe(root: Element): void {
  root.querySelectorAll('script, foreignObject').forEach((el) => el.remove())
  for (const el of [...root.querySelectorAll('*')]) {
    const href = hrefOf(el)
    if (!href || href.startsWith('#') || EMBEDDED_PICTURE.test(href)) continue
    if (el.localName === 'image') el.remove()
    el.removeAttribute('href')
    el.removeAttributeNS(XLINK_NS, 'href')
  }
}

/** Puts a copy of the drawing in the place of every `<use>`; photo patterns keep theirs (see `patternPhoto`). */
function expandCopies(doc: Document): void {
  let copied = 0
  const waiting = [...doc.querySelectorAll('use')]
  for (const el of waiting) {
    const target = doc.getElementById(hrefOf(el).slice(1))
    if (target?.localName === 'image' && el.parentElement?.localName === 'pattern') continue
    // Copies of copies multiply without end in a file made to hang the browser.
    copied += (target?.querySelectorAll('*').length ?? 0) + 1
    if (copied > IMPORT_LIMITS.shapes * 2) throw new FigmaImportError('too_complex')
    const holder = doc.createElementNS(SVG_NS, 'g')
    for (const { name, value } of [...el.attributes]) if (!/:|^(?:x|y|width|height|href)$/.test(name)) holder.setAttribute(name, value)
    holder.setAttribute('transform', `${el.getAttribute('transform') ?? ''} translate(${number(el, 'x')} ${number(el, 'y')})`)
    if (target) {
      const isSymbol = target.localName === 'symbol'
      const copy = isSymbol ? doc.createElementNS(SVG_NS, 'svg') : target.cloneNode(true) as Element
      if (isSymbol) {
        for (const name of ['viewBox', 'preserveAspectRatio']) if (target.hasAttribute(name)) copy.setAttribute(name, target.getAttribute(name) ?? '')
        for (const name of ['width', 'height']) if (el.hasAttribute(name)) copy.setAttribute(name, el.getAttribute(name) ?? '')
        copy.append(...[...target.childNodes].map((child) => child.cloneNode(true)))
      }
      copy.removeAttribute('id')
      holder.append(copy)
      waiting.push(...holder.querySelectorAll('use'))
    }
    el.replaceWith(holder)
  }
}

/** Puts every long stretch of shapes between texts and photos in a group of its own, marked to become a picture. */
function bundleShapes(parent: Element): void {
  const isPlain = (el: Element): boolean =>
    !el.matches('text, image') && !el.querySelector('text, image') && ![el, ...el.querySelectorAll('[fill]')].some((e) => used(e, 'fill')?.localName === 'pattern')
  let run: Element[] = []
  const close = (): void => {
    if (run.reduce((sum, el) => sum + (el.matches(DRAWN) ? 1 : el.querySelectorAll(DRAWN).length), 0) > IMPORT_LIMITS.bundle) {
      const group = parent.ownerDocument.createElementNS(SVG_NS, 'g')
      group.setAttribute('data-bundle', '')
      run[0].before(group)
      group.append(...run)
    }
    run = []
  }
  for (const el of [...parent.children]) {
    if (el.matches(DEFINITIONS)) continue
    if (isPlain(el)) run.push(el)
    else {
      close()
      bundleShapes(el)
    }
  }
  close()
}

/** Gives the root the page's size in whole px and a view box, whichever of the two the file has. */
function sizeRoot(root: Element): { width: number; height: number; scale: number } {
  const viewBox = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const side = (name: string, fallback: number): number => {
    const value = root.getAttribute(name)
    return (value && !value.includes('%') && util.parseUnit(value)) || fallback
  }
  const w = side('width', viewBox[2])
  const h = side('height', viewBox[3])
  if (!(w > 0 && h > 0)) throw new FigmaImportError('not_svg')
  const fit = Math.min(1, MAX_DIMENSION_PX / Math.max(w, h))
  const width = clampDimension(w * fit)
  const height = clampDimension(h * fit)
  if (viewBox.length !== 4 || !viewBox.every(Number.isFinite)) root.setAttribute('viewBox', `0 0 ${w} ${h}`)
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  root.setAttribute('preserveAspectRatio', 'none')
  return { width, height, scale: width / (viewBox[2] || w) }
}

type Effect = { shadow: ShadowSpec } | { blur: number } | 'none' | 'other'

const SIMPLE_STEPS = new Set(['feFlood', 'feColorMatrix', 'feOffset', 'feGaussianBlur', 'feMorphology', 'feComposite', 'feBlend'])

/** What a filter does, when it is one drop shadow or one blur, written the way Figma writes them. */
function readFilter(filter: Element, scale: number): Effect {
  const steps = [...filter.children]
  if (steps.some((s) => !SIMPLE_STEPS.has(s.localName) || s.getAttribute('operator') === 'arithmetic')) return 'other'
  // A blur of what is behind the shape shows nothing of its own.
  const blurs = steps.filter((s) => s.localName === 'feGaussianBlur' && s.getAttribute('in') !== 'BackgroundImageFix')
  const offsets = steps.filter((s) => s.localName === 'feOffset')
  if (blurs.length > 1 || offsets.length > 1) return 'other'
  const deviation = blurs[0] ? number(blurs[0], 'stdDeviation') * scale : 0
  if (!offsets[0]) return deviation > MAX_SHAPE_BLUR ? 'other' : deviation > 0 ? { blur: deviation } : 'none'
  const colors = steps.filter((s) => s.localName === 'feColorMatrix').at(-1)?.getAttribute('values')?.trim().split(/[\s,]+/).map(Number)
  if (colors?.length !== 20 || !colors.every(Number.isFinite)) return 'other'
  // shortcut: the spread of a shadow (feMorphology) is left out, until shadows have one in Doory.
  return {
    shadow: {
      color: rgbaToHex({ r: colors[4] * 255, g: colors[9] * 255, b: colors[14] * 255, a: colors[18] }),
      blur: deviation * 2,
      offsetX: number(offsets[0], 'dx') * scale,
      offsetY: number(offsets[0], 'dy') * scale,
    },
  }
}

/** Whether a mask only cuts: plain, fully opaque shapes. Then it is the same as a clip. */
function onlyCuts(mask: Element): boolean {
  const byAlpha = mask.getAttribute('mask-type') === 'alpha'
  return mask.children.length > 0 && [...mask.children].every((shape) => {
    const attr = (name: string): string | null => shape.getAttribute(name) ?? mask.getAttribute(name)
    const fill = attr('fill') ?? '#000000'
    const opaque = !['opacity', 'fill-opacity', 'stroke', 'mask', 'filter', 'clip-path'].some((name) => shape.hasAttribute(name))
    return shape.matches(SHAPES) && opaque && (byAlpha ? /^(?!none|url|rgba|transparent)/.test(fill) : /^(?:white|#fff|#ffffff)$/i.test(fill))
  })
}

/** Reads a `transform` made of translations and scales (all that Figma writes for photos); null for anything else. */
function readTransform(value: string | null): TMat2D | null {
  let matrix: TMat2D = [1, 0, 0, 1, 0, 0]
  for (const [, kind, args] of (value ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = args.trim().split(/[\s,]+/).map(Number)
    const step = kind === 'matrix' ? n : kind === 'translate' ? [1, 0, 0, 1, n[0], n[1] ?? 0] : kind === 'scale' ? [n[0], 0, 0, n[1] ?? n[0], 0, 0] : []
    if (step.length !== 6 || !step.every(Number.isFinite)) return null
    matrix = util.multiplyTransformMatrices(matrix, step as TMat2D)
  }
  return matrix
}

/** The photo a pattern paints, or null when it is not one upright picture (a tile, a rotated picture, a drawing). */
function patternPhoto(pattern: Element): PhotoSource | null {
  const once = pattern.getAttribute('width') === '1' && pattern.getAttribute('height') === '1'
  const child = pattern.children[0]
  if (!once || pattern.children.length !== 1 || pattern.hasAttribute('patternTransform') || pattern.getAttribute('patternContentUnits') !== 'objectBoundingBox') return null
  const image = child.localName === 'use' ? pattern.ownerDocument.getElementById(hrefOf(child).slice(1)) : child
  const outer = child === image ? [1, 0, 0, 1, 0, 0] as TMat2D : readTransform(child.getAttribute('transform'))
  const inner = image?.localName === 'image' ? readTransform(image.getAttribute('transform')) : null
  if (!image || !outer || !inner) return null
  const [a, b, c, d, e, f] = util.multiplyTransformMatrices(outer, inner)
  const w = a * number(image, 'width')
  const h = d * number(image, 'height')
  if (b !== 0 || c !== 0 || !(w > 0 && h > 0)) return null
  return { ...photoFile(image), box: { x: e + a * number(image, 'x'), y: f + d * number(image, 'y'), w, h } }
}

function photoFile(image: Element): Pick<PhotoSource, 'src' | 'name'> {
  return { src: hrefOf(image), name: (image.getAttribute('data-name') ?? '').slice(0, 80) }
}

/** The first colour of a gradient Figma could only write as its own note (angular and diamond gradients). */
function figmaGradientColor(note: string): string | null {
  try {
    const { r, g, b, a } = (JSON.parse(note) as { stops: { color: { r: number; g: number; b: number; a: number } }[] }).stops[0].color
    return rgbaToHex({ r: r * 255, g: g * 255, b: b * 255, a })
  } catch {
    return null
  }
}

export function readSvg(text: string): SvgSource {
  if (text.length > IMPORT_LIMITS.chars) throw new FigmaImportError('too_large')
  if (/<!ENTITY/i.test(text)) throw new FigmaImportError('not_svg')
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) throw new FigmaImportError('not_svg')
  removeUnsafe(root)
  expandCopies(doc)
  flattenStyles(root)
  const { width, height, scale } = sizeRoot(root)
  if (root.querySelectorAll(DRAWN).length > IMPORT_LIMITS.shapes) bundleShapes(root)
  let count = 0
  for (const el of [root, ...root.querySelectorAll('*')]) el.setAttribute('data-n', String(count++))
  const original = doc.cloneNode(true) as Document

  const photos: SvgSource['photos'] = new Map()
  const pictures: SvgSource['pictures'] = new Map()
  const shadows: SvgSource['shadows'] = new Map()
  const blurs: SvgSource['blurs'] = new Map()
  let lostEffects = false

  const numberOf = (el: Element): string => el.getAttribute('data-n') ?? ''
  const standIn = (el: Element, attributes: Record<string, string>): Element => {
    const rect = doc.createElementNS(SVG_NS, 'rect')
    for (const { name, value } of [...el.attributes]) if (!name.includes(':') && name !== 'style') rect.setAttribute(name, value)
    for (const [name, value] of Object.entries(attributes)) rect.setAttribute(name, value)
    return rect
  }
  /** The element becomes a picture, unless it holds text: words matter more than the effect on them. */
  const asPicture = (el: Element): boolean => {
    if (el.localName === 'text' || el.querySelector('text')) return false
    const hasPhoto = [el, ...el.querySelectorAll('*')].some((e) => e.localName === 'image' || used(e, 'fill')?.querySelector('image, use'))
    pictures.set(numberOf(el), hasPhoto)
    const rect = standIn(el, { x: '0', y: '0', width: '1', height: '1', fill: '#000000' })
    rect.removeAttribute('data-shadow')
    el.replaceWith(rect)
    return true
  }
  const cut = (el: Element, mask: Element): void => {
    const id = `cut-${numberOf(mask)}`
    if (!doc.getElementById(id)) {
      const clip = doc.createElementNS(SVG_NS, 'clipPath')
      clip.setAttribute('id', id)
      clip.append(...[...mask.children].map((shape) => shape.cloneNode(true)))
      root.append(clip)
    }
    if (el.hasAttribute('clip-path')) {
      const holder = doc.createElementNS(SVG_NS, 'g')
      el.replaceWith(holder)
      holder.append(el)
      holder.setAttribute('clip-path', `url(#${id})`)
    } else el.setAttribute('clip-path', `url(#${id})`)
  }

  const fillWithPhoto = (el: Element, photo: PhotoSource): void => {
    photos.set(numberOf(el), photo)
    if (el.hasAttribute('stroke')) {
      const border = el.cloneNode() as Element
      border.setAttribute('fill', 'none')
      border.setAttribute('data-n', String(count++))
      el.after(border)
    }
    el.setAttribute('fill', '#000000')
    el.removeAttribute('stroke')
  }

  const visit = (el: Element): void => {
    if (el.matches(DEFINITIONS)) return
    if (el.getAttribute('display') === 'none' || el.hasAttribute('data-figma-skip-parse')) return el.remove()
    if (el.hasAttribute('data-bundle') && asPicture(el)) return

    const filter = used(el, 'filter')
    if (filter) {
      const effect = readFilter(filter, scale)
      const alone = el.matches(SHAPES) ? el : el.querySelectorAll(DRAWN).length === 1 ? el.querySelector(SHAPES) : null
      if (effect === 'other' || (effect !== 'none' && 'blur' in effect && (!alone || used(alone, 'fill')?.localName === 'pattern'))) {
        if (asPicture(el)) return
        lostEffects = true
      } else if (effect !== 'none' && 'shadow' in effect) {
        shadows.set(numberOf(el), effect.shadow)
        el.setAttribute('data-shadow', numberOf(el))
      } else if (effect !== 'none' && 'blur' in effect && alone) blurs.set(numberOf(alone), effect.blur)
    }
    const mask = used(el, 'mask')
    if (mask && onlyCuts(mask)) cut(el, mask)
    else if (mask || used(el, 'clip-path')?.getAttribute('clipPathUnits') === 'objectBoundingBox') {
      if (asPicture(el)) return
      lostEffects = true
    }

    const pattern = used(el, 'fill')
    const note = el.getAttribute('data-figma-gradient-fill')
    if (el.matches(SHAPES) && (pattern?.localName === 'pattern' || used(el, 'stroke')?.localName === 'pattern')) {
      const photo = pattern?.localName === 'pattern' && used(el, 'stroke')?.localName !== 'pattern' ? patternPhoto(pattern) : null
      if (photo) fillWithPhoto(el, photo)
      else asPicture(el)
    } else if (el.localName === 'image') {
      photos.set(numberOf(el), { ...photoFile(el), fit: el.getAttribute('preserveAspectRatio') ?? '' })
      el.replaceWith(standIn(el, { fill: '#000000' }))
    } else if (note) el.setAttribute('fill', figmaGradientColor(note) ?? 'none')
    else if (el.localName === 'line') {
      const path = doc.createElementNS(SVG_NS, 'path')
      for (const { name, value } of [...el.attributes]) if (!name.includes(':')) path.setAttribute(name, value)
      path.setAttribute('d', `M${number(el, 'x1')} ${number(el, 'y1')}L${number(el, 'x2')} ${number(el, 'y2')}`)
      el.replaceWith(path)
    } else if (el.localName === 'text') {
      // Fabric places text by its own measures: this unit square tells where the text's own (0, 0) is, and its scale.
      const probe = doc.createElementNS(SVG_NS, 'rect')
      for (const [name, value] of Object.entries({ width: '1', height: '1', 'data-probe': '', transform: el.getAttribute('transform') ?? '' })) probe.setAttribute(name, value)
      el.before(probe)
      // One style per text: a program that styles the lines instead gets that of the first one.
      for (const { name, value } of [...(el.querySelector('tspan')?.attributes ?? [])]) if (PRESENTATION.test(name) && !el.hasAttribute(name)) el.setAttribute(name, value)
    } else for (const child of [...el.children]) visit(child)
  }
  for (const child of [...root.children]) visit(child)
  // Fabric would try to load the pictures of the definitions, and has no use for the rest.
  root.querySelectorAll('image, pattern, mask, filter').forEach((el) => el.remove())
  if (root.querySelectorAll(DRAWN).length > IMPORT_LIMITS.shapes) throw new FigmaImportError('too_complex')
  return { width, height, svg: new XMLSerializer().serializeToString(doc), original, photos, pictures, shadows, blurs, lostEffects }
}
