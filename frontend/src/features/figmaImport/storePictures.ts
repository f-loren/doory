import type { AssetManager } from '@/editor/engine/assets'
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
