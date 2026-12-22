import type { ExportFile } from '../../engine/export/registry'

/** Chrome refuses more files than this in one share, and `canShare` doesn't say so (Chromium: kMaxSharedFileCount). */
export const CHROME_SHARE_LIMIT = 10

/** The most files one share takes here, as far as it is known before trying: only Chromium has `userAgentData`. */
export const shareLimit = (): number => ('userAgentData' in navigator ? CHROME_SHARE_LIMIT : Infinity)

const asFiles = (files: readonly ExportFile[]): File[] => files.map((f) => new File([f.blob], f.filename, { type: f.blob.type }))

/** Whether this browser hands files to other apps; with `files`, whether it takes those. */
export function canShare(files: readonly ExportFile[] | null): boolean {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
  return !files?.length || navigator.canShare({ files: asFiles(files) })
}

/** Opens the phone's share sheet. Must run straight from a tap, so the files are ready before it. False: the person closed it. */
export async function shareFiles(files: readonly ExportFile[]): Promise<boolean> {
  try {
    await navigator.share({ files: asFiles(files) })
    return true
  } catch (err) {
    // InvalidStateError: a sheet is already open (a second tap).
    if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'InvalidStateError')) return false
    throw err
  }
}
