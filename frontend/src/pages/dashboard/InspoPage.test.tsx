import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { renderApp } from '@/test/app'
import { makeConfig, makeUser } from '@/test/factories'

const config = makeConfig({ features: { ...makeConfig().features, inspo_images: true } })
const tile = (name: string) => screen.getByRole('link', { name }).closest('li') as HTMLElement

describe('Inspo page', () => {
  it('shows the picture a site gives, linked to its page, and the name where there is none', async () => {
    renderApp('/dashboard/inspo', {
      user: makeUser(),
      config,
      handlers: [
        http.get('*/api/v1/inspo/:site/', ({ params }) =>
          params.site === 'visuelle'
            ? HttpResponse.json({ title: 'Nubank', page_url: 'https://visuelle.co.uk/nubank/', image_url: 'https://visuelle.co.uk/nubank.webp' })
            : HttpResponse.json({ error: { code: 'inspo_unavailable', message: '' } }, { status: 502 }),
        ),
      ],
    })

    const credit = await screen.findByRole('link', { name: 'Nubank' })
    expect(credit).toHaveAttribute('href', 'https://visuelle.co.uk/nubank/')
    const image = tile('Visuelle').querySelector('img') as HTMLImageElement
    expect(image).toHaveAttribute('src', 'https://visuelle.co.uk/nubank.webp')
    expect(screen.getByRole('link', { name: 'Visuelle' })).toHaveAttribute('rel', 'noopener noreferrer')
    // After the second try.
    await waitFor(() => expect(within(tile('TYPE01')).getAllByText('TYPE01')).toHaveLength(2), { timeout: 4500 })

    expect(tile('TYPE01').querySelector('a')).toHaveAttribute('href', 'https://type-01.com/')

    fireEvent.error(image)
    expect(within(tile('Visuelle')).getAllByText('Visuelle')).toHaveLength(2)
    expect(screen.queryByRole('link', { name: 'Nubank' })).not.toBeInTheDocument()
  })

  it('only has the links, and asks the server nothing, when the pictures are off', async () => {
    const asked = vi.fn()
    renderApp('/dashboard/inspo', {
      user: makeUser(),
      handlers: [
        http.get('*/api/v1/inspo/:site/', () => {
          asked()
          return HttpResponse.json({}, { status: 404 })
        }),
      ],
    })
    expect(await screen.findByRole('heading', { name: 'Inspo', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Figma Community/ })).toHaveAttribute('href', 'https://www.figma.com/community')
    expect(screen.queryByText(/A new picture/)).not.toBeInTheDocument()
    expect(asked).not.toHaveBeenCalled()
  })

  it('is one click away from home', async () => {
    renderApp('/dashboard', { user: makeUser() })
    expect(await screen.findByRole('link', { name: 'Inspo' })).toHaveAttribute('href', '/dashboard/inspo')
  })
})
