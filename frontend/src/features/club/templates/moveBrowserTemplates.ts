import { clubTemplatesApi } from '@/lib/api'
import { readMyTemplates, removeMyTemplate } from '@/lib/myTemplates'

const moved = new Map<string, Promise<void>>()

/**
 * Templates used to live in one browser. The first time they are asked for after that, they go to the server as this
 * member's own. One that cannot go stays in the browser, on the My templates page.
 */
export function moveBrowserTemplates(owner: string): Promise<void> {
  const running = moved.get(owner)
  if (running) return running
  const run = (async () => {
    // Oldest first, so the newest ends up on top as before.
    for (const { id, title, document } of readMyTemplates(owner).reverse()) {
      try {
        await clubTemplatesApi.create({ title: title.slice(0, 200), is_private: true, document })
        removeMyTemplate(owner, id)
      } catch {
        // Kept in the browser: tried again the next time Doory is opened.
      }
    }
  })()
  moved.set(owner, run)
  return run
}
