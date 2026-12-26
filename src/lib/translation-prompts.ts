// The translation prompts, written once in the core
// (`chatshell_agent_core::translation`) and shared with iOS and Android.

import { invoke } from '@tauri-apps/api/core'

/** The translation system prompt; `formatMarkdown` adds the rules that turn
 * list- and table-like text into standard Markdown. */
export function translationSystemPrompt(
  source: string,
  target: string,
  formatMarkdown: boolean
): Promise<string> {
  return invoke<string>('translation_system_prompt', { source, target, formatMarkdown })
}

/** The system prompt and title of the conversation "Continue in chat" opens. */
export interface TranslationContinuation {
  systemPrompt: string
  title: string
}

/** The continued conversation for a translation of `input`. */
export function translationContinuation(
  source: string,
  target: string,
  input: string
): Promise<TranslationContinuation> {
  return invoke<TranslationContinuation>('translation_continuation', { source, target, input })
}
