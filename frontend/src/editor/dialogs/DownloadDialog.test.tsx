import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateLocale } from '@/i18n/catalog'
import { setLocale } from '@/i18n/locale'
import { ApiError } from '@/lib/api/client'
import { createBlankDocument } from '@/lib/document'
import { type SizePresetCatalogue, buildCatalogue, setSizePresetsForTests } from '@/lib/sizePresets'
import type { DocPage, DoryDocument } from '@/types/document'
import { createMemoryAdapter } from '../dev/memoryAdapter'
import { EditorProvider } from '../EditorProvider'
import { EditorEngine } from '../engine/editor'
import { saveLastExport } from '../engine/export/choices'
import { downloadFiles, runExport } from '../engine/export/exporter'
import { DEFAULT_EXPORT_OPTIONS } from '../engine/export/registry'
import { t } from '../strings'
import { DownloadDialog } from './DownloadDialog'
import { ComparePreview } from './download/ComparePreview'
import { OptimizerCard } from './download/OptimizerCard'
import type { ImageOptimizeInfo, OptimizeImageInput, OptimizedImage } from '@/types/adapter'

vi.mock('../engine/export/exporter', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/export/exporter')>()
  return { ...real, downloadFiles: vi.fn(), runExport: vi.fn(real.runExport) }
})

type ExportPdf = NonNullable<ReturnType<typeof createMemoryAdapter>['adapter']['exportPdf']>

function mixed(): DoryDocument {
  const base = createBlankDocument(1080, 1080)
  const page = (id: string, width?: number, height?: number): DocPage => ({ id, background: { type: 'solid', color: '#ffffff' }, objects: [], ...(width ? { width, height } : {}) })
  return { ...base, pages: [page('a'), page('b', 794, 1123), page('c', 794, 1123), page('d', 400, 300)] }
}

function setup({ server = true, doc = mixed(), id = 'design-1' }: { server?: boolean; doc?: DoryDocument; id?: string } = {}) {
  const handle = createMemoryAdapter()
  const exportPdf = vi.fn<ExportPdf>(async () => new Blob(['%PDF-1.7'], { type: 'application/pdf' }))
  if (server) handle.adapter.exportPdf = exportPdf
  const engine = new EditorEngine({ adapter: handle.adapter, document: doc, meta: { id, title: 'Menu', mode: server ? 'account' : 'guest' }, ephemeral: true })
  const view = render(
    <EditorProvider engine={engine} portalRoot={document.body}>
      <DownloadDialog />
    </EditorProvider>,
  )
  return { engine, exportPdf, view }
}

const dialog = () => screen.getByRole('dialog', { name: t.dialog.downloadTitle })
const pick = (name: RegExp | string) => userEvent.click(within(dialog()).getByRole('radio', { name }))
const download = () => userEvent.click(within(dialog()).getByRole('button', { name: t.dialog.downloadButton }))
/** Pages and file names sit under More settings. */
const more = () => userEvent.click(within(dialog()).getByRole('button', { name: new RegExp(t.dialog.downloadMoreSettings) }))

describe('Download dialog: print options', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
    vi.useRealTimers()
    setLocale('en')
  })

  it('renders the German purpose heading and preserves capitalized page nouns in the summary', async () => {
    await activateLocale('de')
    const ctx = setup()
    engine = ctx.engine
    expect(screen.getByRole('heading', { name: 'Verwenden für' })).toBeInTheDocument()
    const moreSettings = screen.getByRole('button', { name: /Weitere Einstellungen/ })
    expect(moreSettings).toHaveTextContent('Alle Seiten')
    expect(moreSettings).not.toHaveTextContent('alle seiten')
  })

  it('shows the print section for the PDF formats only', async () => {
    const ctx = setup()
    engine = ctx.engine
    expect(screen.queryByTestId('print-section')).toBeNull() // PNG is first
    await pick(/^PDF/)
    expect(screen.getByTestId('print-section')).toBeInTheDocument()
    await pick(/^SVG/)
    expect(screen.queryByTestId('print-section')).toBeNull()
    await pick(/Print-quality PDF/)
    expect(screen.getByTestId('print-section')).toBeInTheDocument()
  })

  it('the print-quality PDF is only offered when the server can make it', () => {
    const ctx = setup({ server: false })
    engine = ctx.engine
    expect(within(dialog()).queryByRole('radio', { name: /Print-quality PDF/ })).toBeNull()
    expect(within(dialog()).getByRole('radio', { name: /^PDF/ })).toBeInTheDocument()
  })

  it('has the three presets, and Screen is the starting point', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    const presets = within(screen.getByRole('radiogroup', { name: t.print.preset }))
    expect(presets.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      `${t.print.presets.screen}${t.print.presetHints.screen}`,
      `${t.print.presets.standard}${t.print.presetHints.standard}`,
      `${t.print.presets.custom}${t.print.presetHints.custom}`,
    ])
    expect(presets.getByRole('radio', { name: new RegExp(t.print.presets.screen) })).toBeChecked()
    expect(screen.getByRole('switch', { name: new RegExp(t.print.cropMarks) })).not.toBeChecked()
  })

  it('Standard print is 3 mm of bleed and crop marks; the numbers follow and the preview draws them', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    expect(screen.getByTestId('print-preview')).toHaveAttribute('data-bleed', 'false')
    await pick(new RegExp(t.print.presets.standard))
    expect(screen.getByRole('textbox', { name: t.print.bleed })).toHaveValue('3')
    expect(screen.getByRole('switch', { name: new RegExp(t.print.cropMarks) })).toBeChecked()
    const preview = screen.getByTestId('print-preview')
    expect(preview).toHaveAttribute('data-bleed', 'true')
    expect(preview).toHaveAttribute('data-marks', 'true')
    expect(preview.querySelector('[data-part="marks"]')?.querySelectorAll('line')).toHaveLength(8)
    expect(preview).toHaveAccessibleName(/3 mm bleed/)
    expect(screen.getByText('= 11 px')).toBeInTheDocument()
    await pick(new RegExp(t.print.presets.screen))
    expect(screen.getByRole('textbox', { name: t.print.bleed })).toHaveValue('0')
    expect(screen.getByTestId('print-preview')).toHaveAttribute('data-bleed', 'false')
  })

  it('typing a bleed or flipping the marks turns the setup into Custom; the bleed stays within 0 to 10 mm', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    const bleed = screen.getByRole('textbox', { name: t.print.bleed })
    await userEvent.clear(bleed)
    await userEvent.type(bleed, '4.5{Enter}')
    expect(screen.getByRole('radio', { name: new RegExp(t.print.presets.custom) })).toBeChecked()
    expect(bleed).toHaveValue('4.5')
    await userEvent.clear(bleed)
    await userEvent.type(bleed, '25{Enter}')
    expect(bleed).toHaveValue('10')
    await userEvent.click(screen.getByRole('switch', { name: new RegExp(t.print.cropMarks) }))
    expect(screen.getByRole('switch', { name: new RegExp(t.print.cropMarks) })).not.toBeChecked()
    expect(screen.getByTestId('print-preview')).toHaveAttribute('data-marks', 'false')
  })

  it('says how large a page becomes with the bleed and the marks, or that every page grows when they differ in size', async () => {
    const uniform = setup({ doc: createBlankDocument(800, 600) })
    engine = uniform.engine
    await pick(/^PDF/)
    expect(screen.queryByTestId('print-sheet')).toBeNull()
    await pick(new RegExp(t.print.presets.standard))
    expect(screen.getByTestId('print-sheet')).toHaveTextContent('Each page is 868 × 668 px with bleed and crop marks.')
    await userEvent.click(screen.getByRole('switch', { name: new RegExp(t.print.cropMarks) }))
    expect(screen.getByTestId('print-sheet')).toHaveTextContent('Each page is 823 × 623 px with bleed.')
    uniform.view.unmount()
    uniform.engine.dispose()

    localStorage.clear()
    const sizes = setup()
    engine = sizes.engine
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    expect(screen.getByTestId('print-sheet')).toHaveTextContent('Each page grows by the bleed and crop marks.')
    expect(screen.getByText(t.print.bleedHelp)).toBeInTheDocument()
  })

  it('tells the bleed in the unit of the design', async () => {
    const doc = mixed()
    const ctx = setup({ doc: { ...doc, unit: 'in' } })
    engine = ctx.engine
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    expect(screen.getByText('= 0.12 in')).toBeInTheDocument()
  })

  it('sums up the chosen pages and their sizes, and follows the page selection', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    expect(screen.getByTestId('print-summary')).toHaveTextContent('4 pages · 3 sizes: 1080×1080, A4, 400×300')
    await more()
    await pick(new RegExp(t.dialog.downloadCurrentPage))
    expect(screen.getByTestId('print-summary')).toHaveTextContent('1 page · 1 size: 1080×1080')
    await pick(t.dialog.downloadRange)
    await userEvent.type(screen.getByRole('textbox', { name: t.dialog.downloadRange }), '2-3')
    expect(screen.getByTestId('print-summary')).toHaveTextContent('2 pages · 1 size: A4')
  })

  it('an invalid range blocks the download and says so', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    await more()
    await pick(t.dialog.downloadRange)
    await userEvent.type(screen.getByRole('textbox', { name: t.dialog.downloadRange }), '1-9')
    expect(screen.getByTestId('print-summary')).toHaveTextContent(t.print.noPages)
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeDisabled()
  })

  it('says which engine makes the file, and that colours are RGB', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    expect(screen.getByText(t.print.engineClient)).toBeInTheDocument()
    expect(screen.getByTestId('print-colour-note')).toHaveTextContent(/RGB/)
    await pick(/Print-quality PDF/)
    expect(screen.getByText(t.print.engineServer)).toBeInTheDocument()
  })

  it('remembers the choice for this design, and only for this design', async () => {
    const first = setup({ id: 'one' })
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    const bleed = screen.getByRole('textbox', { name: t.print.bleed })
    await userEvent.clear(bleed)
    await userEvent.type(bleed, '6{Enter}')
    first.view.unmount()
    first.engine.dispose()

    const again = setup({ id: 'one' })
    await pick(/^PDF/)
    expect(screen.getByRole('textbox', { name: t.print.bleed })).toHaveValue('6')
    expect(screen.getByRole('radio', { name: new RegExp(t.print.presets.custom) })).toBeChecked()
    again.view.unmount()
    again.engine.dispose()

    const other = setup({ id: 'two' })
    engine = other.engine
    await pick(/^PDF/)
    expect(screen.getByRole('textbox', { name: t.print.bleed })).toHaveValue('0')
  })

  it('works when the browser refuses to store anything', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    const ctx = setup()
    engine = ctx.engine
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    expect(screen.getByRole('textbox', { name: t.print.bleed })).toHaveValue('3')
    vi.restoreAllMocks()
  })
})

