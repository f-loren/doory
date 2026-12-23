import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { PageLoader } from '@/app/PageLoader'
import { useClub } from '@/features/club/templates/useClubTemplates'
import { FIRST_CHOICE } from '@/features/photoSeries/choice'
import { PhotoPicker } from '@/features/photoSeries/PhotoPicker'
import { SeriesScreen } from '@/features/photoSeries/SeriesScreen'
import { photoIds, useClubLibrary } from '@/features/photoSeries/usePhotos'
import { usePageMeta } from '@/lib/usePageMeta'
import { Button, EmptyState, LinkButton } from '@/ui'

/**
 * `/dalle-foto`: from the club's photos to the pages of a carousel. `?foto=12,15,18` shows the pages at once: that is how the
 * club's Home hands over the photos chosen there. Nothing is made until the button is pressed, so a reload is harmless.
 */
export default function PhotoSeriesPage() {
  usePageMeta({ title: 'Dalle foto al carosello', noindex: true })
  const club = useClub()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const inAddress = params.get('foto')
  const [ids, setIds] = useState(() => photoIds(inAddress))
  // Back and Forward change the address alone.
  const [seen, setSeen] = useState(inAddress)
  if (seen !== inAddress) {
    setSeen(inAddress)
    if (inAddress !== null) setIds(photoIds(inAddress))
  }
  const [choice, setChoice] = useState(FIRST_CHOICE)
  const library = useClubLibrary()

  if (!club) return <Navigate to="/dashboard" replace />
  if (library.isPending) return <PageLoader />
  if (library.isError) return <EmptyState role="alert" title="Le foto del club non arrivano" description="Controlla la connessione e riprova." action={<Button onClick={() => void library.refetch()}>Riprova</Button>} />
  if (!library.data) {
    return <EmptyState title="Le foto del club non sono collegate a Doory" description="Le collega chi cura il server." action={<LinkButton to="/dashboard">Torna a Doory</LinkButton>} />
  }

  if (inAddress === null || ids.length === 0) {
    return <PhotoPicker chosen={ids} onChange={setIds} withTemplate={choice.template !== null} onDone={() => navigate({ search: `?foto=${ids.join(',')}` })} />
  }
  return (
    <SeriesScreen
      ids={ids}
      // The address follows, so reloading keeps the photos and their order.
      onChange={(next) => {
        setIds(next)
        setParams(next.length > 0 ? { foto: next.join(',') } : {}, { replace: true })
      }}
      onBack={() => navigate('/dalle-foto', { replace: true })}
      choice={choice}
      setChoice={setChoice}
    />
  )
}
