import { useSyncExternalStore } from 'react'

export interface SpreadViewState {
  spread: boolean
  firstPageSingle: boolean
}

const DEFAULT_STATE: SpreadViewState = { spread: false, firstPageSingle: false }
const PREFIX = 'doory-spread-view:'
const cache = new Map<string, SpreadViewState>()
const listeners = new Set<() => void>()

function read(designId: string): SpreadViewState {
  const hit = cache.get(designId)
  if (hit) return hit
  try {
    const raw = localStorage.getItem(PREFIX + designId)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SpreadViewState>
      const state: SpreadViewState = {
        spread: parsed.spread === true,
        firstPageSingle: parsed.firstPageSingle === true,
      }
      cache.set(designId, state)
      return state
    }
  } catch {
    // Private browsing or malformed storage falls back to stack mode.
  }
  cache.set(designId, DEFAULT_STATE)
  return DEFAULT_STATE
}

function write(designId: string, next: SpreadViewState): void {
  cache.set(designId, next)
  try {
    localStorage.setItem(PREFIX + designId, JSON.stringify(next))
  } catch {
    // Ignore quota / disabled storage.
  }
  for (const fn of listeners) fn()
}

export function setSpreadView(designId: string, patch: Partial<SpreadViewState>): void {
  const cur = read(designId)
  write(designId, { ...cur, ...patch })
}

export function useSpreadView(designId: string): SpreadViewState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => read(designId),
    () => DEFAULT_STATE,
  )
}
