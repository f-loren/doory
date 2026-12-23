import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { photoIds } from '@/features/photoSeries/usePhotos'
import { renderApp } from '@/test/app'
import { makeConfig, makeDesign, makeUser } from '@/test/factories'
import type { DocObject, DoryDocument } from '@/types/document'

const config = makeConfig()
config.features.club_export = true

const error = (status: number, code: string) => HttpResponse.json({ error: { code, message: code } }, { status })

/** The app of a club whose archive answers for each photo as `answer` says. */
function renderClub(route: string, answer: (id: string) => Response | null = () => null, signedIn = true) {
  const imports: string[] = []
  const made: { title: string; document: DoryDocument }[] = []
  const app = renderApp(route, {
    user: signedIn ? makeUser() : null,
    config,
    handlers: [
      http.get('*/api/v1/stock/providers/', () => HttpResponse.json({ providers: [{ name: 'library', label: 'Foto del club' }] })),
      http.get('*/api/v1/club-templates/', () => HttpResponse.json([])),
      http.get('*/api/v1/fonts/', () => HttpResponse.json({ results: [], next: null })),
      http.post('*/api/v1/stock/photos/import/', async ({ request }) => {
        const { id } = (await request.json()) as { id: string }
        imports.push(id)
        return (answer(id) as HttpResponse<null> | null) ?? HttpResponse.json({ id: `asset-${id}`, name: `Foto ${id}`, url: `/media/${id}.jpg`, thumb_url: `/media/${id}-small.jpg`, width: 3000, height: 2000 })
      }),
      http.post('*/api/v1/designs/', async ({ request }) => {
        const design = (await request.json()) as (typeof made)[number]
        await delay(50)
        made.push(design)
        return HttpResponse.json(makeDesign('new'), { status: 201 })
      }),
    ],
  })
  return { ...app, imports, made }
}

// jsdom has none.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined
})

const pictures = (document: DoryDocument) => document.pages.map((page) => page.objects.map((object: DocObject) => object.src))

describe('the photos in the address', () => {
  it('are taken once each, in order, up to sixty', () => {
    expect(photoIds('12,15,12,18')).toEqual(['12', '15', '18'])
    expect(photoIds(',../secret,a b,')).toEqual([])
    expect(photoIds(null)).toEqual([])
    const many = Array.from({ length: 61 }, (_, i) => String(i))
    expect(photoIds(many.join())).toEqual(many.slice(0, 60))
  })

  it('are the pages at once, and only the button makes a design', async () => {
    const { router, made, imports } = renderClub('/dalle-foto?foto=1,2,3')
    expect(await screen.findByRole('heading', { name: '3 pagine pronte' })).toBeInTheDocument()
    expect(imports.sort()).toEqual(['1', '2', '3'])
    const button = await screen.findByRole('button', { name: 'Crea il carosello' })
    await userEvent.click(screen.getByRole('button', { name: 'Dopo' }))
    expect(new URLSearchParams(router.state.location.search).get('foto')).toBe('2,1,3')
    await userEvent.click(screen.getByRole('button', { name: 'Foto 3, pagina 3' }))
    await userEvent.click(screen.getByRole('button', { name: 'Togli la foto' }))
    expect(new URLSearchParams(router.state.location.search).get('foto')).toBe('2,1')
    expect(made).toEqual([])
    await userEvent.click(button)
    await waitFor(() => expect(router.state.location.pathname).toBe('/design/new'))
    // The originals, not the small pictures of the preview.
    expect(made.map(({ document }) => pictures(document))).toEqual([[['/media/2.jpg'], ['/media/1.jpg']]])
  })

  it('leave out those that are private or gone, and ask again for those that did not arrive', async () => {
    let down = true
    const { imports } = renderClub('/dalle-foto?foto=1,2,3', (id) => (id === '2' ? error(404, 'stock_photo_not_found') : id === '3' && down ? error(400, 'odd') : null))
    expect(await screen.findByText('1 foto resta fuori')).toBeInTheDocument()
    expect(await screen.findByText('La foto 3 non è arrivata')).toBeInTheDocument()
    down = false
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }))
    expect(await screen.findByRole('heading', { name: '2 pagine pronte' })).toBeInTheDocument()
    expect(screen.queryByText('La foto 3 non è arrivata')).toBeNull()
    expect(imports).toEqual(['1', '2', '3', '3'])
  })

  it('say when this member’s uploads are full', async () => {
    renderClub('/dalle-foto?foto=1,2', (id) => (id === '2' ? error(413, 'quota_exceeded') : null))
    expect(await screen.findByText(/Il tuo spazio è pieno/)).toBeInTheDocument()
  })

  it('follow Back and Forward', async () => {
    const { router } = renderClub('/dalle-foto?foto=1,2,3')
    await screen.findByRole('heading', { name: '3 pagine pronte' })
    await act(() => router.navigate('/dalle-foto?foto=1,2'))
    expect(await screen.findByRole('heading', { name: '2 pagine pronte' })).toBeInTheDocument()
  })

  it('don’t pull back somebody who went elsewhere while the design was being made', async () => {
    const { router, made } = renderClub('/dalle-foto?foto=1')
    await userEvent.click(await screen.findByRole('button', { name: 'Crea il progetto' }))
    expect(screen.getByRole('button', { name: 'Torna alle foto' })).toBeDisabled()
    await act(() => router.navigate('/dashboard'))
    await waitFor(() => expect(made).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('wait for somebody who has to sign in first', async () => {
    const { router, imports } = renderClub('/dalle-foto?foto=1,2,3', undefined, false)
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe('/dalle-foto?foto=1,2,3')
    expect(imports).toEqual([])
  })
})
