import { type AssetManager, MAX_UPLOAD_BYTES, UploadError } from '@/editor/engine/assets'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { msg } from '@/i18n/catalog'
import { isApiError } from '@/lib/api'
import type { DoryDocument } from '@/types/document'

/** The server takes 60 files a minute: with more pictures than that the rest go up a minute later, and so on. */
const MAX_WAITS = 30
const WAIT_SECONDS = 20

const wait = (seconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, seconds * 1000))

/** Uploads the pictures inside `document`, waiting whenever the server asks to slow down. */
export async function storePictures(assets: AssetManager, document: DoryDocument): Promise<DoryDocument> {
  for (let waits = 0; ; waits++) {
    try {
      // The pictures already uploaded are remembered, so another round only sends the rest.
      return await assets.persistInline(document)
    } catch (error) {
      if (!isApiError(error) || !error.isRateLimited || waits >= MAX_WAITS) throw error
      await wait(error.retryAfter ?? WAIT_SECONDS)
    }
  }
}

/** Why the pictures or the pages could not be stored, in words. */
export function storingProblem(error: unknown): string {
  // Of what a picture is checked for before it goes up, only its size can still be wrong here.
  return error instanceof UploadError ? msg('One of the pictures is larger than {limit} MB. Make it smaller in Figma, export again and choose the new file.', { limit: MAX_UPLOAD_BYTES / 1024 ** 2 }) : errorMessage(error)
}
