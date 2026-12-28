/** Puts a post right of the one it was opened from. One that is open already stays where it is. */
export function withTab(tabs: string[], path: string, from: string | null): string[] {
  if (tabs.includes(path)) return tabs;
  const index = from === null ? -1 : tabs.indexOf(from);
  return index < 0 ? [...tabs, path] : tabs.toSpliced(index + 1, 0, path);
}

/** The tab to show once `path` is closed: the one to the right, or else to the left. */
export function neighbour(tabs: string[], path: string): string | null {
  const index = tabs.indexOf(path);
  return tabs[index + 1] ?? tabs[index - 1] ?? null;
}

/** The tab `step` places further, going round at the ends. */
export function stepTab(tabs: string[], path: string | null, step: 1 | -1): string | null {
  if (!tabs.length) return null;
  const index = path === null ? -1 : tabs.indexOf(path);
  if (index < 0) return tabs.at(step > 0 ? 0 : -1)!;
  return tabs[(index + step + tabs.length) % tabs.length]!;
}
