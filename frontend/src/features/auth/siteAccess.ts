import type { AppConfig } from '@/types/api'

/** Email and password sign-in, sign-up and password reset exist unless the server turns them off
 * (PASSWORD_LOGIN_ENABLED=false: single sign-on only). Servers that predate the setting have them. */
export function passwordLoginOpen(config: AppConfig): boolean {
  return config.features.password_login !== false
}

/** The sign-up form is open unless the server closes it (SIGNUP_ENABLED=false) or has no password sign-in at all (a
 * first single sign-on still makes the account, with no form). Servers that predate the settings are open. */
export function signupOpen(config: AppConfig): boolean {
  return config.features.signup !== false && passwordLoginOpen(config)
}

/** Visitors may use the editor and the gallery without signing in, unless the server turns that off
 * (GUEST_ACCESS_ENABLED=false). Servers that predate the setting allow it. */
export function guestAccess(config: AppConfig): boolean {
  return config.features.guest_access !== false
}
