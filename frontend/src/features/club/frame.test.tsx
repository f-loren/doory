import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderApp } from '@/test/app'
import { makeConfig, makeUser } from '@/test/factories'

const config = makeConfig({ club_home_url: 'https://home.example.org', oidc_button_label: 'Entra con FrameClub', features: { ...makeConfig().features, oidc_login: true } })
const sent: unknown[] = []
let onmessage: ((event: unknown) => void) | null = null

class FakeChannel {
  constructor(public name: string) {}
  set onmessage(fn: (event: unknown) => void) {
    onmessage = fn
  }
  postMessage(data: unknown) {
    sent.push(data)
  }
  close() {}
}

function inFrame() {
  vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
}

beforeEach(() => {
  sent.length = 0
  onmessage = null
  vi.stubGlobal('BroadcastChannel', FakeChannel)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('Doory inside the Home frame', () => {
  it('opens the sign-in in a popup that comes back marked, instead of leaving the frame', async () => {
    inFrame()
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    renderApp('/login?next=%2Fdesign%2Fabc', { config })
    await userEvent.click(await screen.findByRole('link', { name: 'Entra con FrameClub' }))
    expect(open).toHaveBeenCalledTimes(1)
    const [url, name, features] = open.mock.calls[0]
    expect(name).toBe('frameclub-accesso')
    expect(features).toBe('popup,width=480,height=680')
    expect(new URL(String(url)).searchParams.get('next')).toBe('/design/abc?cornice=popup')
  })

  it('is a plain link outside the frame', async () => {
    const open = vi.spyOn(window, 'open')
    document.addEventListener('click', (event) => event.preventDefault(), { once: true }) // jsdom cannot navigate
    renderApp('/login', { config })
    await userEvent.click(await screen.findByRole('link', { name: 'Entra con FrameClub' }))
    expect(open).not.toHaveBeenCalled()
  })

  it('hides the pill back to FrameClub, which shows outside the frame', async () => {
    inFrame()
    const { unmount } = renderApp('/dashboard', { user: makeUser(), config })
    await screen.findAllByRole('navigation', { name: 'Dashboard' })
    expect(screen.queryByRole('link', { name: 'Torna a FrameClub' })).not.toBeInTheDocument()
    unmount()
    vi.restoreAllMocks()
    renderApp('/dashboard', { user: makeUser(), config })
    expect((await screen.findAllByRole('link', { name: 'Torna a FrameClub' })).length).toBeGreaterThan(0)
  })

  it('reloads when the popup says «entrato»', async () => {
    inFrame()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    renderApp('/login', { config })
    await screen.findByRole('link', { name: 'Entra con FrameClub' })
    await waitFor(() => expect(onmessage).not.toBeNull())
    onmessage?.({ data: 'entrato' })
    expect(reload).toHaveBeenCalled()
  })
})

describe('the sign-in popup', () => {
  it('says «entrato» and closes once signed in, when it came back marked', async () => {
    window.history.replaceState(null, '', '/dashboard?cornice=popup')
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined)
    renderApp('/dashboard?cornice=popup', { user: makeUser(), config })
    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(sent).toEqual(['entrato'])
  })

  it('stays open, showing the error, when the sign-in failed', async () => {
    window.history.replaceState(null, '', '/login?sso_error=oidc_failed')
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined)
    renderApp('/login?sso_error=oidc_failed', { config })
    await screen.findByRole('alert')
    expect(close).not.toHaveBeenCalled()
  })
})
