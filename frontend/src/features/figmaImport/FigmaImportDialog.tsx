import { FileUp, Image, Shapes, Sparkle, TriangleAlert, Type, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { safeLinkUrl } from '@/editor/engine/api/style'
import { readableOn, rgbaToHex } from '@/editor/engine/colors'
import { fontsInObjects } from '@/editor/engine/docOps'
import type { FontManager } from '@/editor/engine/fonts'
import { createTextbox } from '@/editor/engine/objects/factories'
import { renderPageToCanvas } from '@/editor/engine/render'
import { serializeObject } from '@/editor/engine/serialization'
import type { UserFonts } from '@/editor/fonts/userFonts'
import { msg } from '@/i18n/catalog'
import { UploadFontsDialog } from '@/pages/dashboard/BrandPageUpload'
import { type DocPage, type DoryDocument, SCHEMA_VERSION } from '@/types/document'
import { Button, Dialog, Input, Switch } from '@/ui'
import { type ImportedPage, importSvg, type PartKind } from './convert'
import { FigmaImportError, type FigmaImportProblem, IMPORT_LIMITS } from './svgSource'
import styles from './FigmaImportDialog.module.css'

export interface FigmaImportDialogProps {
  onClose(): void
  fonts: FontManager
  userFonts: UserFonts
  /** The main button: what importing does here. */
  action: string
  /** A club's instance: the pages can go among its templates too. */
  club: boolean
  /** Stores the finished pages; resolves with what went wrong, in words, or with null. */
  onImport(document: DoryDocument, title: string, asTemplate: boolean): Promise<string | null>
}

interface ReadPage extends ImportedPage {
  name: string
  preview: string
  /** Colour that can be read where the credit goes. */
  creditColor: string
}

const PREVIEW_SIDE = 1100
/** With more pictures than this, storing them takes long enough to say so. */
const MANY_PICTURES = 50
/** What the server takes for a title, counted like it does. */
const MAX_TITLE = 200

const PROBLEMS: Record<FigmaImportProblem, string> = {
  not_svg: '“{name}” isn’t an SVG file that Doory can read.',
  too_large: '“{name}” is too large: the limit is {limit} MB.',
  too_complex: '“{name}” has too many shapes to be edited here.',
}

const KINDS: readonly { kind: PartKind; icon: LucideIcon; name: string; about: string }[] = [
  { kind: 'text', icon: Type, name: 'Text', about: 'Can be rewritten, in another font too' },
  { kind: 'photo', icon: Image, name: 'Photos', about: 'Can be replaced with yours' },
  { kind: 'shape', icon: Shapes, name: 'Shapes', about: 'Colour and size can change' },
  { kind: 'effect', icon: Sparkle, name: 'Effects', about: 'Grain and the like come in as pictures: they move, but their colours can’t change' },
]

/** The average colour of the strip at the bottom left of the page, where the credit is written. */
function creditColorOn(canvas: HTMLCanvasElement): string {
  const [w, h] = [Math.ceil(canvas.width * 0.5), Math.ceil(canvas.height * 0.04)]
  const { data } = canvas.getContext('2d')!.getImageData(0, canvas.height - h, w, h)
  const sum = [0, 0, 0]
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4] += data[i]
  const [r, g, b] = sum.map((v) => v / (data.length / 4))
  return readableOn(rgbaToHex({ r, g, b, a: 1 }))
}

async function readFile(file: File, fonts: FontManager): Promise<ReadPage> {
  if (file.size > IMPORT_LIMITS.chars) throw new FigmaImportError('too_large')
  const page = await importSvg(await file.text(), fonts)
  const canvas = await renderPageToCanvas(page.page, page, { resolveSrc: async (src) => src, ensureFonts: (uses) => fonts.ensure(uses) }, { multiplier: Math.min(1, PREVIEW_SIDE / Math.max(page.width, page.height)) })
  return { ...page, name: [...(file.name.replace(/\.svg$/i, '').trim() || file.name)].slice(0, MAX_TITLE).join(''), preview: canvas.toDataURL('image/webp', 0.85), creditColor: creditColorOn(canvas) }
}

/** `figma.com/community/file/123`: the address as short as it can be and still lead to the template. */
function shortLink(link: string): string {
  const bare = link.trim().replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/$/, '')
  return /^figma\.com\/community\/file\/\d+/.exec(bare)?.[0] ?? bare
}

