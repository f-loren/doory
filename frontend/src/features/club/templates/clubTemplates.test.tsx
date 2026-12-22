import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { createBlankDocument } from '@/lib/document'
import { myTemplatesOwner, readMyTemplates, saveMyTemplate } from '@/lib/myTemplates'
import { renderApp } from '@/test/app'
import { makeConfig, makeDesign, makeUser, page } from '@/test/factories'
import type { ClubTemplate, ClubTemplateOrigin } from '@/types/api'

const config = makeConfig()
config.features.club_export = true

function template(id: string, overrides: Partial<ClubTemplate> = {}): ClubTemplate {
  return { id, title: `Template ${id}`, width: 1080, height: 1350, page_count: 1, preset: '', thumbnail_url: null, is_private: false, is_removed: false, author: 'Grace', mine: false, updated_at: '2025-06-01T00:00:00Z', ...overrides }
}

/** The app of a club, with the templates kept in memory the way the server keeps them. */
function renderClub(route: string, options: { templates?: ClubTemplate[]; origin?: ClubTemplateOrigin; user?: string } = {}) {
  let templates = options.templates ?? []
  const sent: { method: string; path: string; body: unknown }[] = []
  const record = async (request: Request) => {
    const text = await request.clone().text()
    sent.push({ method: request.method, path: new URL(request.url).pathname.replace('/api/v1/club-templates/', ''), body: text ? JSON.parse(text) : null })
    return sent[sent.length - 1].body as Record<string, unknown>
  }
  const utils = renderApp(route, {
    user: makeUser({ id: options.user ?? 'u1' }),
    config,
    handlers: [
      http.get('*/api/v1/club-templates/origin/', () => (options.origin ? HttpResponse.json(options.origin) : new HttpResponse(null, { status: 204 }))),
      http.get('*/api/v1/club-templates/', () => HttpResponse.json(templates)),
      http.post('*/api/v1/club-templates/', async ({ request }) => {
        const body = await record(request)
        const made = template(`made-${sent.length}`, { title: String(body.title), is_private: body.is_private === true })
        templates = [made, ...templates]
        return HttpResponse.json(made, { status: 201 })
      }),
      http.patch('*/api/v1/club-templates/:id/', async ({ request, params }) => {
        const body = await record(request)
        templates = templates.map((one) => (one.id === params.id && 'is_removed' in body ? { ...one, is_removed: body.is_removed === true } : one))
        return HttpResponse.json(templates.find((one) => one.id === params.id) ?? template(String(params.id)))
      }),
      http.post('*/api/v1/club-templates/:id/use/', async ({ request }) => {
        await record(request)
        return HttpResponse.json(makeDesign('from-template'), { status: 201 })
      }),
      http.get('*/api/v1/designs/', () => HttpResponse.json(page([makeDesign('d1', { title: 'Autumn walk' })]))),
    ],
  })
  return { ...utils, sent }
}

const section = (name: string) => screen.findByRole('region', { name })

describe('Templates of a club', () => {
  beforeEach(() => window.localStorage.clear())

  it('keeps the club’s apart from this member’s own', async () => {
    renderClub('/dashboard/templates', { templates: [template('a'), template('b', { is_private: true, mine: true })] })
    const club = await section('Club templates')
    expect(await within(club).findByRole('heading', { name: 'Template a' })).toBeInTheDocument()
    expect(within(club).queryByRole('heading', { name: 'Template b' })).toBeNull()
    expect(within(await section('Only mine')).getByRole('heading', { name: 'Template b' })).toBeInTheDocument()
    expect(screen.queryByText(/Removed templates/)).toBeNull()
  })

  it('starts a design from a copy', async () => {
    const { router, sent } = renderClub('/dashboard/templates', { templates: [template('a')] })
    await userEvent.click(await screen.findByRole('button', { name: 'Use the template Template a' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/design/from-template'))
    expect(sent).toEqual([{ method: 'POST', path: 'a/use/', body: null }])
  })

  it('removes a template somebody else made, and puts it back', async () => {
    const { sent } = renderClub('/dashboard/templates', { templates: [template('a')] })
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Template a' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove from the club' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Template a' })).toBeNull())
    await userEvent.click(await screen.findByText(/Removed templates/))
    await userEvent.click(screen.getByRole('button', { name: 'Put Template a back' }))
    expect(await screen.findByRole('heading', { name: 'Template a' })).toBeInTheDocument()
    expect(sent.map(({ body }) => body)).toEqual([{ is_removed: true }, { is_removed: false }])
  })

  it('puts Templates right after Home, and the club’s on the home page', async () => {
    renderClub('/dashboard', { templates: [template('a'), template('gone', { is_removed: true })] })
    const club = await section('Club templates')
    expect(within(club).getAllByRole('listitem')).toHaveLength(1)
    const links = within(screen.getByRole('navigation', { name: 'Dashboard' })).getAllByRole('link').map((link) => link.textContent)
    expect(links.slice(0, 4)).toEqual(['Home', 'Templates', 'Designs', 'Starred'])
    expect(links).not.toContain('My templates')
  })

  it('moves the templates of this browser to the server as private ones, once', async () => {
    const owner = myTemplatesOwner('mover')
    saveMyTemplate(owner, { title: 'Old one', document: createBlankDocument(1080, 1080) })
    const { sent } = renderClub('/dashboard/templates', { user: 'mover' })
    expect(await within(await section('Only mine')).findByRole('heading', { name: 'Old one' })).toBeInTheDocument()
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toMatchObject({ title: 'Old one', is_private: true, document: { width: 1080 } })
    expect(readMyTemplates(owner)).toEqual([])
  })
})

describe('Save as template', () => {
  beforeEach(() => window.localStorage.clear())

  async function openDialog() {
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Autumn walk' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Save as template' }))
    return screen.findByRole('dialog')
  }

  it('saves a design for the whole club, or only for this member', async () => {
    const { sent } = renderClub('/dashboard/designs')
    let dialog = await openDialog()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Save template' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    dialog = await openDialog()
    const name = await within(dialog).findByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    expect(within(dialog).getByRole('button', { name: 'Save template' })).toBeDisabled()
    await userEvent.type(name, 'Mine')
    await userEvent.click(within(dialog).getByRole('radio', { name: /Only me/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save template' }))
    await waitFor(() =>
      expect(sent.map(({ body }) => body)).toEqual([
        { title: 'Autumn walk', is_private: false, design: 'd1' },
        { title: 'Mine', is_private: true, design: 'd1' },
      ]),
    )
  })

  it('offers to update the template a design comes from, and says when somebody else did meanwhile', async () => {
    const { sent } = renderClub('/dashboard/designs', { templates: [template('a')], origin: { ...template('a'), changed: true } })
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('radio', { name: /Update “Template a”/ })).toBeChecked()
    expect(within(dialog).getByText(/Somebody has updated this template/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update template' }))
    await waitFor(() => expect(sent).toEqual([{ method: 'PATCH', path: 'a/', body: { design: 'd1' } }]))
  })
})