describe('Download dialog: making the file', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
    vi.useRealTimers()
  })

  it('sends the options of the Standard print preset with the sizes of every page', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/Print-quality PDF/)
    await pick(new RegExp(t.print.presets.standard))
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalledTimes(1))
    const [input] = ctx.exportPdf.mock.calls[0]
    expect(input).toMatchObject({ bleedMm: 3, cropMarks: true, title: 'Menu', width: 1080, height: 1080 })
    expect(input.sizes).toEqual([
      { width: 1080, height: 1080 },
      { width: 794, height: 1123 },
      { width: 794, height: 1123 },
      { width: 400, height: 300 },
    ])
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toBe('Menu-print.pdf')
    expect(ctx.engine.state.ui.dialog).toBeNull()
  })

  it('the Screen setup sends no bleed and no marks', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/Print-quality PDF/)
    await download()
    await waitFor(() => expect(ctx.exportPdf).toHaveBeenCalled())
    expect(ctx.exportPdf.mock.calls[0][0]).toMatchObject({ bleedMm: 0, cropMarks: false })
  })

  it('a chosen range sends only those pages', async () => {
    const ctx = setup()
    engine = ctx.engine
    await pick(/Print-quality PDF/)
    await more()
    await pick(t.dialog.downloadRange)
    await userEvent.type(screen.getByRole('textbox', { name: t.dialog.downloadRange }), '1, 4')
    await download()
    await waitFor(() => expect(ctx.exportPdf).toHaveBeenCalled())
    expect(ctx.exportPdf.mock.calls[0][0].sizes).toEqual([
      { width: 1080, height: 1080 },
      { width: 400, height: 300 },
    ])
  })

  it('without a server the same options make the PDF in the browser', async () => {
    const ctx = setup({ server: false })
    engine = ctx.engine
    await pick(/^PDF/)
    await pick(new RegExp(t.print.presets.standard))
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalledTimes(1), { timeout: 20_000 })
    const [files] = vi.mocked(downloadFiles).mock.calls[0]
    expect(files[0].filename).toBe('Menu.pdf')
    expect(files[0].blob.size).toBeGreaterThan(1000)
  }, 30_000)

  it('shows progress with what is going on, and Cancel stops the download without closing the dialog', async () => {
    const ctx = setup()
    engine = ctx.engine
    let seen: AbortSignal | undefined
    ctx.exportPdf.mockImplementation(
      (input) =>
        new Promise<Blob>((_resolve, reject) => {
          seen = input.signal
          input.onUploadProgress?.(0.4)
          input.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    await pick(/Print-quality PDF/)
    await download()
    const bar = await screen.findByRole('progressbar')
    await waitFor(() => expect(screen.getByTestId('export-stage')).toHaveTextContent(t.print.stage.uploading))
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeGreaterThan(0)
    expect(within(dialog()).queryByRole('button', { name: t.dialog.downloadCopy })).toBeNull()
    await userEvent.click(within(dialog()).getByRole('button', { name: t.print.cancel }))
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
    expect(seen?.aborted).toBe(true)
    expect(screen.queryByTestId('export-problem')).toBeNull()
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeEnabled()
    expect(engine?.state.toasts.at(-1)?.message).toBe(t.print.cancelled)
    expect(downloadFiles).not.toHaveBeenCalled()
  })

  it('closing the dialog while it works cancels the request', async () => {
    const ctx = setup()
    engine = ctx.engine
    let seen: AbortSignal | undefined
    ctx.exportPdf.mockImplementation((input) => {
      seen = input.signal
      return new Promise<Blob>(() => undefined)
    })
    await pick(/Print-quality PDF/)
    await download()
    await screen.findByRole('progressbar')
    await userEvent.click(within(dialog()).getByRole('button', { name: t.dialog.close }))
    expect(seen?.aborted).toBe(true)
  })
})

describe('Download dialog: when the print service says no', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
    vi.useRealTimers()
  })

  const fail = (status: number, code: string, message: string, extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) => new ApiError({ status, code, message, ...extra })

  it('a busy service: counts down the wait it asked for, then Try again works', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(503, 'export_busy', 'busy', { retryAfter: 2 }))
    await pick(/Print-quality PDF/)
    await download()
    const problem = await screen.findByTestId('export-problem')
    expect(problem).toHaveAttribute('data-kind', 'busy')
    expect(problem).toHaveTextContent(t.print.problems.busy)
    const retry = within(problem).getByRole('button', { name: /Try again in \d s/ })
    expect(retry).toBeDisabled()
    await waitFor(() => expect(within(screen.getByTestId('export-problem')).getByRole('button', { name: t.print.retry })).toBeEnabled(), { timeout: 4000 })
    await userEvent.click(within(screen.getByTestId('export-problem')).getByRole('button', { name: t.print.retry }))
    await waitFor(() => expect(downloadFiles).toHaveBeenCalledTimes(1))
    expect(ctx.exportPdf).toHaveBeenCalledTimes(2)
  })

  it('a timeout: advises fewer pages and can be retried at once', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(504, 'export_timeout', 'too slow'))
    await pick(/Print-quality PDF/)
    await download()
    const problem = await screen.findByTestId('export-problem')
    expect(problem).toHaveTextContent(t.print.problems.timeout)
    expect(problem).toHaveTextContent(t.print.problems.timeoutHint)
    expect(within(problem).getByRole('button', { name: t.print.retry })).toBeEnabled()
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeEnabled()
  })

  it('an unusable font: says what the server said and offers no retry', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(400, 'invalid_font', 'A requested font file does not exist.'))
    await pick(/Print-quality PDF/)
    await download()
    const problem = await screen.findByTestId('export-problem')
    expect(problem).toHaveTextContent('A requested font file does not exist.')
    expect(within(problem).queryByRole('button')).toBeNull()
  })

  it('an unavailable service points to the standard PDF', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(503, 'export_unavailable', 'no browser'))
    await pick(/Print-quality PDF/)
    await download()
    expect(await screen.findByTestId('export-problem')).toHaveTextContent(t.print.problems.unavailableHint)
  })

  it('a new failure replaces the old message, and a new download clears it', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(504, 'export_timeout', 'slow')).mockRejectedValueOnce(fail(500, 'export_failed', 'boom'))
    await pick(/Print-quality PDF/)
    await download()
    expect(await screen.findByTestId('export-problem')).toHaveAttribute('data-kind', 'timeout')
    await download()
    await waitFor(() => expect(screen.getByTestId('export-problem')).toHaveAttribute('data-kind', 'failed'))
    expect(screen.getAllByTestId('export-problem')).toHaveLength(1)
  })

  it('a failure of the browser-side export is shown with its own words', async () => {
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(new Error('An image in this design could not be embedded.'))
    await pick(/Print-quality PDF/)
    await download()
    expect(await screen.findByRole('alert')).toHaveTextContent('An image in this design could not be embedded.')
  })

  it('keeps the countdown honest when time passes (fake timers)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = setup()
    engine = ctx.engine
    ctx.exportPdf.mockRejectedValueOnce(fail(503, 'export_busy', 'busy', { retryAfter: 3 }))
    await pick(/Print-quality PDF/)
    await download()
    const problem = await screen.findByTestId('export-problem')
    expect(within(problem).getByRole('button')).toHaveTextContent('Try again in 3 s')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(within(screen.getByTestId('export-problem')).getByRole('button')).toHaveTextContent('Try again in 2 s')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(within(screen.getByTestId('export-problem')).getByRole('button')).toHaveTextContent(t.print.retry)
  })
})

