import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBlankDocument } from '@/lib/document'
import type { DocObject, DoryDocument } from '@/types/document'
import { createMemoryAdapter } from '../dev/memoryAdapter'
import { EditorProvider } from '../EditorProvider'
import { EditorEngine } from '../engine/editor'
import { t } from '../strings'
import { FigmaImportDialog } from './FigmaImportDialog'

const page = (body: string, size = 'width="400" height="500"') => `<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect width="400" height="500" fill="#ffffff"/>${body}</svg>`
const TITLE = page('<text x="20" y="60" font-family="Inter" font-size="40" fill="black"><tspan x="20" y="60">Notte</tspan></text>')
const SHAPE = page('<rect x="10" y="20" width="100" height="50" fill="#ff0000"/>')
// jsdom's File has no text().
const file = (name: string, text: string) => Object.assign(new File([text], name, { type: 'image/svg+xml' }), { text: async () => text })

let engine: EditorEngine

function setup(pages = 1) {
  const blank = createBlankDocument(800, 600)
  const document: DoryDocument = { ...blank, pages: Array.from({ length: pages }, (_, i) => ({ ...blank.pages[0], id: `p${i}` })) }
  engine = new EditorEngine({ adapter: createMemoryAdapter().adapter, document, meta: { id: 'd', title: 'T', mode: 'account' }, ephemeral: true })
  engine.openDialog('figma-import')
  render(
    <EditorProvider engine={engine} portalRoot={window.document.body}>
      <FigmaImportDialog />
    </EditorProvider>,
  )
}

const choose = (...files: File[]) => userEvent.upload(screen.getByTestId('figma-files'), files)
const add = () => userEvent.click(screen.getByRole('button', { name: 'Add as new pages' }))
const credits = (objects: DocObject[]) => objects.filter((o) => o.name === 'crediti')

describe('Import from Figma', () => {
  afterEach(() => engine.dispose())

  it('adds one page per file, in order of name, with the credit on the last one', async () => {
    setup()
    await choose(file('pagina 10.svg', SHAPE), file('pagina 2.svg', TITLE))
    expect(await screen.findByRole('dialog', { name: 'What you can edit' })).toHaveAccessibleDescription('2 pages, 400 × 500 px')
    // The button that was pressed is gone: the keyboard must stay in the window.
    expect(screen.getByRole('dialog')).toHaveFocus()
    expect(screen.getByRole('button', { name: /^Text.*1$/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /^Photos/ })).not.toBeInTheDocument()

    // The first page has no shape: the second is shown, with its shape marked.
    await userEvent.click(screen.getByRole('button', { name: /^Shapes.*1$/ }))
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByTestId('import-mark')).toHaveLength(1)

    await userEvent.type(screen.getByLabelText('Author'), 'Studio Prova')
    await userEvent.type(screen.getByLabelText('Link'), 'www.figma.com/community/file/123/nome?x=1')
    await add()

    await waitFor(() => expect(engine.getDocument().pages).toHaveLength(3))
    const [, first, last] = engine.getDocument().pages
    expect([first.name, first.width, first.height, last.name]).toEqual(['pagina 2', 400, 500, 'pagina 10'])
    expect(credits(first.objects)).toEqual([])
    expect(credits(last.objects)).toEqual([expect.objectContaining({ text: 'From a template by Studio Prova, figma.com/community/file/123', fill: '#000000', link: { url: 'https://www.figma.com/community/file/123/nome?x=1' } })])
    expect(engine.state.ui.dialog).toBeNull()
  })

  it('puts the credit in the notes when it isn’t wanted on the page', async () => {
    setup()
    await choose(file('a.svg', TITLE))
    await userEvent.type(await screen.findByLabelText('Link'), 'javascript:alert(1)')
    await userEvent.click(screen.getByRole('switch', { name: 'Write the credit on the page' }))
    await add()
    await waitFor(() => expect(engine.getDocument().pages).toHaveLength(2))
    const page = engine.getDocument().pages[1]
    expect(credits(page.objects)).toEqual([])
    expect(page.notes).toBe('From a template: javascript:alert(1)')
  })

  it('says when the words are drawings, and lets the files in all the same', async () => {
    setup()
    await choose(file('a.svg', SHAPE))
    expect(await screen.findByRole('dialog', { name: 'There is no text in these files' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add as new pages' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Import anyway' }))
    expect(screen.getByRole('button', { name: /^Shapes/ })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeInTheDocument()
  })

  it('names the file that can’t be read, and takes others', async () => {
    setup()
    await choose(file('a.svg', TITLE), file('b.svg', 'ciao'))
    expect(await screen.findByRole('alert')).toHaveTextContent('“b.svg” isn’t an SVG file that Doory can read.')
    await choose(file('a.svg', TITLE))
    expect(await screen.findByRole('dialog', { name: 'What you can edit' })).toBeInTheDocument()
  })

  it('leaves the design alone when there is no room for every page', async () => {
    setup(99)
    await choose(file('a.svg', TITLE), file('b.svg', SHAPE))
    await screen.findByRole('dialog', { name: 'What you can edit' })
    await add()
    expect(await screen.findByRole('alert')).toHaveTextContent(t.templates.noRoom)
    expect(engine.getDocument().pages).toHaveLength(99)
    expect(screen.getByRole('button', { name: 'Add as new pages' })).toBeEnabled()
  })
})
