import type { Size, SoloLook } from './compose'

/** How the pages are made; kept while going back to choose other photos. */
export interface SeriesChoice {
  /** The template, or null for photos alone. */
  template: string | null
  preset: string
  look: SoloLook
}

/** The club's Instagram sizes, carousel first. */
export const SIZES = ['instagram-carousel-3-4', 'instagram-portrait', 'instagram-post', 'instagram-story']
/** For a server whose sizes have none of them. */
export const CAROUSEL: Size & { id: string; name: string } = { id: SIZES[0], name: 'Carosello 3:4', width: 1080, height: 1440 }
/** What shows around a whole photo: the club's paper and ink, and white. */
export const SHEETS = [
  { name: 'bianco', color: '#ffffff' },
  { name: 'carta', color: '#f3f1ea' },
  { name: 'nero', color: '#262626' },
]

export const FIRST_CHOICE: SeriesChoice = { template: null, preset: SIZES[0], look: { fit: 'whole', background: SHEETS[0].color } }
