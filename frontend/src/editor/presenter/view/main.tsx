/** Entry point of `presenter-view.html`, the page "Present with notes" opens in a second window. */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/plus-jakarta-sans'
import '@/styles/fonts.css'
import '@/styles/tokens.css'
import '@/styles/global.css'
import { initContrast } from '@/lib/contrast'
import { PresenterView } from './PresenterView'

initContrast()

const session = new URLSearchParams(location.search).get('session')

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <PresenterView session={session} />
  </StrictMode>,
)