describe('Download dialog: file names', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  const story = (): DoryDocument => ({ ...createBlankDocument(1080, 1920), meta: { presetId: 'instagram-story' } })

  it('uses the selected page name for the preview and the JPG download', async () => {
    const doc = mixed()
    doc.pages[3].name = 'Café menu 猫'
    ;({ engine } = setup({ doc }))
    await pick(/^JPG/)
    await more()
    await pick(t.dialog.downloadRange)
    await userEvent.type(screen.getByRole('textbox', { name: t.dialog.downloadRange }), '4')
    expect(screen.getByTestId('download-filename')).toHaveTextContent('Café menu 猫.jpg')
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toBe('Café menu 猫.jpg')
  })

  it('remembers a switch to detailed design names with a timestamp even when the page has a name', async () => {
    const doc = story()
    doc.pages[0].name = 'Cover'
    ;({ engine } = setup({ doc }))
    await pick(/^PNG/)
    await more()
    expect(screen.getByTestId('download-filename')).toHaveTextContent('Cover.png')
    expect(within(dialog()).queryByRole('switch', { name: t.dialog.downloadNamesTimestamp })).toBeNull()
    await userEvent.click(within(dialog()).getByRole('radio', { name: t.dialog.downloadNamesStructured }))
    expect(screen.getByTestId('download-filename')).toHaveTextContent('menu_instagram_instagram-story_1080x1920.png')
    await userEvent.click(within(dialog()).getByRole('switch', { name: t.dialog.downloadNamesTimestamp }))
    expect(screen.getByTestId('download-filename')).toHaveTextContent(/menu_instagram_instagram-story_1080x1920_\d{10}\.png/)
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toMatch(/^menu_instagram_instagram-story_1080x1920_\d{10}\.png$/)
    expect(localStorage.getItem('doory-export-filenames')).toBe('structured')
    expect(localStorage.getItem('doory-export-filename-timestamp')).toBe('on')
  })

  it("starts from the instance's default", async () => {
    const handle = createMemoryAdapter()
    handle.adapter.exportFilenames = { style: 'structured', timestamp: false }
    engine = new EditorEngine({ adapter: handle.adapter, document: story(), meta: { id: 'd', title: 'Menu', mode: 'account' }, ephemeral: true })
    render(
      <EditorProvider engine={engine} portalRoot={document.body}>
        <DownloadDialog />
      </EditorProvider>,
    )
    await more()
    expect(within(dialog()).getByRole('radio', { name: t.dialog.downloadNamesStructured })).toBeChecked()
  })
})

