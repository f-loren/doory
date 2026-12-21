import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './AuthProvider'
import { passwordLoginOpen } from './siteAccess'

/** Route guard for the sign-up and password pages: with single sign-on only (PASSWORD_LOGIN_ENABLED=false) they lead to the sign-in page. */
export function PasswordLoginGate() {
  const { config, status } = useAuth()
  const { search } = useLocation()
  if (status === 'loading') return null // the config is still the default: don't show or turn away the page yet
  if (passwordLoginOpen(config)) return <Outlet />
  const next = new URLSearchParams(search).get('next')
  return <Navigate to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'} replace />
}
