import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AppProviders } from '@/app/AppProviders'
import { makeConfig, makeDesign, makeUser } from '@/test/factories'
import { server } from '@/test/msw'
import { createTestQueryClient } from '@/test/utils'
import { EditorProvider } from '../EditorProvider'
import { rectObject, setupEditor } from '../animation/testing'
import { StoryDialog } from './StoryDialog'

const Where = () => <output>{useLocation().pathname}</output>

async function mount(made: Record<string, unknown>[]) {
  document.cookie = 'csrftoken=test-token; path=/'
  server.use(
    http.get('*/api/v1/auth/me/', () => HttpResponse.json({ user: makeUser() })),
    http.get('*/api/v1/config/', () => HttpResponse.json(makeConfig())),
    http.post('*/api/v1/designs/', async ({ request }) => {
      made.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(makeDesign('stories'), { status: 201 })
    }),
  )
  const { engine } = await setupEditor({ mode: 'account', objects: [rectObject('box', 100, 100)] })
  act(() => {
    engine.pages.add()
  })
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/design/d1']}>
        <AppProviders client={createTestQueryClient()}>
          <EditorProvider engine={engine} portalRoot={document.body}>
            <StoryDialog />
          </EditorProvider>
        </AppProviders>
        <Where />
      </MemoryRouter>,
    )
  })
  return engine
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('makes a design of its own from the pages chosen, and opens it', async () => {
  const made: Record<string, unknown>[] = []
  const engine = await mount(made)
  const before = engine.getDocument()
  expect(screen.getByRole('button', { name: 'Crea le storie' })).toBeDisabled()
  await userEvent.click(await screen.findByRole('button', { name: 'Pagina 2' }))
  await userEvent.click(screen.getByRole('button', { name: 'Pagina 1' }))
  await userEvent.click(screen.getByRole('button', { name: 'Pagina 2' }))
  expect(screen.getByRole('button', { name: 'Pagina 1' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Crea 1 storia' }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/design/stories'))
  expect(made).toMatchObject([{ title: 'Test, storie', width: 1080, height: 1920, preset: 'instagram-story', document: { width: 1080, height: 1920, pages: [{ id: before.pages[0].id }] } }])
  expect((made[0].document as { pages: unknown[] }).pages).toHaveLength(1)
  expect(engine.getDocument()).toEqual(before)
  engine.dispose()
})

it('stays when the open design could not be saved', async () => {
  const made: Record<string, unknown>[] = []
  const engine = await mount(made)
  vi.spyOn(engine.persistence, 'saveNow').mockImplementation(async () => engine.store.setState({ save: { ...engine.state.save, status: 'error', message: '' } }))
  await userEvent.click(await screen.findByRole('button', { name: 'Pagina 1' }))
  await userEvent.click(screen.getByRole('button', { name: 'Crea 1 storia' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('non sono ancora salvate')
  expect(made).toEqual([])
  expect(screen.getByRole('status')).toHaveTextContent('/design/d1')
  engine.dispose()
})
