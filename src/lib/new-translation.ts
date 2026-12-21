import { useTranslationStore } from '@/stores/translationStore'

/** DOM id of the translation input, focused when a new translation starts. */
export const TRANSLATION_INPUT_ID = 'translation-input'

/**
 * Blank editor for a new translation, like "New conversation": a translation
 * still running keeps going and stays listed in the sidebar.
 */
export function startNewTranslation() {
  useTranslationStore.getState().clear()
  requestAnimationFrame(() => document.getElementById(TRANSLATION_INPUT_ID)?.focus())
}
