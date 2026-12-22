// jsdom loads pictures only when asked to; here they are all data: URLs.
// @vitest-environment-options { "resources": "usable" }
import { createCanvas } from 'canvas'
import { FontManager } from '@/editor/engine/fonts'
import type { DocObject } from '@/types/document'
import { importSvg } from './convert'
import { FigmaImportError, readSvg } from './svgSource'

// The SVGs below are written the way Figma exports them: one <tspan> per line, photos in a pattern measured in
// fractions of the shape, a clip as large as the page around everything, effects as chains of filter steps.

function picture(width: number, height: number): string {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ff0000'
  ctx.fillRect(0, 0, width, height)
  return canvas.toDataURL('image/png')
}

const PHOTO = picture(40, 30)

function svg(body: string, defs = ''): string {
  return `<svg width="400" height="500" viewBox="0 0 400 500" fill="none" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<g clip-path="url(#clip0)"><rect width="400" height="500" fill="#F4EFE6"/>${body}</g>
<defs><clipPath id="clip0"><rect width="400" height="500" fill="white"/></clipPath>
<image id="image0" data-name="scala.png" width="40" height="30" preserveAspectRatio="none" xlink:href="${PHOTO}"/>${defs}</defs></svg>`
}

const pattern = (transform: string): string =>
  `<pattern id="pattern0" patternContentUnits="objectBoundingBox" width="1" height="1"><use xlink:href="#image0" transform="${transform}"/></pattern>`

const shadowFilter = (extra = ''): string => `<filter id="f0" x="0" y="0" width="400" height="500" filterUnits="userSpaceOnUse">
<feFlood flood-opacity="0" result="BackgroundImageFix"/><feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
<feOffset dx="2" dy="4"/><feGaussianBlur stdDeviation="3"/><feComposite in2="hardAlpha" operator="out"/>
<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0.5 0"/><feBlend mode="normal" in2="BackgroundImageFix" result="e1"/>
<feBlend mode="normal" in="SourceGraphic" in2="e1" result="shape"/>${extra}</filter>`

const load = (text: string) => importSvg(text, new FontManager(null))
const objectsOf = async (text: string): Promise<DocObject[]> => (await load(text)).page.objects
const problem = async (text: string): Promise<string> => load(text).then(() => 'none', (error: unknown) => (error instanceof FigmaImportError ? error.code : String(error)))
const centre = (o: DocObject): [number, number] => [Math.round(o.left as number), Math.round(o.top as number)]

describe('page', () => {
  it('has the size of the file and takes the first full rectangle as background', async () => {
    const got = await load(svg('<rect x="10" y="20" width="100" height="50" fill="black"/>'))
    expect([got.width, got.height]).toEqual([400, 500])
    expect(got.page.background).toEqual({ type: 'solid', color: '#f4efe6' })
    expect(got.parts).toEqual([{ kind: 'shape', box: { left: 10, top: 20, width: 100, height: 50 } }])
    // The clip of the page cuts nothing: it is left out.
    expect(got.page.objects[0]).toMatchObject({ type: 'rect', fill: '#000000', width: 100, height: 50, scaleX: 1, strokeWidth: 0 })
    expect(got.page.objects[0].clipPath).toBeUndefined()
  })

  it('reads a file with a view box only', async () => {
    const got = await load('<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 10 200 100"><circle cx="60" cy="60" r="20" fill="red"/></svg>')
    expect([got.width, got.height]).toEqual([200, 100])
    expect(centre(got.page.objects[0])).toEqual([50, 50])
  })
})

