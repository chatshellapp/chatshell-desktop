/**
 * Keys the URLs of an eager `import.meta.glob` by file name without
 * extension, the icon names the shared core uses.
 */
export function urlsByFileStem(modules: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(modules).map(([path, url]) => [
      path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')),
      url,
    ])
  )
}