describe('Download dialog: pictures', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  const story = (): DoryDocument => ({ ...createBlankDocument(1080, 1920), meta: { presetId: 'instagram-story' } })
  const OPTIMIZE: ImageOptimizeInfo = {
    formats: ['png', 'jpg', 'webp', 'avif'],
    optimizers: [
      { id: 'builtin', name: 'Built-in', formats: ['jpg', 'png'], sendsOffsite: false },
      { id: 'custom', name: 'Our optimizer', formats: ['png', 'jpg', 'webp', 'avif'], sendsOffsite: true },
    ],
    default: 'builtin',
  }

  function withServer(doc: DoryDocument, answer: (input: OptimizeImageInput) => Promise<OptimizedImage>) {
    const handle = createMemoryAdapter()
    handle.adapter.imageOptimize = OPTIMIZE
    const optimizeImage = vi.fn(answer)
    handle.adapter.optimizeImage = optimizeImage
    const created = new EditorEngine({ adapter: handle.adapter, document: doc, meta: { id: 'd', title: 'Menu', mode: 'account' }, ephemeral: true })
    render(
      <EditorProvider engine={created} portalRoot={document.body}>
        <DownloadDialog />
      </EditorProvider>,
    )
    return { engine: created, optimizeImage }
  }

  const sizeField = () => within(dialog()).getByRole('textbox', { name: t.dialog.downloadSize })

  it("starts on the design's own size: its card, JPG at 1x and the Balanced stop", () => {
    ;({ engine } = setup({ doc: story() }))
    const own = within(dialog()).getByRole('button', { name: /Instagram Story/ })
    expect(own).toHaveAttribute('aria-pressed', 'true')
    expect(own).toHaveTextContent(t.dialog.downloadYourSize)
    expect(within(dialog()).getByRole('radio', { name: /^JPG/ })).toBeChecked()
    expect(sizeField()).toHaveValue('1x')
    expect(within(dialog()).getByRole('spinbutton', { name: t.dialog.downloadQualityValue })).toHaveValue(82)
    expect(within(dialog()).getByRole('button', { name: /Balanced/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('download-size')).toHaveTextContent('1,080 × 1,920 px')
  })

  it('has no own-size card for a custom size, and a card sets the format and its options', async () => {
    ;({ engine } = setup())
    expect(within(dialog()).queryByText(t.dialog.downloadYourSize)).toBeNull()
    await userEvent.click(within(dialog()).getByRole('button', { name: new RegExp(t.dialog.downloadPurposes.graphic) }))
    expect(within(dialog()).getByRole('radio', { name: /^PNG/ })).toBeChecked()
    expect(sizeField()).toHaveValue('2x')
    await more()
    expect(within(dialog()).getByRole('switch', { name: new RegExp(t.dialog.downloadTransparent) })).toBeChecked()
    // PNG has no quality to set.
    expect(within(dialog()).queryByRole('spinbutton', { name: t.dialog.downloadQualityValue })).toBeNull()
  })

  it('takes 2x, 1080w or 1350h as the size, and blocks the download for anything else', async () => {
    ;({ engine } = setup({ doc: story() }))
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), '540w')
    expect(screen.getByTestId('download-size')).toHaveTextContent('540 × 960 px')
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), 'big')
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(t.dialog.downloadSizeInvalid)
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeDisabled()
    await userEvent.click(within(dialog()).getByRole('button', { name: '2x' }))
    expect(screen.getByTestId('download-size')).toHaveTextContent('2,160 × 3,840 px')
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeEnabled()
  })

  it('checks a typed width against every page downloaded, not only the first', async () => {
    ;({ engine } = setup())
    // Pages of 1080, 794 and 400 px: 2000w is 5x of the last one.
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), '2000w')
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(t.dialog.downloadSizeInvalid)
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadNFiles(4) })).toBeDisabled()
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), '1600w')
    expect(within(dialog()).queryByRole('alert')).toBeNull()
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadNFiles(4) })).toBeEnabled()
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), '2000w')
    await more()
    await userEvent.click(within(dialog()).getByRole('radio', { name: t.dialog.downloadCurrentPage }))
    expect(within(dialog()).queryByRole('alert')).toBeNull()
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadButton })).toBeEnabled()
  })

  it('the stops and the number set the quality; a typed number leaves the stops', async () => {
    ;({ engine } = setup({ doc: story() }))
    await userEvent.click(within(dialog()).getByRole('button', { name: /Small file/ }))
    const number = within(dialog()).getByRole('spinbutton', { name: t.dialog.downloadQualityValue })
    expect(number).toHaveValue(65)
    expect(within(dialog()).getByRole('slider', { name: t.dialog.downloadQuality })).toHaveValue('65')
    await userEvent.clear(number)
    await userEvent.type(number, '70')
    expect(within(dialog()).getByRole('button', { name: /Small file/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('an emptied quality number keeps the quality until a new one is typed, and comes back when left empty', async () => {
    ;({ engine } = setup({ doc: story() }))
    const number = within(dialog()).getByRole('spinbutton', { name: t.dialog.downloadQualityValue })
    const slider = within(dialog()).getByRole('slider', { name: t.dialog.downloadQuality })
    await userEvent.clear(number)
    expect(number).toHaveValue(null)
    expect(slider).toHaveValue('82')
    await userEvent.tab()
    expect(number).toHaveValue(82)
    await userEvent.clear(number)
    await userEvent.type(number, '150')
    expect(slider).toHaveValue('15')
    await userEvent.tab()
    expect(number).toHaveValue(100)
    expect(slider).toHaveValue('100')
  })

  it('downloads at the typed size, and remembers the settings as Last used', async () => {
    ;({ engine } = setup({ doc: story() }))
    await userEvent.clear(sizeField())
    await userEvent.type(sizeField(), '540w')
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toBe('Menu.jpg')
    expect(JSON.parse(localStorage.getItem('doory-export-last') ?? '{}')).toMatchObject({ formatId: 'jpg', options: { size: '540w', qualityPreset: 'balanced' } })
  })

  it('without a server: no AVIF, no optimizer, no palette PNG', () => {
    ;({ engine } = setup({ doc: story() }))
    expect(within(dialog()).queryByRole('radio', { name: /^AVIF/ })).toBeNull()
    expect(within(dialog()).queryByRole('switch', { name: new RegExp(t.dialog.downloadOptimize) })).toBeNull()
  })

  it('optimizes on the server with the chosen optimizer, and says when it leaves the format alone', async () => {
    const answer = async (input: OptimizeImageInput): Promise<OptimizedImage> => ({ blob: new Blob(['small'], { type: 'image/jpeg' }), format: input.format, width: 1080, height: 1920, quality: 82, bytesBefore: 9000, optimizer: 'builtin', optimized: true, warnings: [] })
    const ctx = withServer(story(), answer)
    engine = ctx.engine
    expect(within(dialog()).getByRole('radio', { name: /^AVIF/ })).toBeInTheDocument()
    const toggle = within(dialog()).getByRole('switch', { name: new RegExp(t.dialog.downloadOptimize) })
    expect(toggle).toBeChecked()
    expect(within(dialog()).getByText(t.dialog.downloadOptimizerLocal('Built-in'))).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('radio', { name: 'Our optimizer' }))
    expect(within(dialog()).getByText(t.dialog.downloadOptimizerOffsite('Our optimizer'))).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('radio', { name: 'Built-in' }))
    await userEvent.click(within(dialog()).getByRole('radio', { name: /^WebP/ }))
    expect(within(dialog()).getByText(t.dialog.downloadOptimizerSkips('Built-in', 'WebP'))).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('radio', { name: /^JPG/ }))
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    const sent = ctx.optimizeImage.mock.calls.map(([input]) => input).find((input) => input.optimize === 'builtin' && input.format === 'jpg')
    expect(sent).toMatchObject({ format: 'jpg', quality: 82, optimize: 'builtin' })
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toBe('Menu.jpg')
  })

  it('previews an outside optimizer only when asked, and still downloads with it', async () => {
    const answer = async (input: OptimizeImageInput): Promise<OptimizedImage> => ({ blob: new Blob(['small'], { type: 'image/jpeg' }), format: input.format, width: 1080, height: 1920, quality: 82, bytesBefore: 9000, optimizer: String(input.optimize), optimized: true, warnings: [] })
    const ctx = withServer(story(), answer)
    engine = ctx.engine
    await userEvent.click(within(dialog()).getByRole('radio', { name: 'Our optimizer' }))
    const ask = await within(dialog()).findByRole('button', { name: t.dialog.downloadPreviewWith('Our optimizer') })
    await new Promise((resolve) => setTimeout(resolve, 800))
    const outside = () => ctx.optimizeImage.mock.calls.filter(([input]) => input.optimize === 'custom')
    expect(outside()).toHaveLength(0)
    await userEvent.click(ask)
    await waitFor(() => expect(outside()).toHaveLength(1))
    await waitFor(() => expect(within(dialog()).queryByRole('button', { name: t.dialog.downloadPreviewWith('Our optimizer') })).toBeNull())
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    expect(outside()).toHaveLength(2)
  })

  it('starts on the default optimizer when the one used last is no longer offered', async () => {
    saveLastExport({ formatId: 'jpg', options: { ...DEFAULT_EXPORT_OPTIONS, optimize: true, optimizer: 'gone' } })
    const answer = async (input: OptimizeImageInput): Promise<OptimizedImage> => ({ blob: new Blob(['small'], { type: 'image/jpeg' }), format: input.format, width: 1080, height: 1080, quality: 82, bytesBefore: 9000, optimizer: 'builtin', optimized: true, warnings: [] })
    const ctx = withServer(createBlankDocument(1080, 1080), answer)
    engine = ctx.engine
    expect(within(dialog()).getByRole('radio', { name: 'Built-in' })).toBeChecked()
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    expect(ctx.optimizeImage.mock.calls.map(([input]) => input.optimize)).not.toContain('gone')
    expect(ctx.optimizeImage).toHaveBeenCalledWith(expect.objectContaining({ format: 'jpg', optimize: 'builtin' }))
  })

  it('when the server fails, downloads the browser file and says so', async () => {
    const ctx = withServer(story(), async () => {
      throw new ApiError({ status: 503, code: 'optimizer_failed', message: 'Broken' })
    })
    engine = ctx.engine
    await download()
    await waitFor(() => expect(downloadFiles).toHaveBeenCalled())
    const file = vi.mocked(downloadFiles).mock.calls[0][0][0]
    expect(file.filename).toBe('Menu.jpg')
    expect(file.blob.type).toBe('image/jpeg')
    expect(ctx.engine.state.toasts.map((toast) => toast.message)).toContain(t.dialog.downloadServerSkipped)
  })

  it('shows the same export as an MCP tool call and a REST request', async () => {
    ;({ engine } = setup({ doc: story(), id: 'design-9' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: t.dialog.downloadApi }))
    const api = screen.getByTestId('download-api')
    expect(api).toHaveTextContent('// MCP tool export_design')
    expect(api).toHaveTextContent('"format": "jpg"')
    expect(api).toHaveTextContent('"quality": "balanced"')
    expect(api).toHaveTextContent('/api/v1/designs/design-9/export/image/')
  })

  it('shows no API call while the page range is not one', async () => {
    ;({ engine } = setup({ doc: story(), id: 'design-9' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: t.dialog.downloadApi }))
    await more()
    await userEvent.click(within(dialog()).getByRole('radio', { name: t.dialog.downloadRange }))
    expect(screen.queryByTestId('download-api')).toBeNull()
    await userEvent.type(within(dialog()).getByRole('textbox', { name: t.dialog.downloadRange }), '1')
    expect(screen.getByTestId('download-api')).toHaveTextContent('"page": 1')
    expect(screen.getByTestId('download-api')).not.toHaveTextContent('"pages": []')
  })

  it('shows the API call for the PDFs with their print options, and for SVG', async () => {
    ;({ engine } = setup({ doc: story(), id: 'design-9' }))
    await pick(/Print-quality PDF/)
    await pick(new RegExp(t.print.presets.standard))
    await userEvent.click(within(dialog()).getByRole('button', { name: t.dialog.downloadApi }))
    const api = screen.getByTestId('download-api')
    expect(api).toHaveTextContent('"format": "pdf-print"')
    expect(api).toHaveTextContent('"bleed_mm": 3')
    expect(api).toHaveTextContent('"crop_marks": true')
    expect(api).not.toHaveTextContent('quality')
    await pick(/^SVG/)
    expect(screen.getByTestId('download-api')).toHaveTextContent('"format": "svg"')
    expect(screen.getByTestId('download-api')).not.toHaveTextContent('bleed_mm')
  })

  it("says when the platform doesn't take the format, reading JPEG as JPG", async () => {
    const tree = { version: 1, groups: [{ slug: 'social', label: 'Social', presets: [{ slug: 'feed', label: 'Feed', width: 1080, height: 1350, meta: { formats: ['jpeg'] } }] }] }
    setSizePresetsForTests(buildCatalogue(tree) as SizePresetCatalogue)
    try {
      ;({ engine } = setup({ doc: { ...createBlankDocument(1080, 1350), meta: { presetId: 'feed' } } }))
      const notAccepted = t.dialog.downloadNotAccepted('Social', 'JPEG')
      expect(within(dialog()).getByRole('radio', { name: /^JPG/ })).toBeChecked()
      expect(within(dialog()).queryByText(notAccepted)).toBeNull()
      await pick(/^PNG/)
      expect(within(dialog()).getByText(notAccepted)).toBeInTheDocument()
    } finally {
      setSizePresetsForTests()
    }
  })

  it('sums up the files in the footer and names the button by their number', async () => {
    ;({ engine } = setup())
    await pick(/^PNG/)
    expect(screen.getByTestId('download-summary')).toHaveTextContent(`${t.dialog.downloadFiles(4, 'PNG')} ${t.dialog.downloadInZip}`)
    expect(within(dialog()).getByRole('button', { name: t.dialog.downloadNFiles(4) })).toBeInTheDocument()
    await pick(/^PDF/)
    expect(screen.getByTestId('download-summary')).toHaveTextContent('1 PDF · 4 pages · screen')
  })
})