describe('text', () => {
  const text = (lines: string, attributes = ''): string =>
    svg(`<text fill="#111111" xml:space="preserve" style="white-space: pre" font-family="Arial" font-size="20" font-weight="700" letter-spacing="-0.02em" ${attributes}>${lines}</text>`)

  it('joins the lines that were wrapped and keeps the breaks that were typed', async () => {
    const [o] = await objectsOf(text('<tspan x="40" y="100">Una serata </tspan><tspan x="40" y="124">insieme&#10;</tspan><tspan x="40" y="148">Ingresso libero</tspan>'))
    expect(o).toMatchObject({ type: 'textbox', text: 'Una serata insieme\nIngresso libero', fontSize: 20, fontWeight: 700, charSpacing: -20, fill: '#111111', textAlign: 'left' })
    expect(o.fontFamily).toBe('"Arial", sans-serif')
    expect((o.lineHeight as number) * 1.13 * 20).toBeCloseTo(24, 3)
    // The first baseline stays at y = 100.
    expect((o.top as number) - (o.height as number) / 2 + 20 * 1.13 * 0.778).toBeCloseTo(100, 3)
    expect((o.left as number) - (o.width as number) / 2).toBeCloseTo(40, 3)
  })

  it('finds centred and right aligned lines from where they start', async () => {
    const measure = createCanvas(1, 1).getContext('2d')
    measure.font = 'normal 400 20px Arial, sans-serif'
    const at = (line: string, y: number, share: number): string => `<tspan x="${200 - measure.measureText(line).width * share}" y="${y}">${line}</tspan>`
    const lines = (share: number): string => svg(`<text fill="black" xml:space="preserve" font-family="Arial" font-size="20">${at('Corta', 100, share)}${at('Una riga lunga', 124, share)}</text>`)
    expect((await objectsOf(lines(0.5)))[0].textAlign).toBe('center')
    expect((await objectsOf(lines(1)))[0].textAlign).toBe('right')
  })

  it('keeps rotation, and turns a scale into the font size', async () => {
    const [turned] = await objectsOf(text('<tspan x="0" y="20">FOTO</tspan>', 'transform="translate(300 200) rotate(-90)"'))
    expect(turned.angle).toBeCloseTo(-90)
    const [scaled] = await objectsOf(text('<tspan x="0" y="20">FOTO</tspan>', 'transform="matrix(2 0 0 2 10 10)"'))
    expect(scaled).toMatchObject({ fontSize: 40, scaleX: 1, scaleY: 1 })
  })

  it('keeps paragraphs apart: whole empty lines inside one box, any other space with a box each', async () => {
    const spans = (...ys: number[]): string => ys.map((y, i) => `<tspan x="20" y="${y}">Riga ${i}&#10;</tspan>`).join('')
    const text = (...ys: number[]): string => svg(`<text xml:space="preserve" font-family="Arial" font-size="20" fill="black">${spans(...ys)}</text>`)
    expect((await objectsOf(text(40, 64, 112))).map((o) => o.text)).toEqual(['Riga 0\nRiga 1\n\nRiga 2'])
    const apart = await objectsOf(text(40, 64, 100, 124))
    expect(apart.map((o) => o.text)).toEqual(['Riga 0\nRiga 1', 'Riga 2\nRiga 3'])
    expect((apart[1].top as number) - (apart[0].top as number)).toBeCloseTo(60, 1)
    expect(apart[0].lineHeight).toBe(apart[1].lineHeight)
  })

  it('leaves the inside of outlined letters empty, and nothing of a hidden text', async () => {
    const [o, ...rest] = await objectsOf(svg('<text font-size="40" stroke="#C2410C" stroke-width="2"><tspan x="20" y="60">NO</tspan></text><g visibility="hidden"><text font-size="40" fill="black">via</text></g>'))
    expect(o).toMatchObject({ fill: 'transparent', effects: { outline: { color: '#c2410c', width: 2 } } })
    expect(rest).toEqual([])
  })

  it('says when a frame cut a text, which comes in whole, but not when the text was inside it', async () => {
    const inFrame = (size: number): string => svg(`<g clip-path="url(#frame)"><text font-family="Arial" font-size="${size}" fill="black"><tspan x="60" y="100">2026</tspan></text></g>`, '<clipPath id="frame"><rect x="40" y="40" width="100" height="100" rx="12" fill="white"/></clipPath>')
    expect(await load(inFrame(20))).toMatchObject({ lostEffects: false, parts: [{ kind: 'text' }] })
    expect(await load(inFrame(90))).toMatchObject({ lostEffects: true, parts: [{ kind: 'text' }] })
  })
})

