import { useEffect, useState } from 'react'
import type { EditorServices } from '@/types/adapter'

/** Answers kept per service, so reopening a drawer does not start on another tab first. */
const known = new WeakMap<object, string | null>()

/** The name of the self-hosted photo library when it is the server's only stock source, else null. */
export function useLibraryLabel(stock: EditorServices['stock']): string | null {
  const [label, setLabel] = useState<string | null>(() => (stock ? (known.get(stock) ?? null) : null))
  useEffect(() => {
    if (!stock || known.has(stock)) return
    let live = true
    stock.providers().then(
      ({ providers }) => {
        const found = providers.length === 1 && providers[0].name === 'library' ? providers[0].label : null
        known.set(stock, found)
        if (live) setLabel(found)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [stock])
  return label
}
