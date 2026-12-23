import { Check } from 'lucide-react'
import { type CSSProperties, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { PagePicture } from '@/features/photoSeries/PagePicture'
import { type Story, toStory } from '@/features/photoSeries/story'
import { useCreateDesign } from '@/lib/api/hooks'
import { useSizePresets } from '@/lib/sizePresets'
import { useMounted } from '@/lib/useMounted'
import { hasUnsavedChanges } from '@/lib/useUnsavedGuard'
import { useMediaQuery } from '@/ui/hooks'
import type { DocPage } from '@/types/document'
import { useEditor } from '../context'
import { assertSaveable } from '../engine/assets'
import { PageSnapshots } from '../engine/snapshots'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import styles from './StoryDialog.module.css'

const PRESET = 'instagram-story'
/** The longest title the server takes. */
const TITLE_MAX = 200
const SUFFIX = ', storie'

/** “Crea anche come Storia” (the club's instance only): the chosen pages become a design of their own, one story each. */
export function StoryDialog() {
  const editor = useEditor()
  const navigate = useNavigate()
  const create = useCreateDesign()
  const preset = useSizePresets().byId.get(PRESET)
  const story: Story = { width: preset?.width ?? 1080, height: preset?.height ?? 1920, presetId: PRESET, safeZone: preset?.safeZone ?? null }
  const { top = 0, bottom = 0 } = story.safeZone ?? {}
  const phone = useMediaQuery('(max-width: 640px), (pointer: coarse) and (max-height: 500px)')
  const [doc] = useState(() => editor.getDocument())
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(doc.pages.length === 1 ? [doc.pages[0].id] : []))
  const [pages, setPages] = useState<DocPage[]>([])
  const [pictures, setPictures] = useState<PageSnapshots | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const here = useMounted()

  useEffect(() => {
    // Not the editor's own pictures: it keeps few per page, and these would push out those on screen.
    const made = new PageSnapshots(() => editor.loadContext)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- it holds pictures to release, so it lives as long as the effect
    setPictures(made)
    return () => made.dispose()
  }, [editor])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the pictures are kept by page object, so the pages must stay the same ones
    setPages(toStory(doc, new Set(doc.pages.map(({ id }) => id)), { width: story.width, height: story.height, presetId: PRESET, safeZone: { top, bottom } }).pages)
  }, [doc, story.width, story.height, top, bottom])

  const order = pages.filter(({ id }) => chosen.has(id)).map(({ id }) => id)
  const n = order.length

  function toggle(id: string): void {
    const next = new Set(chosen)
    if (!next.delete(id)) next.add(id)
    setChosen(next)
  }

  async function make(): Promise<void> {
    setBusy(true)
    setError('')
    try {
      const document = await editor.assets.persistInline(toStory(doc, chosen, story))
      assertSaveable(document)
      await editor.persistence.saveNow()
      if (hasUnsavedChanges(editor.state.save)) {
        setError('Le ultime modifiche di questo progetto non sono ancora salvate. Riprova fra poco.')
        setBusy(false)
        return
      }
      const title = editor.state.title.slice(0, TITLE_MAX - SUFFIX.length) + SUFFIX
      const design = await create.mutateAsync({ title, width: story.width, height: story.height, preset: PRESET, document })
      if (!here.current) return
      editor.closeDialog()
      navigate(`/design/${design.id}`)
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="Crea anche come Storia"
      description="Tocca le pagine che vuoi anche nelle storie. Questo progetto resta com’è."
      width={760}
      sheet={phone}
      onClose={() => !busy && editor.closeDialog()}
      footer={
        <div className={styles.foot}>
          {error ? (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          ) : null}
          <Button variant="primary" className={styles.main} disabled={n === 0 || busy} onClick={() => void make()}>
            {busy ? 'Creo le storie…' : n === 0 ? 'Crea le storie' : n === 1 ? 'Crea 1 storia' : `Crea ${n} storie`}
          </Button>
          <p>
            Un progetto nuovo, {story.width} × {story.height}
          </p>
        </div>
      }
    >
      <ul className={styles.tiles}>
        {pages.map((page, index) => {
          const at = order.indexOf(page.id)
          return (
            <li key={page.id}>
              <button
                type="button"
                className={styles.tile}
                style={{ aspectRatio: story.width / story.height, '--top': `${top * 100}%`, '--bottom': `${bottom * 100}%` } as CSSProperties}
                aria-pressed={at >= 0}
                aria-label={`Pagina ${index + 1}`}
                disabled={busy}
                onClick={() => toggle(page.id)}
              >
                <PagePicture page={page} size={story} previews={pictures} />
                {top > 0 ? <span className={styles.name}>frame_club</span> : null}
                {bottom > 0 ? <span className={styles.reply}>Invia messaggio</span> : null}
                {at >= 0 ? (
                  <span className={styles.number}>
                    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                    {at + 1}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
      {story.safeZone ? <p className={styles.note}>In grigio c’è ciò che Instagram copre con il nome e la risposta.</p> : null}
    </Dialog>
  )
}
