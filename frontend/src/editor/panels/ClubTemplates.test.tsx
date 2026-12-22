import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { AppProviders } from '@/app/AppProviders'
import { createBlankDocument, createBlankPage } from '@/lib/document'
import { makeConfig, makeUser } from '@/test/factories'
import { server } from '@/test/msw'
import { createTestQueryClient } from '@/test/utils'
import type { ClubTemplate } from '@/types/api'
import { EditorProvider } from '../EditorProvider'
import type { EditorEngine } from '../engine/editor'
import { setupEditor } from '../animation/testing'
import { t } from '../strings'
import { TemplatesPanel } from './TemplatesPanel'

const template = (id: string, overrides: Partial<ClubTemplate> = {}): ClubTemplate => ({ id, title: `Template ${id}`, width: 1080, height: 1350, page_count: 1, preset: '', thumbnail_url: null, is_private: false, is_removed: false, author: 'Grace', mine: false, updated_at: '2025-06-01T00:00:00Z', ...overrides })

describe('Templates panel of a club', () => {
  let engine: EditorEngine
  beforeEach(async () => {
    const config = makeConfig()
    config.features.club_export = true
    const carousel = createBlankDocument(1080, 1350)
    carousel.pages.push(createBlankPage(), createBlankPage())
    server.use(
      http.get('*/api/v1/auth/me/', () => HttpResponse.json({ user: makeUser() })),
      http.get('*/api/v1/config/', () => HttpResponse.json(config)),
      http.get('*/api/v1/club-templates/', () => HttpResponse.json([template('carousel', { page_count: 3 }), template('own', { is_private: true, mine: true }), template('gone', { is_removed: true })])),
      http.get('*/api/v1/club-templates/carousel/', () => HttpResponse.json({ ...template('carousel', { page_count: 3 }), document: carousel })),
    )
    engine = (await setupEditor({})).engine
    engine.adapter.saveToClub = vi.fn()
    await act(async () => {
      render(
        <AppProviders client={createTestQueryClient()}>
          <EditorProvider engine={engine} portalRoot={document.body}>
            <TemplatesPanel close={() => undefined} />
          </EditorProvider>
        </AppProviders>,
      )
    })
  })
  afterEach(() => {
    cleanup()
    engine.dispose()
  })

  it('shows the club’s templates and this member’s own, without the removed ones', async () => {
    const club = await screen.findByRole('region', { name: 'From the club' })
    expect(within(club).getAllByTestId('club-template')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Only mine' })).getByText('Template own')).toBeInTheDocument()
    expect(screen.queryByText('Template gone')).toBeNull()
  })

  it('brings a whole carousel into a design that is still empty', async () => {
    const club = await screen.findByRole('region', { name: 'From the club' })
    await userEvent.click(within(club).getByTestId('club-template'))
    await vi.waitFor(() => expect(engine.getDocument().pages).toHaveLength(3))
    expect(engine.getDocument()).toMatchObject({ width: 1080, height: 1350 })
  })

  it('asks before bringing a carousel into a design whose page is only a picture', async () => {
    const doc = engine.getDocument()
    act(() => engine.applyDocument({ ...doc, pages: [{ ...doc.pages[0], background: { type: 'solid', color: '#123456' } }] }, { label: 'background' }))
    const club = await screen.findByRole('region', { name: 'From the club' })
    await userEvent.click(within(club).getByTestId('club-template'))
    await userEvent.click(await screen.findByRole('menuitem', { name: t.templates.addAll(3) }))
    await vi.waitFor(() => expect(engine.getDocument().pages).toHaveLength(4))
    expect(engine.getDocument().pages[0].background).toMatchObject({ color: '#123456' })
  })
})
