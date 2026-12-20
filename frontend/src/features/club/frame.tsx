import { useEffect } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'

/** True when Doory is open inside the FrameClub Home frame. */
export const inFrame = () => window.self !== window.top

const CHANNEL = 'frameclub-accesso'
// Travels in `next`, so the OIDC redirect brings it back to the popup even when the provider's COOP clears `window.name` and `window.opener`.
const MARK = 'cornice'

/** In the frame the provider cannot be shown (it forbids framing): its sign-in opens in a popup that, once signed in, closes itself. */
export function openSsoPopup(url: URL): boolean {
  const next = url.searchParams.get('next') ?? '/dashboard'
  url.searchParams.set('next', `${next}${next.includes('?') ? '&' : '?'}${MARK}=popup`)
  return window.open(url, CHANNEL, 'popup,width=480,height=680') !== null
}

/** Frame: reloads (signed in) when the popup says «entrato». Popup: says it and closes as soon as the session is there. */
export function ClubFrameBridge() {
  const { status } = useAuth()
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(CHANNEL)
    if (inFrame()) {
      if (status === 'authenticated') return channel.close()
      channel.onmessage = () => window.location.reload()
      return () => channel.close()
    }
    if (status === 'authenticated' && new URLSearchParams(window.location.search).has(MARK)) {
      channel.postMessage('entrato')
      window.close()
    }
    return () => channel.close()
  }, [status])
  return null
}
