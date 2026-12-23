import { ArrowLeft, ArrowRight, ChevronDown, ChevronLeft, ImageOff, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '@/features/dashboard/errorMessage'
import { presetParts } from '@/features/presets'
import { useCreateDesign } from '@/lib/api/hooks'
import { useSizePresets } from '@/lib/sizePresets'
import { useMounted } from '@/lib/useMounted'
import { Button, EmptyState, SegmentedControl, Skeleton, useMediaQuery, useToast } from '@/ui'
import { CAROUSEL, type SeriesChoice, SHEETS, SIZES } from './choice'
import { CAROUSEL_MAX, composeTemplate, type Series, seriesDocument, type SeriesPage, type SoloLook, soloPage } from './compose'
import { PagePicture } from './PagePicture'
import styles from './PhotoSeries.module.css'
import { Previews } from './previews'
import type { Photo } from './spots'
import { small, usePhotos } from './usePhotos'
import { type PhotoTemplate, usePhotoTemplates } from './useTemplates'

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What happened to the photos that don't match the template's places. */
function placement({ extra, dropped, empty, closing }: Series): string {
  const before = closing ? ', prima della chiusura' : ''
  return [
    'Le foto riempiono i riquadri del modello.',
    extra === 1 ? `Quella in più ha una pagina sua${before}.` : extra > 1 ? `Quelle in più hanno una pagina ciascuna${before}.` : '',
    dropped === 1 ? 'Una pagina del modello non serve e resta fuori.' : dropped > 1 ? `${dropped} pagine del modello non servono e restano fuori.` : '',
    empty > 0 ? `In copertina ${count(empty, 'riquadro resta vuoto', 'riquadri restano vuoti')}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** The series, and the first page each template would give. Kept between renders: a page that is the same object isn't drawn again. */
function useSeries(photos: Photo[], templates: PhotoTemplate[], template: PhotoTemplate | null, width: number, height: number, look: SoloLook) {
  const seriesWith = useCallback(
    (some: Photo[], from: PhotoTemplate | null): Series =>
      from && some.length > 0 ? composeTemplate(from.pages, some) : { pages: some.map((photo) => soloPage(photo, { width, height }, look)), extra: 0, dropped: 0, empty: 0, closing: false },
    [width, height, look],
  )
  const pictures = useMemo(() => photos.map(small), [photos])
  const series = useMemo(() => seriesWith(pictures, template), [seriesWith, pictures, template])
  const covers = useMemo(() => new Map([null, ...templates].map((one) => [one, seriesWith(pictures, one).pages.at(0)])), [seriesWith, pictures, templates])
  return { seriesWith, series, covers }
}

export function SeriesScreen({ ids, onChange, onBack, choice, setChoice }: { ids: string[]; onChange: (ids: string[]) => void; onBack: () => void; choice: SeriesChoice; setChoice: (choice: SeriesChoice) => void }) {
  const wide = useMediaQuery('(min-width: 60rem)')
  const navigate = useNavigate()
  const { toast } = useToast()
  const catalogue = useSizePresets()
  const createDesign = useCreateDesign()
  const { photos, loading, missing, failed, full, retry } = usePhotos(ids)
  const { templates, loading: readingTemplates } = usePhotoTemplates()
  const [selected, setSelected] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const here = useMounted()
  const [previews, setPreviews] = useState<Previews | null>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const made = new Previews()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- it holds pictures to release, so it lives as long as the effect
    setPreviews(made)
    return () => made.dispose()
  }, [])

  const sizes = SIZES.flatMap((id) => {
    const preset = catalogue.byId.get(id)
    return preset ? [{ id, name: presetParts(preset).name, width: preset.width, height: preset.height }] : []
  })
  const size = sizes.find(({ id }) => id === choice.preset) ?? sizes[0] ?? CAROUSEL
  const template = templates.find((one) => one.template.id === choice.template) ?? null

  const { seriesWith, series, covers } = useSeries(photos, templates, template, size.width, size.height, choice.look)
  const { pages } = series

  const at = Math.max(0, photos.findIndex(({ id }) => id === selected))
  const current = photos[at]?.id
  const total = pages.length + loading

  // The photo just moved may have gone to a page out of sight.
  const order = ids.join()
  const seen = useRef(order)
  useEffect(() => {
    if (seen.current === order) return
    seen.current = order
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: calm ? 'auto' : 'smooth' })
  }, [order])

  function move(id: string, to: string): void {
    const next = ids.filter((one) => one !== id)
    next.splice(ids.indexOf(to), 0, id)
    setSelected(id)
    onChange(next)
  }

  function remove(id: string): void {
    setSelected(photos[at + 1]?.id ?? photos[at - 1]?.id ?? null)
    onChange(ids.filter((one) => one !== id))
  }

  async function create(): Promise<void> {
    setCreating(true)
    try {
      const { document, title, preset } = template
        ? { document: seriesDocument(seriesWith(photos, template).pages, { unit: template.document.unit, meta: template.document.meta }), title: template.template.title, preset: template.template.preset }
        : { document: seriesDocument(seriesWith(photos, null).pages, { unit: 'px', meta: { presetId: size.id } }), title: `${size.name}, ${new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}`, preset: size.id }
      const { width, height } = document
      const design = await createDesign.mutateAsync({ title, width, height, preset, document })
      if (here.current) navigate(`/design/${design.id}`)
    } catch (error) {
      toast({ title: 'Il progetto non è stato creato', description: errorMessage(error), variant: 'error' })
      setCreating(false)
    }
  }

  const heading = loading > 0 && pages.length === 0 ? 'Preparo le pagine' : total === 0 ? 'Nessuna pagina' : count(total, 'pagina pronta', 'pagine pronte')

  const notices = (
    <>
      {missing > 0 ? (
        <Notice icon={<ImageOff size={22} />} title={count(missing, 'foto resta fuori', 'foto restano fuori')}>
          Personali o tolte dall’archivio: in Doory arrivano solo le foto dei Frame
        </Notice>
      ) : null}
      {failed.length > 0 ? (
        <Notice icon={<TriangleAlert size={22} />} bad title={failed.length === 1 ? `La foto ${failed[0] + 1} non è arrivata` : `${failed.length} foto non sono arrivate`} action={<Button variant="secondary" onClick={retry}>Riprova</Button>}>
          {full ? 'Il tuo spazio è pieno: togli qualcosa da «File caricati»' : photos.length === 0 ? 'Controlla la connessione' : photos.length === 1 ? 'L’altra è già in Doory' : `Le altre ${photos.length} sono già in Doory`}
        </Notice>
      ) : null}
      {pages.length > CAROUSEL_MAX ? (
        <Notice icon={<TriangleAlert size={22} />} title={`${pages.length} pagine, Instagram ne prende ${CAROUSEL_MAX}`}>
          Togline {pages.length - CAROUSEL_MAX}, oppure crea lo stesso
        </Notice>
      ) : null}
    </>
  )

  const actions = current ? (
    <div className={styles.actions} role="group" aria-label="Foto scelta">
      <span aria-live="polite">
        Foto {at + 1} di {photos.length}
      </span>
      <button type="button" disabled={at === 0} onClick={() => move(current, photos[at - 1].id)}>
        <ArrowLeft size={18} aria-hidden="true" /> Prima
      </button>
      <button type="button" disabled={at === photos.length - 1} onClick={() => move(current, photos[at + 1].id)}>
        <ArrowRight size={18} aria-hidden="true" /> Dopo
      </button>
      <button type="button" aria-label="Togli la foto" onClick={() => remove(current)}>
        <Trash2 size={18} aria-hidden="true" />
      </button>
    </div>
  ) : null

  const sheet = (page: SeriesPage, index: number) => (
    <li key={index} className={styles.page} style={{ '--aspect': page.size.width / page.size.height } as React.CSSProperties}>
      <div className={styles.sheet}>
        <PagePicture page={page.page} size={page.size} previews={previews} />
        {page.photos.map(({ photo, frame }) => (
          <button
            key={photo.id}
            type="button"
            className={styles.spot}
            aria-pressed={photo.id === current}
            aria-label={`Foto ${photos.findIndex(({ id }) => id === photo.id) + 1}, pagina ${index + 1}`}
            data-over={(over === photo.id && dragged !== photo.id) || undefined}
            style={{
              left: `${((frame.cx - frame.width / 2) / page.size.width) * 100}%`,
              top: `${((frame.cy - frame.height / 2) / page.size.height) * 100}%`,
              width: `${(frame.width / page.size.width) * 100}%`,
              height: `${(frame.height / page.size.height) * 100}%`,
              rotate: `${frame.angle}deg`,
            }}
            draggable={wide}
            onClick={() => setSelected(photo.id)}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', photo.id) // Firefox starts no drag without data
              setDragged(photo.id)
            }}
            onDragOver={(event) => {
              if (!dragged) return
              event.preventDefault()
              setOver(photo.id)
            }}
            onDragLeave={() => setOver(null)}
            onDragEnd={() => {
              setDragged(null)
              setOver(null)
            }}
            onDrop={(event) => {
              event.preventDefault()
              if (dragged && dragged !== photo.id) move(dragged, photo.id)
              setDragged(null)
              setOver(null)
            }}
          />
        ))}
      </div>
      <span>{index + 1}</span>
    </li>
  )

  const strip = (
    <ul ref={list} className={wide ? styles.grid : styles.strip} aria-label="Pagine">
      {pages.map(sheet)}
      {Array.from({ length: loading }, (_, i) => (
        <li key={`wait-${i}`} className={styles.page} style={{ '--aspect': size.width / size.height } as React.CSSProperties}>
          <Skeleton className={styles.sheet} height="auto" radius="0" />
          <span>{pages.length + i + 1}</span>
        </li>
      ))}
      <li className={styles.page} style={{ '--aspect': pages[0] ? pages[0].size.width / pages[0].size.height : size.width / size.height } as React.CSSProperties}>
        <button type="button" className={styles.add} disabled={creating} onClick={onBack}>
          <Plus size={24} aria-hidden="true" />
          Aggiungi foto
        </button>
      </li>
    </ul>
  )

  const models = (
    <section className={styles.models}>
      <h2 id="modello">Modello</h2>
      <div role="group" aria-labelledby="modello">
        <Model name="Solo foto" on={template === null} onPick={() => setChoice({ ...choice, template: null })} page={covers.get(null)} previews={previews} />
        {templates.map((one) => (
          <Model
            key={one.template.id}
            name={one.template.title}
            on={one === template}
            onPick={() => setChoice({ ...choice, template: one.template.id })}
            page={covers.get(one)}
            previews={previews}
          />
        ))}
        {readingTemplates ? <Skeleton width={124} height={132} radius="var(--radius-md)" /> : null}
      </div>
    </section>
  )

  const format = template ? null : (
    <label className={styles.format}>
      <select aria-label="Formato" value={size.id} onChange={(event) => setChoice({ ...choice, preset: event.target.value })}>
        {(sizes.length > 0 ? sizes : [CAROUSEL]).map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </label>
  )

  const look = template ? (
    <p className={styles.sentence}>{placement(series)}</p>
  ) : (
    <div className={styles.look}>
      <SegmentedControl
        label="Come sta la foto"
        className={styles.fit}
        value={choice.look.fit}
        onChange={(fit) => setChoice({ ...choice, look: { ...choice.look, fit } })}
        options={[
          { value: 'whole', label: 'Foto intera' },
          { value: 'fill', label: 'Riempie' },
        ]}
      />
      {choice.look.fit === 'whole' ? (
        <div role="radiogroup" aria-label="Sfondo" className={styles.sheets}>
          {SHEETS.map(({ name, color }) => (
            <label key={name}>
              <input type="radio" name="sfondo" aria-label={`Sfondo ${name}`} checked={choice.look.background === color} onChange={() => setChoice({ ...choice, look: { ...choice.look, background: color } })} />
              <span style={{ background: color }} />
            </label>
          ))}
        </div>
      ) : null}
    </div>
  )

  const done = ids.length - loading
  const foot = (
    <footer className={styles.foot}>
      <Button
        className={styles.main}
        data-working={loading > 0 || undefined}
        style={{ '--done': `${(done / Math.max(1, ids.length)) * 100}%` } as React.CSSProperties}
        disabled={loading > 0 || photos.length === 0}
        loading={creating}
        onClick={() => void create()}
      >
        {loading > 0 ? `Prendo la foto ${Math.min(ids.length, done + 1)} di ${ids.length}` : pages.length === 1 ? 'Crea il progetto' : 'Crea il carosello'}
      </Button>
      <p>Testi e ritagli si cambiano dopo, nell’editor</p>
    </footer>
  )

  const back = (
    <button type="button" className={wide ? styles.back : styles.icon} aria-label="Torna alle foto" disabled={creating} onClick={onBack}>
      <ChevronLeft size={wide ? 18 : 24} aria-hidden="true" />
      {wide ? 'Torna alle foto' : null}
    </button>
  )

  const nothing =
    photos.length === 0 && loading === 0 && failed.length === 0 ? (
      <EmptyState title="Nessuna di queste foto può entrare in Doory" description="Sono personali, oppure non sono più nell’archivio." action={<Button onClick={onBack}>Scegli altre foto</Button>} />
    ) : null

  if (wide) {
    return (
      <div className={styles.wide}>
        <aside className={styles.side}>
          <div>
            {back}
            <h1>Dalle foto al carosello</h1>
            {models}
            {format}
            {look}
          </div>
          {foot}
        </aside>
        <main>
          {notices}
          <div className={styles.bar}>
            <h2>{heading}</h2>
            {photos.length > 1 ? <p>Trascina una foto per spostarla</p> : null}
            {actions}
          </div>
          {nothing ?? strip}
        </main>
      </div>
    )
  }
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        {back}
        <h1 className={styles.title}>{heading}</h1>
        {format}
      </header>
      {notices}
      {nothing ? (
        <div className={styles.body}>{nothing}</div>
      ) : (
        <div className={styles.body}>
          {strip}
          {actions}
          {models}
          {look}
        </div>
      )}
      {foot}
    </div>
  )
}

function Notice({ icon, title, children, action, bad }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode; bad?: boolean }) {
  return (
    <div className={styles.notice} role={bad ? 'alert' : 'status'} data-bad={bad || undefined}>
      <span aria-hidden="true">{icon}</span>
      <p>
        <strong>{title}</strong>
        <small>{children}</small>
      </p>
      {action}
    </div>
  )
}

function Model({ name, on, onPick, page, previews }: { name: string; on: boolean; onPick: () => void; page?: SeriesPage; previews: Previews | null }) {
  return (
    <button type="button" className={styles.model} aria-pressed={on} onClick={onPick} title={name}>
      <span className={styles.mini} style={page ? { aspectRatio: page.size.width / page.size.height } : undefined}>
        {page ? <PagePicture page={page.page} size={page.size} previews={previews} /> : null}
      </span>
      <span>{name}</span>
    </button>
  )
}