describe('Download dialog: the optimizer card', () => {
  it('names the optimizer that runs on this server', () => {
    render(<OptimizerCard optimizers={[{ id: 'squeeze', name: 'Squeeze', formats: ['jpg'], sendsOffsite: false }]} on onToggle={() => undefined} value="squeeze" onPick={() => undefined} format="jpg" formatLabel="JPG" />)
    expect(screen.getByText(t.dialog.downloadOptimizerLocal('Squeeze'))).toHaveTextContent('Squeeze runs on this server.')
  })
})

describe('Download dialog: the compare preview', () => {
  let engine: EditorEngine | null = null
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  function preview(zoom: 'fit' | 'detail') {
    engine = new EditorEngine({ adapter: createMemoryAdapter().adapter, document: createBlankDocument(400, 500), meta: { id: 'd', title: 'Menu', mode: 'account' }, ephemeral: true })
    return render(
      <EditorProvider engine={engine} portalRoot={document.body}>
        <ComparePreview before="blob:before" after="blob:after" size={{ width: 400, height: 500 }} zoom={zoom} tag="JPG 82 · 65 KB" />
      </EditorProvider>,
    )
  }

  it('moves the line with the arrow keys, Home and End', async () => {
    preview('fit')
    const slider = screen.getByRole('slider', { name: t.dialog.downloadCompare })
    expect(slider).toHaveAttribute('aria-valuenow', '50')
    slider.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(slider).toHaveAttribute('aria-valuenow', '60')
    await userEvent.keyboard('{Home}')
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByTestId('download-compare-tag')).toHaveTextContent('JPG 82 · 65 KB')
  })

  it('in Detail the arrow keys pan the 3× picture, and the line stays', async () => {
    preview('detail')
    const frame = screen.getByTestId('download-compare')
    expect(frame).toHaveAttribute('data-zoom', 'detail')
    expect(frame.style.getPropertyValue('--px')).toBe('-100%')
    frame.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    expect(frame.style.getPropertyValue('--px')).toBe('-110%')
    expect(frame.style.getPropertyValue('--py')).toBe('-110%')
    expect(frame.style.getPropertyValue('--split')).toBe('50%')
    // The file's side is clipped by a frame-sized box, not by the zoomed picture.
    expect(frame.querySelector('[aria-hidden="true"] > img')?.parentElement).not.toBe(frame)
  })
})

