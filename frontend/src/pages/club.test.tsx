import 'fake-indexeddb/auto'
import { screen, waitFor } from '@testing-library/react'
import { renderApp } from '@/test/app'
import { makeConfig, makeUser } from '@/test/factories'

// The club has no public pages (see `app/routes.tsx`): everything leads to the sign-in page or the dashboard.
describe('no public pages', () => {
  it.each(['/', '/templates', '/templates/some-template', '/features', '/faq', '/contact'])('%s leads an anonymous visitor to the sign-in page', async (route) => {
    const { router } = renderApp(route)
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it.each(['/', '/templates', '/features', '/faq', '/contact'])('%s leads a signed-in member to the dashboard', async (route) => {
    const { router } = renderApp(route, { user: makeUser() })
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
    expect(await screen.findByRole('navigation', { name: 'Dashboard' })).toBeInTheDocument()
  })

  it('shows the 404 page inside the dashboard for unknown addresses', async () => {
    renderApp('/definitely/not/a/page', { user: makeUser() })
    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Dashboard' })).toBeInTheDocument()
  })

  it('offers to restore a .doory project from the dashboard', async () => {
    renderApp('/dashboard', { user: makeUser() })
    expect(await screen.findByRole('button', { name: 'Restore project' })).toBeInTheDocument()
  })
})

// The Attribution Assurance License asks for this credit on every copy: it must stay where everyone passes.
describe('credit to the author', () => {
  const credit = /Doory by Siam, creator and maintainer of Doory/

  it('is on the sign-in page', async () => {
    renderApp('/login')
    expect(await screen.findByText(credit)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'github.com/shaongitbd/doory' })).toHaveAttribute('href', 'https://github.com/shaongitbd/doory')
  })

  it('is in the dashboard', async () => {
    renderApp('/dashboard', { user: makeUser() })
    expect(await screen.findByText(credit)).toBeInTheDocument()
  })
})

describe('FrameClub return pill', () => {
  it('renders in the dashboard when club_home_url is configured and hides when empty', async () => {
    renderApp('/dashboard', {
      user: makeUser(),
      config: makeConfig({ club_home_url: 'https://home.frameclubfirenze.org' }),
    })
    const links = await screen.findAllByRole('link', { name: 'Torna a FrameClub' })
    expect(links.length).toBeGreaterThan(0)
    expect(links[0]).toHaveAttribute('href', 'https://home.frameclubfirenze.org')
  })

  it('does not render when club_home_url is empty', async () => {
    renderApp('/dashboard', { user: makeUser(), config: makeConfig({ club_home_url: '' }) })
    await screen.findByRole('navigation', { name: 'Dashboard' })
    expect(screen.queryByRole('link', { name: 'Torna a FrameClub' })).not.toBeInTheDocument()
  })
})

describe('SSO-first FrameClub login', () => {
  it('puts SSO first and collapses email/password under Accesso locale, hiding signup when club_home_url is set', async () => {
    renderApp('/login', {
      config: makeConfig({
        club_home_url: 'https://home.frameclubfirenze.org',
        oidc_button_label: 'Entra con FrameClub',
        features: { ...makeConfig().features, oidc_login: true, signup: true },
      }),
    })
    const sso = await screen.findByRole('link', { name: 'Entra con FrameClub' })
    expect(sso).toHaveAttribute('data-variant', 'primary')
    expect(screen.getByText('Accesso locale (admin)')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument()
  })
})
