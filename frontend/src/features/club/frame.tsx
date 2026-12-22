import { useEffect } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'

/** True when Doory is open inside the FrameClub Home frame. */
export const inFrame = () => window.self !== window.top

const CHANNEL = 'frameclub-accesso'
// Travels in `next`, so the OIDC redirect brings it back to the popup even when the provider's COOP clears `window.name` and `window.opener`.
const MARK = 'cornice'

let poll: ReturnType<typeof setInterval> | undefined

/**
 * In the frame the provider cannot be shown (it forbids framing): its sign-in opens in a popup that, once signed in, closes itself.
 * It always comes back to the dashboard, never to the editor (no extra presence in a shared design). The frame also asks the server
 * every 2 s for 5 minutes, because Safari may keep the popup's BroadcastChannel apart from the frame's.
 */
export function openSsoPopup(url: URL, refresh: () => Promise<unknown>): boolean {
  url.searchParams.set('next', `/dashboard?${MARK}=popup`)
  if (window.open(url, CHANNEL, 'popup,width=480,height=680') === null) return false
  clearInterval(poll)
  const stop = Date.now() + 5 * 60_000
  poll = setInterval(() => {
    if (Date.now() > stop) return clearInterval(poll)
    refresh().then((user) => user && clearInterval(poll), () => undefined)
  }, 2000)
  return true
}

/** Frame: re-reads the session (no reload: an editor with unsaved work stays) when the popup says «entrato». Popup: says it and closes as soon as the session is there. */
export function ClubFrameBridge() {
  const { status, refresh } = useAuth()
  // Without it the Home asks «Non si vede?» after 4 s.
  useEffect(() => {
    if (inFrame()) window.parent.postMessage({ frameclub: 'pronto' }, '*')
  }, [])
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(CHANNEL)
    if (inFrame()) {
      if (status === 'authenticated') return channel.close()
      channel.onmessage = () => void refresh().catch(() => undefined)
      return () => channel.close()
    }
    if (status === 'authenticated' && new URLSearchParams(window.location.search).has(MARK)) {
      channel.postMessage('entrato')
      window.close()
    }
    return () => channel.close()
  }, [status, refresh])
  return null
}
