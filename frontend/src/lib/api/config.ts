import type { AppConfig } from '@/types/api'
import { http } from './client'

/** Conservative defaults used until (or if) `/config/` cannot be loaded: no optional features. */
export const DEFAULT_CONFIG: AppConfig = {
  google_client_id: '',
  club_home_url: '',
  features: { stock_photos: false, server_pdf: false, google_login: false, email_verification: false, background_removal: false, image_optimize: null, club_export: false },
  limits: { max_upload_bytes: 10 * 1024 * 1024, max_pages: 100, max_document_bytes: 12 * 1024 * 1024 },
  assets: { background_removal_model: null },
}

export const configApi = {
  /** Past the browser's cache: there, Chrome holds this request back while another Doory page waits for its own, up to 20 s, and nothing shows until it answers. */
  get: (signal?: AbortSignal) => http.get<AppConfig>('/config/', { signal, cache: 'no-store' }),
}
