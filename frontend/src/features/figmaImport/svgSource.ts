/**
 * Reads an SVG exported from Figma (or another program) and gets it ready for Fabric's SVG parser, which knows
 * shapes, gradients and clips but not photos in a pattern, masks, effects or lines of text. Everything happens in an
 * inert document: nothing of the file is ever inserted in the page, and nothing outside the file is ever loaded.
 */
import { Color, type TMat2D, util } from 'fabric'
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
  /** Elements of any kind in one file. */
  elements: 100_000,
  /** Letters in one file. */
  letters: 100_000,
} as const

/** A small file can ask for endless work (every rule of a style sheet on every element): this much is done at most. */
const MAX_STYLE_CHECKS = 20_000_000
const MAX_STYLE_CHARS = 10_000_000
/** Masks, clips, patterns and effects to draw, counted again for each use: inside one another they multiply. */
const MAX_LAYERS = 50_000
/** Honest attributes are shorter, but for a few: a longer one is only there to slow down who reads it. */
const MAX_ATTRIBUTE = 1000
const LONG_ATTRIBUTES: readonly [RegExp, number][] = [[/^(?:d|points|href|xlink:href)$/, Infinity], [/^(?:style|x|y|dx|dy|values|tableValues|data-figma-.*)$/, 20_000]]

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
  /** Blurs, with the `data-n` number of the element whose filter they are. */
  blurs: Map<string, { size: number; from: string }>
  /** Some effect has no equivalent and was left out or made simpler. */
  lostEffects: boolean
  /** Pictures that are only linked, or text written as a web page, could not be brought in. */
  lostParts: boolean
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const SHAPES = 'path, rect, circle, ellipse, line, polyline, polygon'
const DRAWN = `${SHAPES}, image, text`
const DEFINITIONS = 'defs, clipPath, mask, symbol, marker, pattern, filter, linearGradient, radialGradient, title, desc, metadata'
/** Pictures inside the file only: any other address would make the browser call an outside site. */
const EMBEDDED_PICTURE = /^data:image\/(?:png|jpe?g|webp|gif);base64,/i
const MARKERS = ['marker', 'marker-start', 'marker-mid', 'marker-end']
const PRESENTATION = /^(?:(?:fill|stroke|font|clip|letter|text|stop|flood|marker)(?:-[a-z]+)*|opacity|mask|mask-type|filter|display|visibility|paint-order|mix-blend-mode|white-space)$/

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

/** The rules of a style sheet as [selector, declarations]. */
function readRules(css: string): [string, string][] {
  const bare = css.split('/*').map((part, i) => (i === 0 ? part : part.includes('*/') ? part.slice(part.indexOf('*/') + 2) : '')).join('')
  return bare.split('}').flatMap((rule): [string, string][] => {
    const [body, selector] = rule.split('{').reverse()
    return selector === undefined ? [] : [[selector.trim(), body]]
  })
}

const COLORS = ['fill', 'stroke', 'stop-color', 'flood-color']

