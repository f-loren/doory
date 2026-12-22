import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { createBlankDocument } from '@/lib/document'
import { renderApp } from '@/test/app'
import { makeConfig, makeDesign, makeUser } from '@/test/factories'
import type { EditorAppProps } from '@/types/adapter'
import { openSsoPopup } from './frame'

/** Stand-in for the editor, so a save can end the session while a design is open. */
vi.mock('@/editor', async () => {
  const react = await import('react')
  const EditorApp = react.forwardRef<unknown, EditorAppProps>(function FakeEditor(props, ref) {
    react.useImperativeHandle(ref, () => ({ saveNow: async () => undefined, getDocument: () => props.document, isDirty: () => false }))
    return react.createElement('button', { onClick: () => void props.adapter.save({ document: props.document, title: props.meta.title }).catch(() => undefined) }, 'fake save')
  })
  return { EditorApp }
})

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
  it('opens the sign-in in a popup that always comes back to the marked dashboard, instead of leaving the frame', async () => {
    inFrame()
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    renderApp('/login?next=%2Fdesign%2Fabc', { config })
    await userEvent.click(await screen.findByRole('link', { name: 'Entra con FrameClub' }))
    expect(open).toHaveBeenCalledTimes(1)
    const [url, name, features] = open.mock.calls[0]
    expect(name).toBe('frameclub-accesso')
    expect(features).toBe('popup,width=480,height=680')
    expect(new URL(String(url)).searchParams.get('next')).toBe('/dashboard?cornice=popup')
  })

  it('tells the Home that it is ready, only inside the frame', async () => {
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined)
    const ready = () => post.mock.calls.filter(([data]) => (data as { frameclub?: string } | null)?.frameclub === 'pronto')
    const { unmount } = renderApp('/login', { config })
    await screen.findByRole('link', { name: 'Entra con FrameClub' })
    expect(ready()).toHaveLength(0)
    unmount()
    inFrame()
    renderApp('/login', { config })
    await screen.findByRole('link', { name: 'Entra con FrameClub' })
    expect(ready()).toHaveLength(1)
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

  it('signs in again, without reloading, when the popup says «entrato»', async () => {
    inFrame()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const { router, setUser } = renderApp('/login', { config })
    await screen.findByRole('link', { name: 'Entra con FrameClub' })
    await waitFor(() => expect(onmessage).not.toBeNull())
    setUser(makeUser())
    onmessage?.({ data: 'entrato' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps an open design, with its unsaved work, when the session comes back after it ended', async () => {
    inFrame()
    const user = makeUser({ has_password: false, oidc_linked: true })
    const detail = { ...makeDesign('d1', { title: 'Server design', revision: 3 }), document: createBlankDocument(1080, 1080) }
    const expired = () => HttpResponse.json({ error: { code: 'not_authenticated', message: 'Authentication credentials were not provided.' } }, { status: 401 })
    const { setUser } = renderApp('/design/d1', {
      user,
      config,
      handlers: [http.get('*/api/v1/designs/d1/', () => HttpResponse.json(detail)), http.patch('*/api/v1/designs/d1/', expired)],
    })
    const editor = await screen.findByRole('button', { name: 'fake save' })
    setUser(null)
    await userEvent.click(editor)
    await screen.findByRole('dialog', { name: 'Your session ended' })
    setUser(user)
    onmessage?.({ data: 'entrato' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Your session ended' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'fake save' })).toBe(editor)
  })

  describe('asking the server while the popup is open (Safari)', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())
    const url = () => new URL('https://doory.example.org/api/v1/auth/oidc/start/?next=%2Fdesign%2Fabc')

    it('asks every 2 s and stops once the session is there', () => {
      vi.spyOn(window, 'open').mockReturnValue({} as Window)
      const refresh = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(makeUser())
      expect(openSsoPopup(url(), refresh)).toBe(true)
      vi.advanceTimersByTime(2000)
      expect(refresh).toHaveBeenCalledTimes(1)
      return act(async () => {
        await vi.advanceTimersByTimeAsync(4000)
        expect(refresh).toHaveBeenCalledTimes(2) // answered with a user at the second ask: no third
        await vi.advanceTimersByTimeAsync(10_000)
        expect(refresh).toHaveBeenCalledTimes(2)
      })
    })

    it('gives up after 5 minutes', async () => {
      vi.spyOn(window, 'open').mockReturnValue({} as Window)
      const refresh = vi.fn().mockResolvedValue(null)
      openSsoPopup(url(), refresh)
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000)
      const asked = refresh.mock.calls.length
      await vi.advanceTimersByTimeAsync(60_000)
      expect(refresh).toHaveBeenCalledTimes(asked)
      expect(asked).toBeLessThanOrEqual(151)
    })

    it('does not ask when the popup is blocked', () => {
      vi.spyOn(window, 'open').mockReturnValue(null)
      const refresh = vi.fn()
      expect(openSsoPopup(url(), refresh)).toBe(false)
      vi.advanceTimersByTime(10_000)
      expect(refresh).not.toHaveBeenCalled()
    })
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
