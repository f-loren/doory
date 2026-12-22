import { useEffect, useRef, useState } from 'react'
import type { DoryDocument } from '@/types/document'
import type { EditorEngine } from '../../engine/editor'
import { type RunExportInput, runExport } from '../../engine/export/exporter'
import type { ExportFile } from '../../engine/export/registry'

/** Wait for the settings to settle before drawing every page again. */
const SETTLE = 400

export type PreparedRequest = Pick<RunExportInput, 'formatId' | 'pages' | 'options' | 'filenames'>

export interface Prepared {
  /** The files, one per page; null while they are being made. */
  files: ExportFile[] | null
  notes: string[]
  /** How far the work is, 0 to 1. */
  fraction: number
  error: unknown
}

const NOTHING: Prepared = { files: null, notes: [], fraction: 0, error: null }

/**
 * Makes the files of an export ahead of the tap that shares them: a browser opens its share sheet only within seconds
 * of a tap. `request` is a `PreparedRequest` as JSON (null: nothing to make); a new one, or a change of the design,
 * starts over. `held`: something else is being made; this stops, and goes on after it unless the files are there.
 */
export function usePrepared(engine: EditorEngine, doc: DoryDocument, request: string | null, held: boolean): Prepared & { retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Prepared & { doc: DoryDocument | null; request: string | null; attempt: number }>({ ...NOTHING, doc: null, request: null, attempt: 0 })

  /** What the files at hand were made for. */
  const made = useRef<{ doc: DoryDocument; request: string; attempt: number } | null>(null)

  useEffect(() => {
    if (request === null || held) return undefined
    if (made.current?.doc === doc && made.current.request === request && made.current.attempt === attempt) return undefined
    const controller = new AbortController()
    const { signal } = controller
    const notes: string[] = []
    const show = (next: Partial<Prepared>): void => {
      if (!signal.aborted) setState({ ...NOTHING, ...next, doc, request, attempt })
    }
    const timer = setTimeout(() => {
      runExport(engine, { ...(JSON.parse(request) as PreparedRequest), bundle: false, signal, onProgress: (fraction) => show({ fraction }), onNote: (note) => notes.push(note) }).then(
        (files) => {
          if (!signal.aborted) made.current = { doc, request, attempt }
          show({ files, notes, fraction: 1 })
        },
        (error: unknown) => show({ error }),
      )
    }, SETTLE)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [engine, doc, request, attempt, held])

  // What was made for other settings is not what the button promises.
  const current = state.doc === doc && state.request === request && state.attempt === attempt ? state : NOTHING
  return { files: current.files, notes: current.notes, fraction: current.fraction, error: current.error, retry: () => setAttempt((n) => n + 1) }
}
