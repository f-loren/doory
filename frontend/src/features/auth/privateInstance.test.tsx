import { screen, waitFor, within } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { renderApp } from '@/test/app'
import { makeConfig, makeUser } from '@/test/factories'

const closed = makeConfig({
  features: { stock_photos: false, server_pdf: false, google_login: false, email_verification: false, signup: false, guest_access: false },
})

describe('a private instance (GUEST_ACCESS_ENABLED=false, SIGNUP_ENABLED=false)', () => {
  it('sends visitors from the home page to the login page', async () => {
    const { router } = renderApp('/', { config: closed })
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('does not open the guest editor for visitors', async () => {
    const { router } = renderApp('/create?blank=1', { config: closed })
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/create?blank=1')}`)
  })

  it('asks visitors to sign in before they browse the gallery', async () => {
    const { router } = renderApp('/templates', { config: closed })
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('opens the dashboard from the home page for signed-in people', async () => {
    const { router } = renderApp('/', { config: closed, user: makeUser() })
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
  })

  it('offers no way to sign up on the login page', async () => {
    renderApp('/login', { config: closed })
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument()
  })

  it('says sign-up is closed on the sign-up page', async () => {
    renderApp('/signup', { config: closed })
    expect(await screen.findByRole('heading', { name: 'Sign-up is closed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
  })
})

describe('an open instance (the default)', () => {
  it('keeps the sign-up link on the login page', async () => {
    renderApp('/login')
    expect(await screen.findByRole('link', { name: 'Create a free account' })).toBeInTheDocument()
  })
})

describe('while the configuration is loading', () => {
  const never = [http.get('*/api/v1/config/', async () => { await delay('infinite'); return HttpResponse.json({}) })]

  it('shows no password form and no sign-up or reset link on the login page', async () => {
    renderApp('/login', { handlers: never })
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Password/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Forgot password?' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument()
  })

  it('shows no form on the password-reset page', async () => {
    renderApp('/forgot-password', { handlers: never })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(screen.queryByRole('heading', { name: 'Forgot your password?' })).not.toBeInTheDocument()
  })
})

describe('single sign-on only (PASSWORD_LOGIN_ENABLED=false)', () => {
  const base = makeConfig()
  const ssoOnly = makeConfig({ oidc_button_label: 'Entra con FrameClub', features: { ...base.features, oidc_login: true, password_login: false } })

  it('shows the single sign-on button and no email, password, sign-up or reset', async () => {
    renderApp('/login', { config: ssoOnly })
    expect(await screen.findByRole('link', { name: 'Entra con FrameClub' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Forgot password?' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument()
  })

  it.each(['/signup', '/forgot-password', '/reset-password?uid=a&token=b'])('sends %s to the login page', async (path) => {
    const { router } = renderApp(path, { config: ssoOnly })
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(await screen.findByRole('link', { name: 'Entra con FrameClub' })).toBeInTheDocument()
  })

  it('keeps where the visitor was going when it redirects', async () => {
    const { router } = renderApp(`/signup?next=${encodeURIComponent('/design/abc')}`, { config: ssoOnly })
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/design/abc')}`)
  })

  it('says so when nothing else is left to sign in with', async () => {
    renderApp('/login', { config: makeConfig({ features: { ...base.features, password_login: false } }) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Signing in is not available on this site.')
  })

  it('hides the password change in the account settings', async () => {
    renderApp('/settings', { config: ssoOnly, user: makeUser({ has_password: true }) })
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.queryByRole('heading', { name: 'Change password' })).not.toBeInTheDocument()
  })
  it('tells a visitor with an existing account to ask an administrator, not to use a password', async () => {
    renderApp('/login?sso_error=oidc_account_exists_no_password', { config: ssoOnly })
    expect(await screen.findByRole('alert')).toHaveTextContent('Ask an administrator to connect it to single sign-on.')
  })

  it('asks for the email, not a password, to confirm deleting the account, and drops the email lead-in', async () => {
    renderApp('/settings', { config: ssoOnly, user: makeUser({ has_password: true, oidc_linked: true }) })
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.queryByText('Used to sign in and to recover your account.')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete my account…' }))
    expect(await screen.findByLabelText('Type your email address to confirm')).toBeInTheDocument()
    expect(screen.queryByLabelText('Your password')).not.toBeInTheDocument()
  })

  it('offers no disconnect when single sign-on is the only way in, even with a password on file', async () => {
    renderApp('/settings', { config: ssoOnly, user: makeUser({ has_password: true, oidc_linked: true }) })
    const card = (await screen.findByRole('heading', { name: 'Single sign-on' })).closest('section') as HTMLElement
    expect(card).toHaveTextContent('Connected')
    expect(within(card).queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    expect(card).not.toHaveTextContent('Set a password')
  })
})
