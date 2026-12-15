import './panels'
import type { EditorEngine } from '../engine/editor'
import { panels } from '../panels/registry'
import type { EditorState } from '../store/editorStore'

const shown = (mode: string, video: object | null) =>
  panels.get('videos')?.requires?.({ editor: { adapter: { services: { video } } } as unknown as EditorEngine, state: { mode, readOnly: false } as unknown as EditorState })

describe('the Videos tool', () => {
  it('is in the rail of an account on a server that takes video', () => expect(shown('account', {})).toBe(true))
  it('is left out for an account on a server that takes no video', () => expect(shown('account', null)).toBe(false))
  it('stays for guests, who are asked to sign up', () => expect(shown('guest', null)).toBe(true))
})
