import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { AppProviders } from '@/app/AppProviders'
import { makeConfig, makeUser } from '@/test/factories'
import { server } from '@/test/msw'
import { createTestQueryClient } from '@/test/utils'
import { EditorProvider } from '../EditorProvider'
import { rectObject, setupEditor } from '../animation/testing'
import { SaveTemplateDialog } from './SaveTemplateDialog'

it('makes the template from what is on screen, saved or not', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/webp' })))
  document.cookie = 'csrftoken=test-token; path=/'
  const sent: { path: string; body?: Record<string, unknown> }[] = []
  server.use(
    http.get('*/api/v1/auth/me/', () => HttpResponse.json({ user: makeUser() })),
    http.get('*/api/v1/config/', () => HttpResponse.json(makeConfig())),
    http.get('*/api/v1/club-templates/origin/', () => new HttpResponse(null, { status: 204 })),
    http.put('*/api/v1/designs/d1/thumbnail/', () => {
      sent.push({ path: 'thumbnail' })
      return HttpResponse.json({ thumbnail_url: '/media/x.webp' })
    }),
    http.post('*/api/v1/club-templates/', async ({ request }) => {
      sent.push({ path: 'template', body: (await request.json()) as Record<string, unknown> })
      return HttpResponse.json({ id: 't1', title: 'Test' }, { status: 201 })
    }),
  )
  const { engine } = await setupEditor({ mode: 'account', objects: [rectObject('unsaved', 100, 100)] })
  await act(async () => {
    render(
      <AppProviders client={createTestQueryClient()}>
        <EditorProvider engine={engine} portalRoot={document.body}>
          <SaveTemplateDialog />
        </EditorProvider>
      </AppProviders>,
    )
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Save template' }))
  await vi.waitFor(() => expect(sent.map(({ path }) => path)).toEqual(['thumbnail', 'template']))
  expect(sent[1].body).toMatchObject({ title: 'Test', is_private: false, design: 'd1', document: { pages: [{ objects: [{ id: 'unsaved' }] }] } })
  cleanup()
  engine.dispose()
  vi.restoreAllMocks()
})
