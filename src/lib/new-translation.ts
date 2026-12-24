import { useTranslationStore } from '@/stores/translationStore'

/** DOM id of the translation input, focused when a new translation starts. */
export const TRANSLATION_INPUT_ID = 'translation-input'

/**
 * Opens the new translation with its unsent draft, like "New conversation": a
 * translation still running keeps going and stays listed in the sidebar.
 */
export function startNewTranslation() {
  useTranslationStore.getState().startNewTranslation()
  requestAnimationFrame(() => document.getElementById(TRANSLATION_INPUT_ID)?.focus())
}
