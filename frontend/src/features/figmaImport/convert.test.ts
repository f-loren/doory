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

  it('stops copies of copies and pages with too many pieces', async () => {
    const level = (n: number): string => `<g id="l${n}">${`<use href="#l${n - 1}"/>`.repeat(10)}</g>`
    const bomb = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><defs><rect id="l0" width="1" height="1"/>${[1, 2, 3, 4, 5, 6, 7, 8].map(level).join('')}</defs><use href="#l8"/></svg>`
    expect(await problem(bomb)).toBe('too_complex')
    expect(await problem('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g id="a"><use href="#a"/></g></svg>')).toBe('too_complex')
    expect(await problem(svg('<text font-size="1" fill="black">a</text><rect width="1" height="1" fill="black"/>'.repeat(1001)))).toBe('too_complex')
  }, 30_000)
})
