import type { EditorEngine } from './engine/editor'

/**
 * The club's instance (CLUB_EXPORT_ENABLED) makes still graphics: motion, sound, speaker notes and the developer
 * preview stay out of sight, and files leave from the Export button only.
 */
export const stillsOnly = (editor: EditorEngine): boolean => !!editor.adapter.saveToClub
