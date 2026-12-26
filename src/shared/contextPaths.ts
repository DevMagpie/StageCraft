const SYNTHETIC_BEAT_CONTEXT_RE = /^(?:beat_\d+_spec\.md|prev_beat_\d+\.md)$/;

/**
 * Normalizes a list of context file paths by trimming whitespace, dropping non-strings
 * or empties, and deduplicating while preserving original order.
 */
export function normalizeContextPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Returns true for synthetic per-beat context attachments injected automatically
 * by the beat-by-beat prose endpoints.
 */
export function isSyntheticBeatContextName(name: string): boolean {
  return SYNTHETIC_BEAT_CONTEXT_RE.test(name.trim());
}

/**
 * Maps saved context file references against currently available project context paths.
 * Exact relative paths always win (case-sensitive). Legacy flat filenames saved from
 * earlier versions (e.g. "notes.md" saved inside "St_0/0") fall back to "${stagePath}/${ref}"
 * only when no exact match exists in availablePaths.
 */
export function resolveAvailableContextPaths(
  refs: readonly string[],
  availablePaths: readonly string[],
  stagePath: string
): string[] {
  const normalized = normalizeContextPaths(refs);
  if (normalized.length === 0) return [];
  const availableSet = new Set(availablePaths);
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const ref of normalized) {
    let candidate: string | null = null;
    if (availableSet.has(ref)) {
      candidate = ref;
    } else if (!ref.includes('/') && stagePath) {
      const stageScoped = `${stagePath}/${ref}`;
      if (availableSet.has(stageScoped)) {
        candidate = stageScoped;
      }
    }
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      resolved.push(candidate);
    }
  }
  return resolved;
}

/**
 * Extracts user-attached context paths from a saved beat run, stripping synthetic
 * per-beat files (beat_<n>_spec.md and prev_beat_<n>.md) before resolving against
 * available project context files.
 */
export function extractUserContextPaths(
  refs: readonly string[],
  availablePaths: readonly string[],
  stagePath: string
): string[] {
  const userRefs = normalizeContextPaths(refs).filter((ref) => !isSyntheticBeatContextName(ref));
  return resolveAvailableContextPaths(userRefs, availablePaths, stagePath);
}
