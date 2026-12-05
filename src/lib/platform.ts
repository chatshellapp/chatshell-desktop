// Host platform checks for platform-specific copy.

/** The app runs on Windows (WebView2), where the bash tool runs PowerShell. */
export const IS_WINDOWS =
  typeof navigator !== 'undefined' && /Win/.test(navigator.platform || navigator.userAgent)