describe('photos', () => {
  it('crops the photo to the part its shape showed', async () => {
    // A 4:3 photo that covers a square: the scale is the height's, an eighth is cut on either side.
    const got = await load(svg('<rect x="50" y="60" width="120" height="120" fill="url(#pattern0)"/>', pattern('matrix(0.0333333 0 0 0.0333333 -0.166667 0)')))
    const [o] = got.page.objects
    expect(got.parts[0].kind).toBe('photo')
    expect(o).toMatchObject({ type: 'image', name: 'scala.png', src: PHOTO })
    expect([o.cropX, o.cropY, o.width, o.height].map((v) => Math.round(v as number))).toEqual([5, 0, 30, 30])
    expect(o.scaleX).toBeCloseTo(4, 2)
    expect(centre(o)).toEqual([110, 120])
  })

  it('keeps round corners, circles and outlines as the mask, and the border as a shape of its own', async () => {
    const fill = 'fill="url(#pattern0)"'
    const got = await objectsOf(svg(`<rect x="0" y="0" width="80" height="60" rx="15" ${fill} stroke="#111111" stroke-width="2"/><circle cx="200" cy="100" r="30" ${fill}/><path d="M10 200L90 200L50 260Z" ${fill}/>`, pattern('scale(0.025 0.0333333)')))
    expect(got.map((o) => o.type)).toEqual(['image', 'rect', 'image', 'image'])
    expect(got[0]).toMatchObject({ maskShape: 'rounded', maskRadius: 0.25 })
    expect(got[1]).toMatchObject({ fill: 'transparent', stroke: '#111111', strokeWidth: 2 })
    expect(got[2].maskShape).toBe('circle')
    expect((got[3].maskShape as { path: string }).path).toBe('M 0 0 L 100 0 L 50 100 Z')
  })

  it('crops a photo to the frame that cut it', async () => {
    const [o] = await objectsOf(svg('<g clip-path="url(#frame)"><rect x="100" y="100" width="80" height="60" fill="url(#pattern0)"/></g>', `${pattern('scale(0.025 0.0333333)')}<clipPath id="frame"><rect x="120" y="110" width="40" height="40" rx="10" fill="white"/></clipPath>`))
    expect([o.cropX, o.cropY, o.width, o.height].map((v) => Math.round(v as number))).toEqual([10, 5, 20, 20])
    expect(o).toMatchObject({ maskShape: 'rounded', maskRadius: 0.25 })
    expect(centre(o)).toEqual([140, 130])
  })

  it('keeps the border of a photo that two frames cut, whichever of the two has to be drawn', async () => {
    const { pictures, photos, original } = readSvg(svg('<rect x="40" y="40" width="80" height="60" fill="url(#pattern0)" stroke="#111111" stroke-width="16" opacity="0.5" style="stroke:#111111"/>', pattern('scale(0.025 0.0333333)')))
    expect(pictures.size).toBe(0)
    const [photo] = photos.keys()
    const drawn = [...original.querySelectorAll('g[opacity] > rect')].map((el) => [el.getAttribute('data-n') === photo, el.getAttribute('fill'), el.getAttribute('stroke'), el.getAttribute('style')])
    expect(drawn).toEqual([[true, 'url(#pattern0)', null, null], [false, 'none', '#111111', null]])
    const frames = '<clipPath id="a"><rect x="20" y="20" width="80" height="100"/></clipPath><clipPath id="b"><rect x="50" y="20" width="100" height="100"/></clipPath>'
    const got = await load(svg('<g clip-path="url(#a)"><g clip-path="url(#b)"><rect x="40" y="40" width="80" height="60" fill="url(#pattern0)" stroke="#111111" stroke-width="16"/></g></g>', pattern('scale(0.025 0.0333333)') + frames))
    expect(got.parts.map((part) => part.kind)).toEqual(['photo', 'effect'])
  })

  it('looks past the frames that cut nothing to the one that does', async () => {
    const frames = '<clipPath id="card"><rect x="120" y="110" width="40" height="40" rx="10" fill="white"/></clipPath><clipPath id="wide"><rect x="50" y="50" width="200" height="200" fill="white"/></clipPath>'
    const inside = (body: string): string => svg(`<g clip-path="url(#card)"><g clip-path="url(#wide)">${body}</g></g>`, `${pattern('scale(0.025 0.0333333)')}${frames}`)
    const [photo] = await objectsOf(inside('<rect x="100" y="100" width="80" height="60" fill="url(#pattern0)"/>'))
    expect(photo).toMatchObject({ type: 'image', maskShape: 'rounded', maskRadius: 0.25 })
    const [shape] = await objectsOf(inside('<rect x="100" y="100" width="80" height="60" fill="#2E6BFF"/>'))
    expect(shape).toMatchObject({ type: 'rect', width: 80, clipPath: { width: 40, rx: 10 } })
    const [name] = await objectsOf(svg(`<rect width="80" height="60" fill="url(#pattern0)"/>`, pattern('scale(0.025 0.0333333)')).replace('scala.png', `${'a'.repeat(79)}😀😀`))
    expect(name.name).toBe(`${'a'.repeat(79)}😀`)
  })

  it('never fills the hole of a frame, and says when a photo was only linked', async () => {
    const ring = '<path fill-rule="evenodd" clip-rule="evenodd" d="M20 20H120V120H20ZM50 50H90V90H50Z"/>'
    const holed = await load(svg('<g clip-path="url(#ring)"><rect x="20" y="20" width="100" height="100" fill="#2E6BFF"/><rect x="20" y="20" width="100" height="100" fill="url(#pattern0)"/></g>', `${pattern('scale(0.025 0.0333333)')}<clipPath id="ring">${ring}</clipPath>`))
    expect(holed.page.objects[0].clipPath).toMatchObject({ fillRule: 'evenodd' })
    // The photo is drawn instead (the canvas of the tests can't draw a photo in a pattern: here nothing is left of it).
    expect(holed.page.objects.filter((o) => o.maskShape)).toEqual([])
    expect(holed.lostParts).toBe(false)
    expect((await load(svg('<image width="80" height="60" href="foto.jpg"/>'))).lostParts).toBe(true)
  })
})

