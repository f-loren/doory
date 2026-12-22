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
  const move = async () => {
    // Oldest first, so the newest ends up on top as before.
    for (const { id, title, document } of readMyTemplates(owner).reverse()) {
      try {
        await clubTemplatesApi.create({ title: title.slice(0, 200), is_private: true, document })
        removeMyTemplate(owner, id)
      } catch {
        // Kept in the browser: tried again the next time Doory is opened.
      }
    }
  }
  // Two tabs opened together must not send the same templates twice: the second leaves it to the first.
  const run = Promise.resolve(navigator.locks ? navigator.locks.request('doory-move-templates', { ifAvailable: true }, (lock) => (lock ? move() : undefined)) : move())
  moved.set(owner, run)
  return run
}