/** Tells the colours only a browser knows (`color(display-p3 …)`, which Figma can write) in the way Fabric reads them. */
function colorReader(): (value: string) => string | null {
  const known = new Map<string, string | null>()
  let ctx: CanvasRenderingContext2D | null = null
  const read = (value: string): string | null => {
    if (value.length > MAX_ATTRIBUTE) return null
    const fallback = /^var\(\s*--[^,()]*,(.+)\)$/.exec(value)?.[1].trim()
    if (fallback) return read(fallback)
    if (/^(?:none|inherit|currentcolor|url\(.*)$/i.test(value) || (value && !new Color(value).isUnrecognised)) return value
    ctx ??= util.createCanvasElement().getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.fillStyle = '#010203'
    ctx.fillStyle = value
    if (ctx.fillStyle === '#010203') return null
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return rgbaToHex({ r, g, b, a: a / 255 })
  }
  return (value) => {
    if (!known.has(value)) known.set(value, read(value))
    return known.get(value) ?? null
  }
}

/** The declarations that count here; like in a browser, a colour that isn't one leaves the one before it. */
function readDeclarations(body: string, colorOf: (value: string) => string | null): [string, string][] {
  return body.split(';').flatMap((declaration): [string, string][] => {
    const [name, ...rest] = declaration.split(':')
    const property = name.trim().toLowerCase()
    const written = rest.join(':').replace('!important', '').trim()
    const value = COLORS.includes(property) ? colorOf(written) : written
    return PRESENTATION.test(property) && value !== null && value.length <= MAX_ATTRIBUTE ? [[property, value]] : []
  })
}

/** Moves the rules of `<style>` sheets, then inline styles, into attributes: from here on only attributes count. */
function flattenStyles(root: Element): void {
  const sheets = [...root.querySelectorAll('style')]
  sheets.forEach((sheet) => sheet.remove())
  const rules = sheets.flatMap((sheet) => readRules(sheet.textContent ?? ''))
  if (rules.length * root.querySelectorAll('*').length > MAX_STYLE_CHECKS) throw new FigmaImportError('too_complex')
  const colorOf = colorReader()
  for (const name of COLORS) {
    for (const el of root.querySelectorAll(`[${name}]`)) {
      const color = colorOf((el.getAttribute(name) ?? '').trim())
      if (color === null) el.removeAttribute(name)
      else el.setAttribute(name, color)
    }
  }
  let written = 0
  for (const [selector, body] of rules) {
    let targets: Element[] = []
    try {
      targets = [...root.querySelectorAll(selector)]
    } catch {
      // `@font-face` and the like: not a selector.
    }
    const declarations = readDeclarations(body, colorOf)
    written += targets.length * declarations.reduce((sum, [name, value]) => sum + name.length + value.length, 0)
    if (written > MAX_STYLE_CHARS) throw new FigmaImportError('too_complex')
    for (const el of targets) for (const [name, value] of declarations) el.setAttribute(name, value)
  }
  for (const el of [root, ...root.querySelectorAll('[style]')]) for (const [name, value] of readDeclarations(el.getAttribute('style') ?? '', colorOf)) el.setAttribute(name, value)
  // These two only count in a style.
  for (const name of ['mix-blend-mode', 'font']) for (const el of root.querySelectorAll(`[${name}]`)) el.setAttribute('style', `${name}:${el.getAttribute(name)};${el.getAttribute('style') ?? ''}`)
}

/** Takes out what can run, every address outside the file and what is only there to be slow; true when a visible part was among it. */
function removeUnsafe(root: Element): boolean {
  let lost = false
  for (const el of root.querySelectorAll('script, foreignObject')) {
    // Figma writes gradients and glass as a web page too, without any text.
    if (el.localName === 'foreignObject' && el.textContent?.trim()) lost = true
    el.remove()
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const { name, value } of [...el.attributes]) {
      if (value.length > (LONG_ATTRIBUTES.find(([names]) => names.test(name))?.[1] ?? MAX_ATTRIBUTE)) el.removeAttribute(name)
      // Long stretches of spaces are what slows down most the expressions Fabric reads attributes with.
      else if (/\s\s/.test(value)) el.setAttribute(name, value.replace(/\s+/g, ' '))
    }
    const href = hrefOf(el)
    if (!href || href.startsWith('#') || EMBEDDED_PICTURE.test(href)) continue
    if (el.localName === 'image') {
      lost = true
      el.remove()
    }
    el.removeAttribute('href')
    el.removeAttributeNS(XLINK_NS, 'href')
  }
  return lost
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
    const place = `${el.getAttribute('transform') ?? ''} translate(${number(el, 'x')} ${number(el, 'y')})`
    if (el.parentElement?.localName === 'clipPath' && target?.matches(SHAPES)) {
      // A clip only takes shapes, not groups of them.
      const shape = target.cloneNode() as Element
      shape.removeAttribute('id')
      shape.setAttribute('transform', `${place} ${target.getAttribute('transform') ?? ''}`)
      if (el.hasAttribute('clip-rule')) shape.setAttribute('clip-rule', el.getAttribute('clip-rule') ?? '')
      el.replaceWith(shape)
      continue
    }
    const holder = doc.createElementNS(SVG_NS, 'g')
    for (const { name, value } of [...el.attributes]) if (!/:|^(?:x|y|width|height|href)$/.test(name)) holder.setAttribute(name, value)
    holder.setAttribute('transform', place)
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

/** How many times something is drawn aside before it shows: every use of a mask, clip, pattern or filter, and those inside it. */
function countLayers(root: Element): number {
  const known = new Map<Element, number>()
  const count = (el: Element): number => {
    const before = known.get(el)
    if (before !== undefined) return before
    // Stops at a definition that uses itself, as browsers do.
    known.set(el, 0)
    let sum = 0
    for (const child of el.children) if (!child.matches(DEFINITIONS)) sum += count(child)
    for (const name of ['mask', 'clip-path', 'filter', 'fill', 'stroke', ...MARKERS]) {
      const definition = used(el, name)
      if (definition && !definition.localName.endsWith('Gradient')) sum += 1 + count(definition)
    }
    known.set(el, sum)
    return sum
  }
  return count(root)
}

/** What shows on the page: not the shapes of clips, patterns and the like. */
function drawn(root: Element): Element[] {
  return [...root.querySelectorAll(DRAWN)].filter((el) => !el.closest(DEFINITIONS))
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
  const given = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const viewBox = given.length === 4 && given.every(Number.isFinite) && given[2] > 0 && given[3] > 0 ? given : null
  const side = (name: string): number => {
    const value = root.getAttribute(name)
    return value && !value.includes('%') ? util.parseUnit(value) : 0
  }
  let [w, h] = [side('width'), side('height')]
  if (viewBox) {
    const ratio = viewBox[2] / viewBox[3]
    if (w > 0) h ||= w / ratio
    else if (h > 0) w = h * ratio
    else [w, h] = [viewBox[2], viewBox[3]]
  }
  if (!(w > 0 && h > 0)) throw new FigmaImportError('not_svg')
  const [, , vw, vh] = viewBox ?? [0, 0, w, h]
  const fit = Math.min(1, MAX_DIMENSION_PX / Math.max(w, h))
  const width = clampDimension(w * fit)
  const height = clampDimension(h * fit)
  root.setAttribute('viewBox', (viewBox ?? [0, 0, w, h]).join(' '))
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  // Whole px change the proportions by a hair, which must not leave a margin; a page of other proportions has one.
  if (Math.abs((w * vh) / (h * vw) - 1) < 0.01) root.setAttribute('preserveAspectRatio', 'none')
  return { width, height, scale: Math.min(width / vw, height / vh) }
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

/** Whether a clip is made of shapes only, in the coordinates of what it cuts. */
function isPlainClip(clip: Element): boolean {
  const shapes = [...clip.children].filter((el) => !el.matches(DEFINITIONS))
  return shapes.length > 0 && shapes.every((el) => el.matches(SHAPES) && !el.hasAttribute('clip-path')) && !clip.hasAttribute('clip-path') && clip.getAttribute('clipPathUnits') !== 'objectBoundingBox'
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
  // `image/jpg`, which some programs write, isn't the name of the format: the server wouldn't take it.
  return { src: hrefOf(image).replace(/^data:image\/jpg/i, 'data:image/jpeg'), name: image.getAttribute('data-name') ?? '' }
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
  if (root.querySelectorAll('*').length > IMPORT_LIMITS.elements) throw new FigmaImportError('too_complex')
  const lostParts = removeUnsafe(root)
  expandCopies(doc)
  flattenStyles(root)
  const { width, height, scale } = sizeRoot(root)
  if (countLayers(root) > MAX_LAYERS) throw new FigmaImportError('too_complex')
  if ([...root.querySelectorAll('text')].reduce((sum, el) => sum + (el.textContent?.length ?? 0), 0) > IMPORT_LIMITS.letters) throw new FigmaImportError('too_complex')
  if (drawn(root).length > IMPORT_LIMITS.shapes) bundleShapes(root)
  let count = 0
  for (const el of [root, ...root.querySelectorAll('*')]) el.setAttribute('data-n', String(count++))
  const original = doc.cloneNode(true) as Document
  // Fabric would put a style before the attributes that change below; of all it holds, only this one isn't among them.
  for (const el of [root, ...root.querySelectorAll('[style]')]) el.setAttribute('style', el.hasAttribute('font') ? `font:${el.getAttribute('font')}` : '')

  const photos: SvgSource['photos'] = new Map()
  const pictures: SvgSource['pictures'] = new Map()
  const shadows: SvgSource['shadows'] = new Map()
  const blurs: SvgSource['blurs'] = new Map()
  let lostEffects = root.querySelector('[data-figma-bg-blur-radius]') !== null
  let clips = 0
  let clipShapes = 0

  const numberOf = (el: Element): string => el.getAttribute('data-n') ?? ''
  const standIn = (el: Element, attributes: Record<string, string>): Element => {
    const rect = doc.createElementNS(SVG_NS, 'rect')
    for (const { name, value } of [...el.attributes]) if (!name.includes(':') && name !== 'style' && name !== 'href') rect.setAttribute(name, value)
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
  /**
   * Fabric only knows the nearest clip of a shape. The shapes of every clip are written before what they cut, to be
   * measured like any other; `convert` cuts with them.
   */
  const cut = (el: Element, clip: Element): void => {
    const rule = clip.localName === 'mask' ? 'fill-rule' : 'clip-rule'
    const holder = doc.createElementNS(SVG_NS, 'g')
    holder.setAttribute('data-clip-shape', String(clips))
    holder.setAttribute('transform', `${el.getAttribute('transform') ?? ''} ${clip.getAttribute('transform') ?? ''}`)
    for (const shape of clip.children) {
      if (!shape.matches(SHAPES)) continue
      // Each use of a clip has its own copy, as it can be moved or scaled differently.
      if (++clipShapes > IMPORT_LIMITS.shapes * 2) throw new FigmaImportError('too_complex')
      const copy = shape.cloneNode() as Element
      copy.setAttribute('fill-rule', shape.closest(`[${rule}]`)?.getAttribute(rule) ?? 'nonzero')
      holder.append(copy)
    }
    el.before(holder)
    el.setAttribute('data-clip', `${el.getAttribute('data-clip') ?? ''} ${clips++}`.trim())
  }

  /** Puts the border of a photo in a shape of its own, both in a group that takes what concerned the two together. */
  const splitBorder = (el: Element, own: string, border: string): void => {
    const group = el.ownerDocument.createElementNS(SVG_NS, 'g')
    el.before(group)
    // The effects are measured where the element was: its transform goes along.
    for (const name of ['data-n', 'data-shadow', 'transform', 'filter', 'mask', 'clip-path', 'opacity', 'mix-blend-mode']) {
      if (el.hasAttribute(name)) group.setAttribute(name, el.getAttribute(name) ?? '')
      el.removeAttribute(name)
    }
    if (group.hasAttribute('mix-blend-mode')) group.setAttribute('style', `mix-blend-mode:${group.getAttribute('mix-blend-mode')}`)
    el.removeAttribute('style')
    const line = el.cloneNode() as Element
    line.setAttribute('fill', 'none')
    line.setAttribute('data-n', border)
    el.setAttribute('data-n', own)
    el.removeAttribute('stroke')
    group.append(el, line)
  }
  const fillWithPhoto = (el: Element, photo: PhotoSource): void => {
    if ((el.getAttribute('stroke') ?? 'none') !== 'none') {
      const [own, border] = [String(count++), String(count++)]
      // In both files: either part may have to be drawn.
      const same = original.querySelector(`[data-n="${numberOf(el)}"]`)
      if (same) splitBorder(same, own, border)
      splitBorder(el, own, border)
    }
    photos.set(numberOf(el), photo)
    el.setAttribute('fill', '#000000')
  }

  const visit = (el: Element): void => {
    if (el.matches(DEFINITIONS)) return
    if (el.getAttribute('display') === 'none' || el.hasAttribute('data-figma-skip-parse')) return el.remove()
    if (el.matches(DRAWN) && /^(?:hidden|collapse)$/.test(el.closest('[visibility]')?.getAttribute('visibility') ?? '')) return el.remove()
    if (el.hasAttribute('data-bundle') && asPicture(el)) return

    if (el.matches(SHAPES) && MARKERS.some((name) => used(el.closest(`[${name}]`) ?? el, name)) && asPicture(el)) return

    const filter = used(el, 'filter')
    if (filter) {
      const effect = readFilter(filter, scale)
      const alone = el.matches(SHAPES) ? el : el.querySelectorAll(DRAWN).length === 1 ? el.querySelector(SHAPES) : null
      if (effect === 'other' || (effect !== 'none' && 'blur' in effect && (!alone || used(alone, 'fill')?.localName === 'pattern'))) {
        if (asPicture(el)) return
        lostEffects = true
      } else if (effect !== 'none' && 'shadow' in effect) {
        if (filter.querySelector('feMorphology[radius]:not([radius="0"])')) lostEffects = true
        shadows.set(numberOf(el), effect.shadow)
        el.setAttribute('data-shadow', numberOf(el))
      } else if (effect !== 'none' && 'blur' in effect && alone) blurs.set(numberOf(alone), { size: effect.blur, from: numberOf(el) })
    }
    const mask = used(el, 'mask')
    const clip = used(el, 'clip-path')
    if ((mask && !onlyCuts(mask)) || (clip && !isPlainClip(clip))) {
      if (asPicture(el)) return
      lostEffects = true
    }
    if (mask && onlyCuts(mask)) cut(el, mask)
    if (clip && isPlainClip(clip)) cut(el, clip)

    const pattern = used(el, 'fill')
    const note = el.getAttribute('data-figma-gradient-fill')
    if (note) {
      lostEffects = true
      el.setAttribute('fill', figmaGradientColor(note) ?? 'none')
    }
    if (el.matches(SHAPES) && (pattern?.localName === 'pattern' || used(el, 'stroke')?.localName === 'pattern')) {
      const photo = pattern?.localName === 'pattern' && used(el, 'stroke')?.localName !== 'pattern' ? patternPhoto(pattern) : null
      if (photo) fillWithPhoto(el, photo)
      else asPicture(el)
    } else if (el.localName === 'image') {
      photos.set(numberOf(el), { ...photoFile(el), fit: el.getAttribute('preserveAspectRatio') ?? '' })
      el.replaceWith(standIn(el, { fill: '#000000' }))
    } else if (el.localName === 'line') {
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
      const styles = [...el.querySelectorAll('tspan')].map((line) => [...line.attributes].filter(({ name }) => PRESENTATION.test(name)))
      for (const { name, value } of styles[0] ?? []) if (!el.hasAttribute(name)) el.setAttribute(name, value)
      if (el.querySelector('textPath') || styles.some((style) => style.some(({ name, value }) => el.getAttribute(name) !== value))) lostEffects = true
    } else for (const child of [...el.children]) visit(child)
  }
  for (const child of [...root.children]) visit(child)
  // Fabric would try to load the pictures of the definitions, and has no use for the rest.
  root.querySelectorAll('image, pattern, mask, filter, clipPath').forEach((el) => el.remove())
  root.querySelectorAll('[clip-path]').forEach((el) => el.removeAttribute('clip-path'))
  if (drawn(root).filter((el) => !el.hasAttribute('data-probe') && !el.closest('[data-clip-shape]')).length > IMPORT_LIMITS.shapes) throw new FigmaImportError('too_complex')
  const svg = new XMLSerializer().serializeToString(doc)
  // What is too long for a string comes out empty.
  if (!svg) throw new FigmaImportError('too_complex')
  return { width, height, svg, original, photos, pictures, shadows, blurs, lostEffects, lostParts }
}