describe('shapes and effects', () => {
  it('turns a drop shadow into a shadow, cast by the card and not by the text on it', async () => {
    const got = await objectsOf(svg('<g filter="url(#f0)"><rect x="10" y="10" width="200" height="100" fill="#FFD400"/><text font-family="Arial" font-size="20" fill="black"><tspan x="20" y="50">Con</tspan></text></g>', shadowFilter()))
    expect((got[0].effects as { shadow: unknown }).shadow).toEqual({ color: '#ff000080', blur: 6, offsetX: 2, offsetY: 4 })
    expect(got[1].effects).toBeUndefined()
  })

  it('turns an effect Doory lacks into a picture, but never a text', async () => {
    const grain = shadowFilter('<feTurbulence type="fractalNoise"/>')
    const shape = await load(svg('<g filter="url(#f0)"><rect x="10" y="10" width="100" height="100" fill="#FFD400"/></g>', grain))
    expect(shape.parts[0].kind).toBe('effect')
    expect(shape.page.objects[0].type).toBe('image')
    expect(shape.lostEffects).toBe(false)
    const words = await load(svg('<g filter="url(#f0)"><text font-family="Arial" font-size="20" fill="black"><tspan x="20" y="50">Con</tspan></text></g>', grain))
    expect(words.parts[0].kind).toBe('text')
    expect(words.lostEffects).toBe(true)
  })

  it('draws a pattern of tiles as a picture', async () => {
    const tiles = '<pattern id="tiles" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#ff0000"/></pattern>'
    const got = await load(svg('<rect x="50" y="60" width="100" height="100" fill="url(#tiles)"/>', tiles))
    expect(got.parts[0].kind).toBe('effect')
    expect(got.page.objects[0].type).toBe('image')
    // Cut to what shows: from the first tile's corner to the last one's.
    expect(got.parts[0].box).toEqual({ left: 50, top: 60, width: 95, height: 95 })
  })

  it('scales borders with the shape', async () => {
    const [o] = await objectsOf(svg('<g transform="scale(0.5)"><rect x="100" y="100" width="200" height="200" stroke="white" stroke-width="20" stroke-dasharray="8 4"/></g>'))
    expect(o).toMatchObject({ stroke: '#ffffff', strokeWidth: 10, strokeUniform: true, strokeDashArray: [4, 2], scaleX: 0.5 })
  })

  it('reads a plain mask as a clip', async () => {
    const [o] = await objectsOf(svg('<mask id="m" style="mask-type:alpha"><circle cx="60" cy="60" r="30" fill="#D9D9D9"/></mask><g mask="url(#m)"><rect x="20" y="20" width="100" height="100" fill="#2E6BFF"/></g>'))
    expect(o.type).toBe('rect')
    expect((o.clipPath as { type: string }).type.toLowerCase()).toBe('circle')
  })

  it('leaves whole what the edge of the page cuts, and draws what two frames cut', async () => {
    const [bleeding] = await objectsOf(svg('<circle cx="400" cy="250" r="50" fill="#2E6BFF"/>'))
    expect(bleeding.type).toBe('circle')
    expect(bleeding.clipPath).toBeUndefined()
    const frames = '<clipPath id="a"><rect x="20" y="20" width="100" height="100" fill="white"/></clipPath><clipPath id="b"><rect x="60" y="60" width="100" height="100" fill="white"/></clipPath>'
    const twice = await load(svg('<g clip-path="url(#a)"><g clip-path="url(#b)"><rect x="10" y="10" width="200" height="200" fill="#2E6BFF"/></g></g>', frames))
    expect(twice.parts).toEqual([{ kind: 'effect', box: { left: 60, top: 60, width: 60, height: 60 } }])
  })

  it('draws the shadow of a see-through card, unless there is a text on it', async () => {
    const glass = '<rect x="10" y="10" width="200" height="100" fill="white" fill-opacity="0.1"/><rect x="10" y="10" width="200" height="100" stroke="white"/>'
    const card = await load(svg(`<g filter="url(#f0)">${glass}</g>`, shadowFilter()))
    expect(card.parts.map((part) => part.kind)).toEqual(['effect'])
    expect(card.page.objects[0].effects).toBeUndefined()
    const text = '<text font-size="20" fill="black"><tspan x="20" y="50">Con</tspan></text>'
    const written = await load(svg(`<g filter="url(#f0)">${glass}${text}</g>`, shadowFilter()))
    expect(written.parts.map((part) => part.kind)).toEqual(['shape', 'shape', 'text'])
    expect([written.lostEffects, written.page.objects[0].effects]).toEqual([true, undefined])
  })

  it('keeps a blend mode out of the run of shapes after it', async () => {
    const many = '<path d="M10 50h8v8h-8z" fill="#111111"/>'.repeat(21)
    const got = await objectsOf(svg(`<g style="mix-blend-mode:multiply"><rect x="60" y="60" width="200" height="100" fill="#FFD400"/></g>${many}`))
    expect(got.map((o) => [o.type, o.globalCompositeOperation])).toEqual([['rect', 'multiply'], ['group', 'source-over']])
  })

  it('makes one element of a group that fades, blends or casts a shadow as a whole, when its shapes cross', async () => {
    const group = (attributes: string, x: number, more = ''): string =>
      svg(`<g opacity="0.8"><g ${attributes}><rect x="10" y="10" width="50" height="50" fill="red" opacity="0.5"/><rect x="${x}" y="10" width="50" height="50" fill="blue"/>${more}</g></g>`, shadowFilter())
    const faded = await load(group('id="marchio" opacity="0.5"', 40))
    expect(faded.page.objects).toMatchObject([{ type: 'group', name: 'marchio', opacity: 0.4, elementId: 'upload:svg' }])
    expect((faded.page.objects[0].objects as DocObject[]).map((o) => o.opacity)).toEqual([0.5, 1])
    expect(faded.lostEffects).toBe(false)
    expect(await objectsOf(group('opacity="0.5"', 60))).toMatchObject([{ type: 'rect', opacity: 0.2 }, { type: 'rect', opacity: 0.4 }])
    expect(await objectsOf(group('style="mix-blend-mode:multiply"', 40))).toMatchObject([{ globalCompositeOperation: 'multiply', objects: [{ globalCompositeOperation: 'source-over' }, { globalCompositeOperation: 'source-over' }] }])
    expect(await objectsOf(group('filter="url(#f0)"', 40))).toMatchObject([{ type: 'group', effects: { shadow: { blur: 6 } } }])
    const written = await load(group('opacity="0.5"', 40, '<text font-size="20" fill="black"><tspan x="20" y="50">Con</tspan></text>'))
    expect([written.parts.length, written.lostEffects]).toEqual([3, true])
  })

  it('casts the shadow of a photo from the photo, not from the border on it', async () => {
    const got = await load(svg('<g filter="url(#f0)"><rect x="100" y="100" width="80" height="60" fill="url(#pattern0)"/><rect x="95" y="95" width="90" height="70" stroke="white" stroke-width="10"/></g>', pattern('scale(0.025 0.0333333)') + shadowFilter()))
    expect(got.page.objects.map((o) => [o.type, Boolean((o.effects as { shadow?: unknown } | undefined)?.shadow)])).toEqual([['image', true], ['rect', false]])
    expect(got.lostEffects).toBe(true)
  })

  it('draws a line with an arrow at its end', async () => {
    const arrow = '<marker id="a" markerWidth="10" markerHeight="10" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="red"/></marker>'
    expect((await load(svg('<g marker-end="url(#a)"><path d="M40 60H300" stroke="red" stroke-width="4"/></g>', arrow))).parts.map((part) => part.kind)).toEqual(['effect'])
  })

  it('makes one element of a drawing with many shapes', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `<path d="M${i * 10} 50h8v8h-8z" fill="${i % 2 ? '#111111' : '#FF3D7F'}"/>`).join('')
    const got = await load(svg(many))
    expect(got.parts).toHaveLength(1)
    expect(got.page.objects[0]).toMatchObject({ type: 'group', elementId: 'upload:svg' })
  })

  it('reads style sheets and copies, as other programs write them', async () => {
    const got = await objectsOf('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><style>.a{fill:#00ff00}</style><defs><symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol></defs><circle class="a" cx="50" cy="50" r="10"/><use xlink:href="#s" x="20" y="20" width="20" height="20" fill="#0000ff"/></svg>')
    expect(got[0].fill).toBe('#00ff00')
    expect(got[1].fill).toBe('#0000ff')
    expect(centre(got[1])).toEqual([30, 30])
  })
})

