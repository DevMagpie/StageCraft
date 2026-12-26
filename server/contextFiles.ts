import type { BeatSlotState } from '../src/shared/types.ts';
import { normalizeContextPaths } from '../src/shared/contextPaths.ts';
import { readProjectContextFile } from './projectStore.ts';

export interface LoadedContextFile {
  name: string;
  content: string;
}

export interface LoadProjectContextResult {
  requested: string[];
  loaded: LoadedContextFile[];
  missing: string[];
}

export function buildBeatAutoContextFiles(
  slot: Pick<BeatSlotState, 'beat'>,
  prevSlot?: Pick<BeatSlotState, 'beat' | 'activeRun'> | null
): LoadedContextFile[] {
  const autoFiles: LoadedContextFile[] = [
    {
      name: `beat_${slot.beat.index}_spec.md`,
      content: `Beat ${slot.beat.index}: ${slot.beat.title}\nIntent: ${slot.beat.intent}\nCues: ${(slot.beat.cues ?? []).join(', ')}`,
    },
  ];
  if (prevSlot?.activeRun) {
    autoFiles.push({
      name: `prev_beat_${prevSlot.beat.index}.md`,
      content: prevSlot.activeRun.output.slice(-600),
    });
  }
  return autoFiles;
}

/**
 * Unified backend loader for user-attached context files across ALL AI endpoints
 * (/context-estimate, /ai-run, /ai-run/stream, /beats/:i/run, /beats/:i/run/stream).
 *
 * Flat filenames (e.g. "outline.md", "Outline.md") resolve project-root FIRST by default
 * so stage-local files with the same basename never shadow root files selected in the picker.
 */
export async function loadProjectContextFiles(params: {
  projectsDir: string;
  projectName: string;
  stagePath: string;
  refs: unknown;
  strict?: boolean;
  preferProjectRoot?: boolean;
  excludeNames?: Iterable<string>;
}): Promise<LoadProjectContextResult> {
  const requested = normalizeContextPaths(params.refs);
  if (requested.length === 0) {
    return { requested: [], loaded: [], missing: [] };
  }

  const excluded = new Set(params.excludeNames ?? []);
  const preferProjectRoot = params.preferProjectRoot ?? true;
  const loaded: LoadedContextFile[] = [];
  const missing: string[] = [];
  const loadedNames = new Set<string>();

  for (const key of requested) {
    if (excluded.has(key)) continue;
    try {
      const file = await readProjectContextFile(
        params.projectsDir,
        params.projectName,
        params.stagePath,
        key,
        { preferProjectRoot }
      );
      if (excluded.has(file.name) || loadedNames.has(file.name)) continue;
      loadedNames.add(file.name);
      loaded.push(file);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(
        `[context] Could not load context file "${key}" for project "${params.projectName}" at stage "${params.stagePath}": ${reason}`
      );
      if (params.strict) {
        throw new Error(`Failed to load attached context file "${key}": ${reason}`);
      }
      missing.push(key);
    }
  }

  return { requested, loaded, missing };
}

export function logContextDispatch(
  label: string,
  backendId: string,
  model: string,
  files: LoadedContextFile[]
): void {
  if (files.length === 0) {
    console.log(`[context] ${label} -> ${backendId}/${model}: 0 context files`);
    return;
  }
  const summary = files.map((f) => `${f.name} (${f.content.length} chars)`).join(', ');
  console.log(`[context] ${label} -> ${backendId}/${model}: ${files.length} file(s) [${summary}]`);
}