describe('Download dialog: FrameClub editorial blocks & odd A5 warning', () => {
  let engine: EditorEngine | null = null
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(downloadFiles).mockClear()
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  it('warns on odd multi-page A5 documents and hides the warning when even', () => {
    const a5Base = createBlankDocument(559, 794)
    const p = (id: string): DocPage => ({ id, background: { type: 'solid', color: '#ffffff' }, objects: [] })
    const odd = setup({ doc: { ...a5Base, pages: [p('p1'), p('p2'), p('p3')] } })
    engine = odd.engine
    expect(screen.getByTestId('odd-a5-warning')).toHaveTextContent('Numero dispari di pagine (3)')
    odd.view.unmount()
    odd.engine.dispose()

    const even = setup({ doc: { ...a5Base, pages: [p('p1'), p('p2')] } })
    engine = even.engine
    expect(screen.queryByTestId('odd-a5-warning')).toBeNull()
  })

  it('shows citation/credit switches when named blocks exist and omits them only in export', async () => {
    const a5Base = createBlankDocument(559, 794)
    const doc: DoryDocument = {
      ...a5Base,
      pages: [
        {
          id: 'p1',
          background: { type: 'solid', color: '#ffffff' },
          objects: [
            { id: 't1', type: 'rect', name: 'Titolo', left: 10, top: 10, width: 100, height: 40, fill: '#111111' },
            { id: 'q1', type: 'rect', name: 'citazione', left: 10, top: 100, width: 100, height: 40, fill: '#aa0000' },
            { id: 'c1', type: 'rect', name: 'crediti', left: 10, top: 200, width: 100, height: 40, fill: '#00aa00' },
          ],
        },
        { id: 'p2', background: { type: 'solid', color: '#ffffff' }, objects: [] },
      ],
    }
    const ctx = setup({ doc })
    engine = ctx.engine
    expect(screen.getByTestId('editorial-blocks-section')).toBeInTheDocument()
    const citSwitch = screen.getByRole('switch', { name: 'Includi citazioni' })
    const credSwitch = screen.getByRole('switch', { name: 'Includi crediti' })
    expect(citSwitch).toBeChecked()
    expect(credSwitch).toBeChecked()

    await userEvent.click(citSwitch)
    await pick(/Print-quality PDF/)
    await download()
    await waitFor(() => expect(ctx.exportPdf).toHaveBeenCalled())
    const [pdfInput] = ctx.exportPdf.mock.calls[0]
    expect(pdfInput.svgPages[0]).toContain('id="t1"')
    expect(pdfInput.svgPages[0]).toContain('id="c1"')
    expect(pdfInput.svgPages[0]).not.toContain('id="q1"')
    // Live document still keeps all 3 objects
    expect(ctx.engine.state.doc.pages[0].objects).toHaveLength(3)
  })

  it('opens More settings on the club’s instance when the remembered size does not fit this page', () => {
    saveLastExport({ formatId: 'png', options: { ...DEFAULT_EXPORT_OPTIONS, size: '3840w' } })
    const handle = createMemoryAdapter()
    handle.adapter.saveToClub = vi.fn()
    const eng = new EditorEngine({ adapter: handle.adapter, document: createBlankDocument(790, 1120), meta: { id: 'x', title: 'X', mode: 'account' }, ephemeral: true })
    engine = eng
    render(
      <EditorProvider engine={eng} portalRoot={document.body}>
        <DownloadDialog />
      </EditorProvider>,
    )
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(t.dialog.downloadSizeInvalid)
  })

  it('offers Salva in FrameClub when saveToClub is present, defaults A5 to Fanzine and saves', async () => {
    const a5Base = createBlankDocument(559, 794)
    const handle = createMemoryAdapter()
    const exportPdf = vi.fn<ExportPdf>(async () => new Blob(['%PDF-1.7'], { type: 'application/pdf' }))
    const saveToClub = vi.fn(async ({ filename, folder }: { file: Blob; filename: string; folder: 'Fanzine' | 'Grafiche' }) => ({
      nome: filename,
      cartella: folder,
      percorso: `gruppo/${folder}/${filename}`,
      url: `https://home.frameclubfirenze.org/archivio/documenti?c=gruppo/${folder}`,
    }))
    handle.adapter.exportPdf = exportPdf
    handle.adapter.saveToClub = saveToClub
    const eng = new EditorEngine({
      adapter: handle.adapter,
      document: a5Base,
      meta: { id: 'a5-1', title: 'Numero 2', mode: 'account' },
      ephemeral: true,
    })
    engine = eng
    render(
      <EditorProvider engine={eng} portalRoot={document.body}>
        <DownloadDialog />
      </EditorProvider>,
    )

    expect(screen.getByTestId('club-save-section')).toBeInTheDocument()
    const fanzineRadio = screen.getByRole('radio', { name: 'Fanzine' })
    expect(fanzineRadio).toBeChecked()

    // The file's own settings wait under More settings, and there is no video or developer preview.
    expect(within(dialog()).queryByRole('radio', { name: /Print-quality PDF/ })).toBeNull()
    expect(within(dialog()).queryByRole('button', { name: t.dialog.downloadApi })).toBeNull()
    await more()
    expect(within(dialog()).queryByRole('radio', { name: /MP4/ })).toBeNull()
    await pick(/Print-quality PDF/)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Salva in FrameClub' }))
    await waitFor(() => expect(saveToClub).toHaveBeenCalledTimes(1))
    expect(saveToClub.mock.calls[0][0]).toMatchObject({ folder: 'Fanzine', filename: 'Numero-2-print.pdf' })
    expect(screen.getByTestId('club-save-result')).toHaveTextContent('Salvato «Numero-2-print.pdf» in Fanzine')
    expect(screen.getByRole('link', { name: 'Apri in FrameClub' })).toHaveAttribute(
      'href',
      'https://home.frameclubfirenze.org/archivio/documenti?c=gruppo/Fanzine',
    )
  })
})