describe('files of other programs', () => {
  it('keeps the plain colour next to one only some browsers know', async () => {
    const wide = (hex: string): string => `fill="${hex}" style="fill:${hex};fill:color(display-p3 0.9 0.2 0.1);fill-opacity:1;"`
    const got = await load(svg(`<rect width="50" height="50" ${wide('#C2410C')}/><text font-size="20" ${wide('#2E6BFF')}><tspan x="20" y="90">Ciao</tspan></text><rect x="60" width="50" height="50" fill="var(--fill-0, #FFD400)"/><g fill="#00FF00"><circle cx="200" cy="200" r="20" fill="colore"/></g>`))
    expect(got.page.objects.map((o) => o.fill)).toEqual(['#c2410c', '#2e6bff', '#ffd400', '#00ff00'])
  })

  it('says when a text loses its gradient, its second colour or its curve', async () => {
    const gradient = '<linearGradient id="g"><stop stop-color="#FF0000"/><stop offset="1" stop-color="#0000FF"/></linearGradient>'
    const text = (attributes: string, body = '<tspan x="20" y="60">Ciao</tspan>'): string => svg(`<text font-size="40" ${attributes}>${body}</text>`, gradient + pattern('scale(0.025 0.0333333)'))
    const outlined = await load(text('stroke="url(#g)" stroke-width="3"'))
    expect(outlined).toMatchObject({ lostEffects: true, page: { objects: [{ fill: 'transparent', effects: { outline: { color: '#ff0000', width: 3 } } }] } })
    expect(await load(text('fill="url(#pattern0)"'))).toMatchObject({ lostEffects: true, page: { objects: [{ fill: '#000000' }] } })
    expect((await load(text('', '<tspan x="20" y="60" fill="red">Ci</tspan><tspan fill="blue">ao</tspan>'))).lostEffects).toBe(true)
    expect((await load(text('', '<tspan x="20" y="60" fill="red">Ci</tspan><tspan fill="red">ao</tspan>'))).lostEffects).toBe(false)
  })

  it('reads a clip made of a copy, and keeps the proportions of the drawing', async () => {
    const got = await load('<svg xmlns="http://www.w3.org/2000/svg" width="200" viewBox="0 0 100 50"><defs><circle id="s" cx="20" cy="20" r="10"/></defs><clipPath id="c"><use href="#s" x="5"/></clipPath><g clip-path="url(#c)"><rect width="60" height="50" fill="#ff0000"/></g></svg>')
    expect([got.width, got.height]).toEqual([200, 100])
    expect(got.page.objects[0].clipPath).toMatchObject({ radius: 10 })
    // As high as wide around a drawing twice as wide: it stays in the middle.
    const [square] = await objectsOf('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 50"><rect x="40" y="0" width="20" height="50" fill="#ff0000"/></svg>')
    expect(centre(square)).toEqual([100, 100])
    expect([square.scaleX, square.scaleY]).toEqual([2, 2])
  })
})