/** The credit in small type at the bottom left of the page, tagged like the club's other credits. */
function withCredit(page: ReadPage, text: string, link: string): DocPage {
  const side = Math.min(page.width, page.height)
  const size = Math.max(8, Math.round(side * 0.016))
  const box = createTextbox(page, { x: 0, y: 0 }, { text, preset: 'body', width: page.width - side * 0.06, fontSize: size, fill: page.creditColor, textAlign: 'left' })
  box.set({ left: page.width / 2, top: page.height - side * 0.02 - box.height / 2 })
  const address = link.trim()
  const url = address && safeLinkUrl(/^https?:\/\//i.test(address) ? address : `https://${address}`)
  return { ...page.page, objects: [...page.page.objects, { ...serializeObject(box), name: 'crediti', ...(url ? { link: { url } } : {}) }] }
}

/**
 * The window that brings in templates exported from Figma as SVG: first the files, then a look at what of them can be
 * changed. Nothing is stored before the main button: the files are read in the browser.
 */
export function FigmaImportDialog({ onClose, fonts, userFonts, action, club, onImport }: FigmaImportDialogProps) {
  const [files, setFiles] = useState<File[]>([])
  const [pages, setPages] = useState<ReadPage[]>([])
  const [missing, setMissing] = useState<string[]>([])
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [current, setCurrent] = useState(0)
  const [shown, setShown] = useState<PartKind>('text')
  /** The files have no text and the person chose to go on with them. */
  const [accepted, setAccepted] = useState(false)
  const [author, setAuthor] = useState('')
  const [link, setLink] = useState('')
  const [writeCredit, setWriteCredit] = useState(true)
  const [asTemplate, setAsTemplate] = useState(false)
  /** Of the template; null until it is typed, and then the first file's stands in. */
  const [name, setName] = useState<string | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  /** Reading that is no longer wanted (the window closed, other files chosen) must not come back. */
  const reading = useRef(0)
  useEffect(() => () => void reading.current++, [])
  const content = useRef<HTMLDivElement>(null)
  // A step takes the button that was pressed away with it, and the keyboard would be left outside the window.
  useEffect(() => {
    if (!uploading && (document.activeElement ?? document.body) === document.body) content.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
  })

  const read = async (chosen: File[]): Promise<void> => {
    if (chosen.length === 0) return
    const mine = ++reading.current
    const sorted = [...chosen].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    setBusy('reading')
    setProblem(null)
    const done: ReadPage[] = []
    for (const file of sorted) {
      try {
        done.push(await readFile(file, fonts))
      } catch (error) {
        if (mine !== reading.current) return
        // Anything else is a fault of ours: the person only needs to know which file, the console says why.
        if (!(error instanceof FigmaImportError)) console.error(error)
        const code = error instanceof FigmaImportError ? error.code : 'not_svg'
        setProblem(msg(PROBLEMS[code], { name: file.name, limit: IMPORT_LIMITS.chars / 1_000_000 }))
        setBusy(null)
        return
      }
      if (mine !== reading.current) return
    }
    const absent = await fonts.unavailable(done.flatMap((p) => fontsInObjects(p.page.objects)))
    if (mine !== reading.current) return
    setFiles(sorted)
    setPages(done)
    setMissing(absent)
    setBusy(null)
  }

  const back = (): void => {
    setPages([])
    setCurrent(0)
    setShown('text')
    setAccepted(false)
    setName(null)
    setProblem(null)
  }

  const finish = async (): Promise<void> => {
    setBusy('importing')
    setProblem(null)
    const last = pages[pages.length - 1]
    const [who, where] = [author.trim(), shortLink(link)]
    const credit = who ? msg('From a template by {author}', { author: where ? `${who}, ${where}` : who }) : where && msg('From a template: {link}', { link: where })
    const [{ width, height }] = pages
    const trouble = await onImport({
      schemaVersion: SCHEMA_VERSION,
      width,
      height,
      unit: 'px',
      pages: pages.map((p) => {
        const page = p !== last || !credit ? p.page : writeCredit ? withCredit(p, credit, link) : { ...p.page, notes: credit }
        return { ...page, name: p.name, ...(p.width === width && p.height === height ? {} : { width: p.width, height: p.height }) }
      }),
    }, (asTemplate && name?.trim()) || pages[0].name, asTemplate)
    // Without a problem the window is on its way out, and stays as it is until then.
    if (trouble === null) return
    setProblem(trouble)
    setBusy(null)
  }

  const page = pages[current]
  const count = (kind: PartKind, among = pages): number => among.reduce((sum, p) => sum + p.parts.filter((part) => part.kind === kind).length, 0)
  const wordless = pages.length > 0 && count('text') === 0

  const show = (kind: PartKind): void => {
    setShown(kind)
    if (page && count(kind, [page]) === 0) setCurrent(Math.max(0, pages.findIndex((p) => count(kind, [p]) > 0)))
  }

  const alert = problem ? (
    <p className={styles.problem} role="alert">
      {problem}
    </p>
  ) : null

  if (!page) {
    return (
      <Dialog
        open
        onClose={onClose}
        size="xl"
        className={styles.choose}
        title={msg('Import from Figma')}
        description={msg('First, in Figma:')}
        aside={
          <div className={styles.stage}>
            <div
              className={styles.zone}
              data-over={over || undefined}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(true)
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setOver(false)
                if (!busy) void read([...e.dataTransfer.files])
              }}
            >
              <FileUp size={36} aria-hidden="true" />
              <div>
                <p className={styles.zoneTitle} role="status">
                  {busy ? msg('Reading the files…') : msg('Drop the SVG files here')}
                </p>
                <p className={styles.small}>{msg('Each file becomes a page, in order of name')}</p>
              </div>
              <Button loading={busy !== null} onClick={() => input.current?.click()}>
                {msg('Choose files')}
              </Button>
              <input
                ref={input}
                type="file"
                multiple
                accept=".svg,image/svg+xml"
                hidden
                data-testid="figma-files"
                onChange={(e) => {
                  void read([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
              {alert}
            </div>
          </div>
        }
        footer={
          <Button variant="ghost" onClick={onClose}>
            {msg('Cancel')}
          </Button>
        }
      >
        <div ref={content} className={styles.how}>
          <ol className={styles.steps}>
            <li>{msg('Open the template in Figma and click the edge of the page you want.')}</li>
            <li>{msg('At the bottom of the right column, add an “Export” and choose SVG.')}</li>
            <li>{msg('Open the three dots of Export and untick “Outline text”: that way text stays text.')}</li>
            <li>{msg('Export one file for each page and bring them here.')}</li>
          </ol>
          <p className={styles.small}>{msg('SVG files made with other programs work too.')}</p>
        </div>
      </Dialog>
    )
  }

  const size = pages.every((p) => p.width === page.width && p.height === page.height) ? `, ${page.width} × ${page.height} px` : ''
  const asksForText = wordless && !accepted
  return (
    <>
      <Dialog
        open
        onClose={() => busy !== 'importing' && onClose()}
        size="xl"
        title={asksForText ? msg('There is no text in these files') : msg('What you can edit')}
        description={`${pages.length === 1 ? msg('1 page') : msg('{count} pages', { count: pages.length })}${size}`}
        aside={
          <div className={styles.stage}>
            <div className={styles.preview}>
              <div className={styles.sheet} style={{ aspectRatio: `${page.width} / ${page.height}`, '--ratio': page.width / page.height } as React.CSSProperties}>
                <img src={page.preview} alt={msg('Preview of page {page}', { page: current + 1 })} />
                {page.parts.map(({ kind, box }, i) =>
                  kind === shown && !asksForText ? (
                    <span key={i} className={styles.mark} data-testid="import-mark" style={{ left: `${(box.left / page.width) * 100}%`, top: `${(box.top / page.height) * 100}%`, width: `${(box.width / page.width) * 100}%`, height: `${(box.height / page.height) * 100}%` }} />
                  ) : null,
                )}
              </div>
            </div>
            {pages.length > 1 ? (
              <div className={styles.thumbs}>
                {pages.map((p, i) => (
                  <button key={p.page.id} type="button" className={styles.thumb} aria-label={msg('Page {page}', { page: i + 1 })} aria-pressed={i === current} onClick={() => setCurrent(i)}>
                    <img src={p.preview} alt="" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        }
        footer={
          asksForText ? (
            <>
              <Button variant="ghost" onClick={() => {
                  setAccepted(true)
                  show('shape')
                }}>
                {msg('Import anyway')}
              </Button>
              <Button className={styles.main} onClick={back}>
                {msg('Choose other files')}
              </Button>
            </>
          ) : (
            <>
              {busy === 'importing' && count('photo') + count('effect') > MANY_PICTURES ? (
                <p className={styles.waiting} role="status">
                  {msg('There are many pictures: storing them can take a few minutes.')}
                </p>
              ) : (
                alert
              )}
              <Button variant="ghost" disabled={busy !== null} onClick={back}>
                {msg('Go back')}
              </Button>
              <Button className={styles.main} loading={busy !== null} onClick={() => void finish()}>
                {action}
              </Button>
            </>
          )
        }
      >
        <div ref={content} className={styles.review}>
          {asksForText ? (
            <div className={styles.warning}>
              <TriangleAlert size={18} aria-hidden="true" />
              <div>
                <p>{msg('The words show, but they are drawings: they can’t be rewritten.')}</p>
                <p>{msg('It usually happens when “Outline text” stays ticked in Figma. Untick it in the three dots of Export, export again and choose the new files.')}</p>
              </div>
            </div>
          ) : null}
          <ul className={styles.kinds}>
            {KINDS.filter(({ kind }) => kind === 'text' || count(kind) > 0).map(({ kind, icon: Icon, name, about }) => (
              <li key={kind}>
                <button type="button" className={styles.kind} aria-pressed={shown === kind && !asksForText} disabled={asksForText || count(kind) === 0} onClick={() => show(kind)}>
                  <Icon size={18} aria-hidden="true" />
                  <span className={styles.kindText}>
                    <strong>{msg(name)}</strong>
                    <span className={styles.small}>{msg(kind === 'text' && wordless ? 'No text to rewrite' : kind === 'shape' && wordless ? 'Including the letters of the titles' : about)}</span>
                  </span>
                  <span className={styles.count}>{count(kind)}</span>
                </button>
              </li>
            ))}
          </ul>
          {pages.some((p) => p.lostEffects) ? <p className={styles.small}>{msg('Some Figma effects don’t exist in Doory: they were left out or made simpler.')}</p> : null}
          {pages.some((p) => p.lostParts) ? <p className={styles.small}>{msg('Some pictures or texts were left out: they aren’t inside the file, or Doory can’t read them.')}</p> : null}
          {missing.length > 0 ? (
            <div className={styles.warning}>
              <TriangleAlert size={18} aria-hidden="true" />
              <div>
                <p>
                  <strong>{missing.length === 1 ? msg('{font} isn’t among Doory’s fonts', { font: missing[0] }) : msg('{fonts} aren’t among Doory’s fonts', { fonts: missing.join(', ') })}</strong>
                </p>
                <p>{msg('For now the text uses another one')}</p>
              </div>
              {userFonts.getSnapshot().canManage ? (
                <Button size="sm" variant="secondary" loading={busy === 'reading'} disabled={busy === 'importing'} onClick={() => setUploading(true)}>
                  {msg('Upload font')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {asksForText ? null : (
            <section className={styles.section}>
              <div>
                <h3>{msg('Credit required')}</h3>
                <p className={styles.small}>{msg('Figma’s free templates ask you to name their author. If the template is yours, leave this empty.')}</p>
              </div>
              <Input wrapperClassName={styles.field} label={msg('Author')} value={author} maxLength={120} onChange={(e) => setAuthor(e.target.value)} />
              <Input wrapperClassName={styles.field} label={msg('Link')} value={link} maxLength={300} inputMode="url" onChange={(e) => setLink(e.target.value)} />
              <Switch className={styles.switch} label={msg('Write the credit on the page')} description={club ? msg('Small, at the bottom of the last one. Turned off, name the author in the caption yourselves.') : msg('Small, at the bottom of the last one. Turned off, it goes in the notes of the page.')} checked={writeCredit} onChange={(e) => setWriteCredit(e.target.checked)} />
            </section>
          )}
          {club && !asksForText ? (
            <div className={styles.section}>
              <Switch
                className={styles.switch}
                label={msg('Save among the club’s templates too')}
                description={msg('Everyone finds it on the Templates page and starts from a copy.')}
                checked={asTemplate}
                onChange={(e) => {
                  flushSync(() => setAsTemplate(e.target.checked))
                  // The field appears below the end of what is in sight.
                  nameField.current?.scrollIntoView?.({ block: 'center' })
                }}
              />
              {asTemplate ? <Input ref={nameField} wrapperClassName={styles.field} label={msg('Name')} value={name ?? pages[0].name} maxLength={MAX_TITLE} onChange={(e) => setName(e.target.value)} /> : null}
            </div>
          ) : null}
        </div>
      </Dialog>
      <UploadFontsDialog
        open={uploading}
        upload={(data, options) => userFonts.upload(data, options)}
        onClose={() => {
          setUploading(false)
          // The width of every line depends on the font: the files are read again with it.
          void read(files)
        }}
      />
    </>
  )
}