describe('Download dialog: out of a phone, on the club’s instance', () => {
  let engine: EditorEngine | null = null
  let share: ReturnType<typeof vi.fn<(data: ShareData) => Promise<void>>>
  let saveToClub: ReturnType<typeof vi.fn<NonNullable<ReturnType<typeof createMemoryAdapter>['adapter']['saveToClub']>>>

  const optimizeImage = vi.fn(async (input: OptimizeImageInput): Promise<OptimizedImage> => ({ blob: new Blob(['small'], { type: 'image/png' }), format: input.format, width: 1080, height: 1440, quality: 82, bytesBefore: 9000, optimizer: 'x', optimized: true, warnings: [] }))

  beforeEach(() => {
    localStorage.clear()
    optimizeImage.mockClear()
    vi.mocked(runExport).mockClear()
    vi.mocked(downloadFiles).mockClear()
    share = vi.fn(async () => undefined)
    Object.assign(navigator, { share, canShare: () => true })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width: 640px'), addEventListener: () => undefined, removeEventListener: () => undefined }))
    saveToClub = vi.fn(async ({ filename, folder }) => ({ nome: filename, cartella: folder, percorso: `frame/${folder}/${filename}`, url: `https://home.example.org/${folder}` }))
  })
  afterEach(() => {
    engine?.dispose()
    engine = null
    vi.unstubAllGlobals()
    for (const key of ['share', 'canShare', 'userAgentData']) Reflect.deleteProperty(navigator, key)
  })

  function open(pages = 4, optimizers?: NonNullable<ReturnType<typeof createMemoryAdapter>['adapter']['imageOptimize']>['optimizers']) {
    const base = createBlankDocument(1080, 1440)
    const doc: DoryDocument = { ...base, pages: Array.from({ length: pages }, (_, i): DocPage => ({ id: `p${i}`, background: { type: 'solid', color: '#ffffff' }, objects: [] })) }
    const handle = createMemoryAdapter()
    handle.adapter.saveToClub = saveToClub
    if (optimizers) Object.assign(handle.adapter, { optimizeImage, imageOptimize: { formats: ['png', 'jpg', 'webp', 'avif'], optimizers, default: optimizers[0].id } })
    engine = new EditorEngine({ adapter: handle.adapter, document: doc, meta: { id: 'c-1', title: 'Uscita', mode: 'account' }, ephemeral: true })
    render(
      <EditorProvider engine={engine} portalRoot={document.body}>
        <DownloadDialog />
      </EditorProvider>,
    )
    return engine
  }
  const button = (name: RegExp | string) => screen.getByRole('button', { name })
  const readyToShare = async (name: string) => {
    await waitFor(() => expect(button(name)).toBeEnabled(), { timeout: 4000 })
    return button(name)
  }
  const saveAll = async () => {
    await waitFor(() => expect(button(/^Salva in FrameClub/)).toBeEnabled(), { timeout: 4000 })
    await userEvent.click(button(/^Salva in FrameClub/))
  }
  const offline = () => new ApiError({ status: 0, code: 'network_error', message: 'offline' })
  const savedPages = () => saveToClub.mock.calls.map(([input]) => Number(input.filename.match(/(\d+)\.\w+$/)?.[1]))
  const sharedNames = (call: number) => share.mock.calls[call][0].files?.map((f) => f.name)

  it('makes the pictures first, then hands them over one by one, without a ZIP', async () => {
    open()
    expect(button(/^Preparo 1 di 4/)).toBeDisabled()
    await userEvent.click(await readyToShare('Condividi 4 immagini'))
    expect(sharedNames(0)).toHaveLength(4)
    expect(share.mock.calls[0][0].files?.every((f) => f.type.startsWith('image/'))).toBe(true)
    expect(downloadFiles).not.toHaveBeenCalled()
  })

  it('a tap leaves a page out, and with none left there is nothing to share', async () => {
    open(2)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 1' }))
    await userEvent.click(await readyToShare("Condividi l'immagine"))
    expect(sharedNames(0)).toHaveLength(1)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 2' }))
    expect(screen.getByText('Scegli almeno una pagina')).toBeInTheDocument()
    expect(button(/^Salva in FrameClub/)).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 1' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 2' }))
    await readyToShare('Condividi 2 immagini')
  })

  it.each([
    [10, 'Condividi 10 immagini'],
    [11, 'Condividi le prime 10 di 11'],
  ])('Chrome takes 10 files at a time: %i pages', async (pages, label) => {
    Object.assign(navigator, { userAgentData: {} })
    open(pages)
    await userEvent.click(await readyToShare(label))
    expect(sharedNames(0)).toHaveLength(10)
    if (pages > 10) {
      await userEvent.click(await readyToShare("Condividi l'ultima"))
      expect(sharedNames(1)).toHaveLength(1)
      await readyToShare(label)
    }
  })

  it('a phone that refuses more than ten gets them ten at a time; closing the sheet is not a failure', async () => {
    share.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError')).mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
    const eng = open(12)
    await userEvent.click(await readyToShare('Condividi 12 immagini'))
    await userEvent.click(await readyToShare('Condividi le prime 10 di 12'))
    expect(button('Condividi le prime 10 di 12')).toBeEnabled()
    expect(eng.state.toasts).toHaveLength(0)
  })

  it('without a share sheet the download is the main button', async () => {
    Reflect.deleteProperty(navigator, 'share')
    open()
    await userEvent.click(button('Scarica ZIP'))
    await waitFor(() => expect(downloadFiles).toHaveBeenCalledTimes(1), { timeout: 4000 })
    expect(vi.mocked(downloadFiles).mock.calls[0][0][0].filename).toMatch(/\.zip$/)
  })

  it('FrameClub gets every picture on its own; after a dropped connection only the missing ones go again', async () => {
    const ok = saveToClub.getMockImplementation()
    let calls = 0
    saveToClub.mockImplementation(async (input) => {
      if (++calls === 3) throw new ApiError({ status: 0, code: 'network_error', message: 'offline' })
      return ok!(input)
    })
    open()
    await saveAll()
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('Salvate 2 su 4'), { timeout: 4000 })
    expect(screen.getByTestId('club-save-result')).toHaveTextContent('Mancano le pagine 3, 4: la connessione si è interrotta')
    await userEvent.click(within(screen.getByTestId('club-save-result')).getByRole('button'))
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('4 immagini in Grafiche'))
    const names = saveToClub.mock.calls.map(([input]) => input.filename)
    expect(names).toHaveLength(5)
    expect(names[3]).toBe(names[2])
    expect(new Set(names).size).toBe(4)
    expect(names.every((name) => !name.endsWith('.zip'))).toBe(true)
  })

  it('when not even the first one arrives, Try again saves again instead of downloading', async () => {
    saveToClub.mockRejectedValueOnce(new ApiError({ status: 0, code: 'network_error', message: 'offline' }))
    open(1)
    await saveAll()
    await userEvent.click(within(await screen.findByTestId('export-problem')).getByRole('button', { name: t.print.retry }))
    await waitFor(() => expect(saveToClub).toHaveBeenCalledTimes(2))
    expect(downloadFiles).not.toHaveBeenCalled()
  })

  it('says when the pictures can’t be made, and tries again', async () => {
    vi.mocked(runExport).mockRejectedValueOnce(new Error('rotto'))
    open(1)
    await userEvent.click(within(await screen.findByTestId('export-problem')).getByRole('button', { name: t.print.retry }))
    await readyToShare("Condividi l'immagine")
  })

  it('one export at a time: saving stops the pictures being made, and they are made again after it', async () => {
    let running = 0
    let most = 0
    const real = vi.mocked(runExport).getMockImplementation()!
    vi.mocked(runExport).mockImplementation(async (eng, input) => {
      // An aborted run is over for this count at once, as it is for the pages still to draw.
      const over = () => running--
      running++
      input.signal?.addEventListener('abort', over, { once: true })
      await new Promise((resolve) => setTimeout(resolve, 60))
      most = Math.max(most, running)
      const files = await real(eng, input)
      if (!input.signal?.aborted) over()
      input.signal?.removeEventListener('abort', over)
      return files
    })
    open(2)
    await waitFor(() => expect(runExport).toHaveBeenCalledTimes(1))
    await userEvent.click(button(/^Salva in FrameClub/))
    await waitFor(() => expect(saveToClub).toHaveBeenCalledTimes(2))
    await readyToShare('Condividi 2 immagini')
    expect(most).toBe(1)
    expect(runExport).toHaveBeenCalledTimes(3)
    vi.mocked(runExport).mockImplementation(real)
  })

  it('pictures at hand are not made again after a save', async () => {
    open(2)
    await readyToShare('Condividi 2 immagini')
    await saveAll()
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('2 immagini'))
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(runExport).toHaveBeenCalledTimes(1)
    expect(button('Condividi 2 immagini')).toBeEnabled()
  })

  it('Cancel before the first picture leaves saves nothing and says so', async () => {
    const real = vi.mocked(runExport).getMockImplementation()!
    let finish = (): void => undefined
    vi.mocked(runExport).mockImplementationOnce((eng, input) => new Promise((resolve) => (finish = () => resolve(real(eng, { ...input, signal: undefined })))))
    const eng = open(1)
    await userEvent.click(button(/^Salva in FrameClub/))
    await userEvent.click(button(t.print.cancel))
    finish()
    await waitFor(() => expect(eng.state.toasts.at(-1)?.message).toBe(t.print.cancelled))
    expect(saveToClub).not.toHaveBeenCalled()
  })

  it('Cancel lets the picture on its way arrive, and Try again sends none twice', async () => {
    const ok = saveToClub.getMockImplementation()
    let arrive = (): void => undefined
    saveToClub.mockImplementationOnce(async (input) => ok!(input)).mockImplementationOnce((input) => new Promise((resolve) => (arrive = () => resolve(ok!(input)))))
    open(4)
    await saveAll()
    await waitFor(() => expect(screen.getByTestId('export-stage')).toHaveTextContent('Salvo 2 di 4'))
    expect(screen.getByRole('checkbox', { name: 'Pagina 4' }).closest('[inert]')).not.toBeNull()
    await userEvent.click(button(t.print.cancel))
    expect(screen.getByTestId('export-stage')).toHaveTextContent('Finisco la 2 di 4')
    arrive()
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('Salvate 2 su 4'))
    await userEvent.click(within(screen.getByTestId('club-save-result')).getByRole('button'))
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('4 immagini'))
    expect(savedPages()).toEqual([1, 2, 3, 4])
  })

  it('what a dropped connection left behind survives a change by someone else', async () => {
    const ok = saveToClub.getMockImplementation()
    saveToClub.mockImplementationOnce(async (input) => ok!(input)).mockRejectedValueOnce(offline())
    const eng = open(2)
    await saveAll()
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('Manca la pagina 2'))
    act(() => {
      void eng.applyRemoteDocument({ ...eng.state.doc, pages: eng.state.doc.pages.map((p) => ({ ...p, background: { type: 'solid', color: '#ff0000' } })) })
    })
    expect(screen.getByTestId('club-save-result')).toHaveTextContent('Salvate 1 su 2')
  })

  it('with pages left out, more than four missing are counted, not listed', async () => {
    const ok = saveToClub.getMockImplementation()
    saveToClub.mockImplementationOnce(async (input) => ok!(input)).mockRejectedValueOnce(offline())
    open(7)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 2' }))
    await saveAll()
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('Mancano 5 pagine, dalla 3 in poi'))
  })

  it('Try again uses the choices as they are now', async () => {
    saveToClub.mockRejectedValueOnce(offline())
    open(3)
    await saveAll()
    const problem = await screen.findByTestId('export-problem')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pagina 1' }))
    await readyToShare('Condividi 2 immagini')
    await userEvent.click(within(problem).getByRole('button', { name: t.print.retry }))
    await waitFor(() => expect(screen.getByTestId('club-save-result')).toHaveTextContent('2 immagini in Grafiche'))
    expect(savedPages()).toEqual([1, 2, 3])
  })

  it('FrameClub takes no AVIF: the window says so', async () => {
    open(2, [{ id: 'local', name: 'Local', formats: ['png', 'jpg', 'webp', 'avif'] }] as never)
    await userEvent.click(button(new RegExp(t.dialog.downloadMoreSettings)))
    await userEvent.click(screen.getByRole('radio', { name: /AVIF/ }))
    await readyToShare('Condividi 2 immagini')
    expect(button(/^Salva in FrameClub/)).toBeDisabled()
    expect(button(/^Salva in FrameClub/)).toHaveTextContent('non accetta i file AVIF')
  })

  it.each([
    [false, true],
    [true, false],
  ])('an optimizer that sends the pictures outside (%s) gets nothing before a tap', async (sendsOffsite, asked) => {
    saveLastExport({ formatId: 'png', options: { ...DEFAULT_EXPORT_OPTIONS, optimize: true, optimizer: 'x' } })
    open(2, [{ id: 'x', name: 'X', formats: ['png', 'jpg', 'webp', 'avif'], sendsOffsite }] as never)
    if (asked) await readyToShare('Condividi 2 immagini')
    else {
      expect(button('Scarica ZIP')).toBeEnabled()
      await new Promise((resolve) => setTimeout(resolve, 900))
    }
    expect(optimizeImage.mock.calls.length > 0).toBe(asked)
  })
})