describe('files that are not safe or not readable', () => {
  it('drops scripts and everything outside the file', () => {
    const { svg: ready, original } = readSvg(svg('<script>alert(1)</script><foreignObject><p>x</p></foreignObject><image width="10" height="10" xlink:href="https://example.org/a.png"/><a xlink:href="https://example.org"><rect width="5" height="5" fill="black"/></a>'))
    for (const text of [ready, new XMLSerializer().serializeToString(original)]) expect(text).not.toMatch(/script|foreignObject|example\.org/)
    expect(ready).toContain('width="5"')
  })

  it('refuses what is not a drawing', async () => {
    expect(await problem('ciao')).toBe('not_svg')
    expect(await problem('<html xmlns="http://www.w3.org/1999/xhtml"/>')).toBe('not_svg')
    expect(await problem('<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')).toBe('not_svg')
    expect(await problem('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe('not_svg')
  })

  it('makes pictures of long stretches of shapes when the page has too many', async () => {
    const dots = '<circle cx="5" cy="5" r="4" fill="black"/>'
    const got = await load(svg(`${dots.repeat(1500)}<text font-family="Arial" font-size="20" fill="black"><tspan x="20" y="50">Con</tspan></text>${dots.repeat(501)}`))
    expect(got.parts.map((part) => part.kind)).toEqual(['effect', 'text', 'effect'])
  }, 30_000)

  it('gives up on a style sheet, and ignores attributes, made to hang the browser', async () => {
    const file = (style: string, body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><style>${style}</style>${body}</svg>`
    expect(await problem(file(`*{${`stroke-dasharray:${'b'.repeat(900)};`.repeat(20)}}`, '<g/>'.repeat(1000)))).toBe('too_complex')
    expect(await problem(file('g{fill:red}'.repeat(3000), '<g/>'.repeat(7000)))).toBe('too_complex')
    expect(await problem(file('/*'.repeat(100_000), `<rect width="5" height="5" fill="red" transform="${'a'.repeat(200_000)}"/>`))).toBe('none')
  }, 30_000)

  it('stops masks inside masks, endless texts and attributes full of spaces', async () => {
    const masks = (levels: number): string => Array.from({ length: levels }, (_, i) => `<mask id="m${i}">${`<rect width="9" height="9" fill="#eee" ${i ? `mask="url(#m${i - 1})"` : ''}/>`.repeat(10)}</mask>`).join('')
    expect(await problem(svg('<rect width="9" height="9" fill="blue" mask="url(#m5)"/>', masks(6)))).toBe('too_complex')
    expect(() => readSvg(svg('<rect width="9" height="9" fill="blue" mask="url(#m2)"/>', masks(3)))).not.toThrow()
    expect(() => readSvg(svg('<rect width="9" height="9" mask="url(#a)"/>', '<mask id="a"><rect width="9" height="9" mask="url(#a)"/></mask>'))).not.toThrow()
    expect(await problem(svg(`<text font-size="20" fill="black">${'parola '.repeat(15_000)}</text>`))).toBe('too_complex')
    const spaces = ' '.repeat(20_000)
    expect(await problem(svg(`<path fill="red" d="M10 10H20V20Z${spaces}"/><text style="font:x${spaces}x" font-size="20" fill="red" x="5" y="50">ciao</text><path fill="red" d="M0 0a1 1${spaces}x"/>`))).toBe('none')
  })

  it('counts the shapes of the page, not those of its clips and texts', async () => {
    const clipped = Array.from({ length: 1001 }, (_, i) => `<clipPath id="c${i}"><rect width="${3 + i}" height="3"/></clipPath><rect width="5" height="5" fill="red" clip-path="url(#c${i})"/>`).join('')
    const { svg: ready, pictures } = readSvg(svg(clipped))
    expect(pictures.size).toBe(0)
    expect(ready.match(/data-clip-shape/g)).toHaveLength(1002)
  }, 30_000)

  it('stops copies of copies and pages with too many pieces', async () => {
    const level = (n: number): string => `<g id="l${n}">${`<use href="#l${n - 1}"/>`.repeat(10)}</g>`
    const bomb = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><defs><rect id="l0" width="1" height="1"/>${[1, 2, 3, 4, 5, 6, 7, 8].map(level).join('')}</defs><use href="#l8"/></svg>`
    expect(await problem(bomb)).toBe('too_complex')
    expect(await problem('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g id="a"><use href="#a"/></g></svg>')).toBe('too_complex')
    expect(await problem(svg('<text font-size="1" fill="black">a</text><rect width="1" height="1" fill="black"/>'.repeat(1001)))).toBe('too_complex')
    // One clip of many shapes, used many times.
    const clip = `<clipPath id="many">${'<rect width="1" height="1"/>'.repeat(100)}</clipPath>`
    expect(await problem(svg('<rect width="5" height="5" clip-path="url(#many)" fill="black"/>'.repeat(41), clip))).toBe('too_complex')
  }, 30_000)
})
