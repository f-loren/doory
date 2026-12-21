import { msg } from '@/i18n/catalog'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input } from '@/ui'
import type { ApiUser } from '@/types/api'
import { useAuth } from './AuthProvider'
import { describeFormError } from './errors'
import { GoogleButton } from './GoogleButton'
import { PasswordInput } from './PasswordInput'
import { SsoButton } from './SsoButton'
import { passwordLoginOpen } from './siteAccess'
import styles from './AuthForms.module.css'

export interface LoginFormProps {
  onSuccess(user: ApiUser): void
  /** In the modal the "forgot password" link must close the dialog first. */
  onNavigate?: () => void
  autoFocus?: boolean
  /**
   * Signing in again after the session ended: the address is fixed and only that account is accepted. Single sign-on
   * is not offered then, since it leaves the page and what the editor still holds, unless `lockedSso` says so.
   */
  lockedEmail?: string
  expectUserId?: string
  /** With `lockedEmail`: offer single sign-on anyway (the account has no password but is connected to it), saying that it leaves the page. */
  lockedSso?: boolean
  /** Where single sign-on comes back to (by default, this page). */
  ssoNext?: string
  /** An error to show from the start (single sign-on came back with one). */
  initialError?: string
}

const FIELDS = ['email', 'password'] as const

export function LoginForm({ onSuccess, onNavigate, autoFocus = true, lockedEmail, expectUserId, lockedSso = false, ssoNext, initialError }: LoginFormProps) {
  const { login, google, config, status } = useAuth()
  const [email, setEmail] = useState(lockedEmail ?? '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(initialError ?? '')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const passwordLogin = passwordLoginOpen(config)
  const offerSso = !lockedEmail || lockedSso || !passwordLogin
  const ssoFirst = offerSso && config.features.oidc_login === true && !lockedEmail

  async function submit(event: FormEvent) {
    event.preventDefault()
    const errors: Record<string, string> = {}
    if (!email.trim()) errors.email = msg('Enter your email address.')
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) errors.email = msg('That doesn’t look like an email address.')
    if (!password) errors.password = msg('Enter your password.')
    setFieldErrors(errors)
    setFormError('')
    if (Object.keys(errors).length > 0) return
    setBusy(true)
    try {
      onSuccess(await login({ email: email.trim(), password }, { expectUserId }))
    } catch (error) {
      const failure = describeFormError(error, FIELDS)
      setFormError(failure.message)
      setFieldErrors(failure.fields)
      setBusy(false)
    }
  }

  async function handleGoogle(credential: string) {
    setFormError('')
    try {
      onSuccess(await google(credential, { expectUserId }))
    } catch (error) {
      setFormError(describeFormError(error, FIELDS).message)
    }
  }

  // The config is still the default until the server has answered: show nothing rather than a form that may vanish.
  if (status === 'loading') return null

  const formNode = (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={msg("Log in")}>
      {!ssoFirst && formError ? (
        <div className={styles.alert} role="alert">
          {formError}
        </div>
      ) : null}
      <Input label={msg("Email")} type="email" name="email" autoComplete="email" inputMode="email" autoFocus={!ssoFirst && autoFocus && !lockedEmail} readOnly={Boolean(lockedEmail)} value={email} onChange={(event) => setEmail(event.target.value)} error={fieldErrors.email} required />
      <PasswordInput
        label={msg("Password")}
        name="password"
        autoComplete="current-password"
        autoFocus={!ssoFirst && autoFocus && Boolean(lockedEmail)}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={fieldErrors.password}
        required
        labelAside={
          <Link to="/forgot-password" className={styles.inlineLink} onClick={onNavigate} {...(lockedEmail ? { target: '_blank', rel: 'noopener' } : {})}>
            {msg("Forgot password?")}</Link>
        }
      />
      <Button type="submit" variant={ssoFirst ? 'secondary' : 'primary'} fullWidth loading={busy}>
        {msg("Log in")}</Button>
    </form>
  )

  // Single sign-on only (PASSWORD_LOGIN_ENABLED=false): no email or password fields.
  if (!passwordLogin) {
    const nothingToOffer = !config.features.oidc_login && !config.google_client_id
    return (
      <div className={styles.stack}>
        {formError ? (
          <div className={styles.alert} role="alert">
            {formError}
          </div>
        ) : null}
        {nothingToOffer ? <div className={styles.alert} role="alert">{msg('Signing in is not available on this site. Ask an administrator for help.')}</div> : null}
        <SsoButton variant="primary" next={ssoNext} note={lockedEmail ? msg('This leaves the page, so changes that aren’t saved yet may be lost.') : undefined} />
        <GoogleButton onCredential={handleGoogle} text="signin_with" />
      </div>
    )
  }

  if (ssoFirst) {
    return (
      <div className={styles.stack}>
        {formError ? (
          <div className={styles.alert} role="alert">
            {formError}
          </div>
        ) : null}
        <SsoButton variant="primary" next={ssoNext} />
        <GoogleButton onCredential={handleGoogle} text="signin_with" />
        <SignInDivider sso={offerSso} />
        <details className={styles.localDisclosure} open={Boolean(formError) || Object.keys(fieldErrors).length > 0}>
          <summary className={styles.localSummary}>Accesso locale (admin)</summary>
          {formNode}
        </details>
      </div>
    )
  }

  return (
    <div className={styles.stack}>
      {formNode}
      <SignInDivider sso={offerSso} />
      {offerSso ? <SsoButton next={ssoNext} note={lockedEmail ? msg('This leaves the page, so changes that aren’t saved yet may be lost.') : undefined} /> : null}
      <GoogleButton onCredential={handleGoogle} text="signin_with" />
    </div>
  )
}

/** "or" divider shown only when another way to sign in will render: Google, or single sign-on unless `sso` is false. */
export function SignInDivider({ sso = true }: { sso?: boolean }) {
  const { config } = useAuth()
  if (!config.google_client_id && !(sso && config.features.oidc_login)) return null
  return (
    <div className={styles.divider} role="separator">
      <span>{msg("or")}</span>
    </div>
  )
}
