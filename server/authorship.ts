import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type {
  AuthorshipFileKind,
  AuthorshipOrigin,
  FileAuthorshipRecord,
  ProjectAuthorshipManifest,
  ProjectAuthorshipSummary,
  SavedRunRecord,
} from '../src/shared/types.ts';
import { assertPathInside, ITERATION_DIR_RE, validateProjectName } from './pathSafety.ts';

export const AUTHORSHIP_SIDECAR_FILE = 'authorship.yaml';
const AUTHORSHIP_VERSION = 1;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildWordFrequency(text: string): Map<string, number> {
  const freq = new Map<string, number>();
  const trimmed = text.trim();
  if (!trimmed) return freq;
  for (const raw of trimmed.split(/\s+/)) {
    const token = raw.toLowerCase();
    freq.set(token, (freq.get(token) ?? 0) + 1);
  }
  return freq;
}

/**
 * Counts how many words from `nextText` already existed in `prevText`
 * using O(n) multiset overlap (safe for large manuscripts without O(n^2) diff cost).
 */
export function countRetainedWords(prevText: string, nextText: string): number {
  if (!prevText.trim() || !nextText.trim()) return 0;
  const prevFreq = buildWordFrequency(prevText);
  let retained = 0;
  for (const raw of nextText.trim().split(/\s+/)) {
    const token = raw.toLowerCase();
    const available = prevFreq.get(token) ?? 0;
    if (available > 0) {
      retained += 1;
      prevFreq.set(token, available - 1);
    }
  }
  return retained;
}

export function classifyOrigin(humanWords: number, aiWords: number): AuthorshipOrigin {
  if (humanWords > 0 && aiWords > 0) return 'mixed';
  if (aiWords > 0) return 'ai';
  return 'human';
}

export function computePercentages(
  humanWords: number,
  aiWords: number
): { totalWords: number; humanPercent: number; aiPercent: number } {
  const safeHuman = Math.max(0, Math.round(humanWords));
  const safeAi = Math.max(0, Math.round(aiWords));
  const totalWords = safeHuman + safeAi;
  if (totalWords === 0) {
    return { totalWords: 0, humanPercent: 100, aiPercent: 0 };
  }
  const humanPercent = Math.round((safeHuman / totalWords) * 100);
  return {
    totalWords,
    humanPercent,
    aiPercent: 100 - humanPercent,
  };
}

export function buildFileRecord(params: {
  humanWords: number;
  aiWords: number;
  lastEditedBy: 'human' | 'ai';
  fileKind: AuthorshipFileKind;
  updatedAt?: string;
  model?: string;
  excludedFromTotals?: boolean;
  derived?: boolean;
}): FileAuthorshipRecord {
  const humanWords = Math.max(0, Math.round(params.humanWords));
  const aiWords = Math.max(0, Math.round(params.aiWords));
  const { totalWords, humanPercent, aiPercent } = computePercentages(humanWords, aiWords);
  const record: FileAuthorshipRecord = {
    humanWords,
    aiWords,
    totalWords,
    humanPercent,
    aiPercent,
    origin: classifyOrigin(humanWords, aiWords),
    lastEditedBy: params.lastEditedBy,
    fileKind: params.fileKind,
    updatedAt: params.updatedAt ?? new Date().toISOString(),
  };
  if (params.model) record.model = params.model;
  if (params.excludedFromTotals) record.excludedFromTotals = true;
  if (params.derived) record.derived = true;
  return record;
}

/**
 * Pure attribution transition when a file's contents are updated by a human or AI.
 * Retained words inherit the previous human/AI ratio; newly added words go to `editor`.
 */
export function computeUpdatedFileAttribution(params: {
  previousRecord?: FileAuthorshipRecord;
  previousText: string;
  nextText: string;
  editor: 'human' | 'ai';
  fileKind: AuthorshipFileKind;
  replaceAll?: boolean;
  model?: string;
  excludedFromTotals?: boolean;
  derived?: boolean;
}): FileAuthorshipRecord {
  const nextTotal = countWords(params.nextText);

  if (nextTotal === 0) {
    return buildFileRecord({
      humanWords: 0,
      aiWords: 0,
      lastEditedBy: params.editor,
      fileKind: params.fileKind,
      model: params.model,
      excludedFromTotals: params.excludedFromTotals,
      derived: params.derived,
    });
  }

  if (params.replaceAll || !params.previousRecord || params.previousRecord.totalWords === 0) {
    return buildFileRecord({
      humanWords: params.editor === 'human' ? nextTotal : 0,
      aiWords: params.editor === 'ai' ? nextTotal : 0,
      lastEditedBy: params.editor,
      fileKind: params.fileKind,
      model: params.model ?? params.previousRecord?.model,
      excludedFromTotals: params.excludedFromTotals,
      derived: params.derived,
    });
  }

  const prev = params.previousRecord;
  const retained = Math.min(nextTotal, countRetainedWords(params.previousText, params.nextText));
  const added = Math.max(0, nextTotal - retained);
  const prevHumanRatio = prev.totalWords > 0 ? prev.humanWords / prev.totalWords : 1;

  const keptHuman = Math.round(retained * prevHumanRatio);
  const keptAi = retained - keptHuman;

  const humanWords = keptHuman + (params.editor === 'human' ? added : 0);
  const aiWords = keptAi + (params.editor === 'ai' ? added : 0);

  return buildFileRecord({
    humanWords,
    aiWords,
    lastEditedBy: params.editor,
    fileKind: params.fileKind,
    model: params.model ?? prev.model,
    excludedFromTotals: params.excludedFromTotals,
    derived: params.derived,
  });
}

export function summarizeProjectAuthorship(
  files: Record<string, FileAuthorshipRecord>
): ProjectAuthorshipSummary {
  let humanWords = 0;
  let aiWords = 0;
  let trackedFiles = 0;
  let humanOnlyFiles = 0;
  let aiOnlyFiles = 0;
  let mixedFiles = 0;
  let excludedRejectedAiWords = 0;

  for (const record of Object.values(files)) {
    if (record.excludedFromTotals) {
      excludedRejectedAiWords += record.aiWords;
      continue;
    }
    if (record.derived) {
      continue;
    }
    trackedFiles += 1;
    humanWords += record.humanWords;
    aiWords += record.aiWords;

    if (record.origin === 'human') humanOnlyFiles += 1;
    else if (record.origin === 'ai') aiOnlyFiles += 1;
    else mixedFiles += 1;
  }

  const { totalWords, humanPercent, aiPercent } = computePercentages(humanWords, aiWords);
  return {
    humanWords,
    aiWords,
    totalWords,
    humanPercent,
    aiPercent,
    trackedFiles,
    humanOnlyFiles,
    aiOnlyFiles,
    mixedFiles,
    excludedRejectedAiWords,
  };
}

export function normalizeRelativeProjectPath(relPath: string): string {
  const posix = relPath.split(path.sep).join('/').replace(/^\/+|\/+$/g, '');
  if (!posix || posix.includes('..') || posix.includes('\\')) {
    throw new Error(`Invalid project-relative path: ${relPath}`);
  }
  return posix;
}

export function shouldTrackFile(relPosixPath: string): boolean {
  const base = path.posix.basename(relPosixPath);
  if (base === AUTHORSHIP_SIDECAR_FILE) return false;
  if (base.startsWith('.')) return false;
  if (relPosixPath.startsWith('.git/') || relPosixPath === '.git') return false;
  if (base.startsWith('Ov_')) return false;
  if (base === 'meta.yaml') return false;
  if (relPosixPath.includes('/artifacts/')) return false;
  const ext = path.posix.extname(base).toLowerCase();
  return ext === '.md' || ext === '.markdown' || ext === '.yaml' || ext === '.yml' || ext === '.txt';
}

function classifyFileKindFromPath(relPosixPath: string): AuthorshipFileKind {
  const base = path.posix.basename(relPosixPath);
  if (base === 'scene_assembled.md') return 'assembled-scene';
  if (base === 'output.md' && relPosixPath.includes('/Sp_12_DraftBeat/')) return 'beat-prose';
  if (
    base === 'output.md' &&
    (relPosixPath.includes('To_') || relPosixPath.includes('Sp_'))
  ) {
    return 'ai-run';
  }
  return 'stage-file';
}

function sortFilesObject(
  files: Record<string, FileAuthorshipRecord>
): Record<string, FileAuthorshipRecord> {
  const sorted: Record<string, FileAuthorshipRecord> = {};
  for (const key of Object.keys(files).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = files[key];
  }
  return sorted;
}

function makeManifest(files: Record<string, FileAuthorshipRecord>): ProjectAuthorshipManifest {
  const sortedFiles = sortFilesObject(files);
  return {
    version: AUTHORSHIP_VERSION,
    updatedAt: new Date().toISOString(),
    summary: summarizeProjectAuthorship(sortedFiles),
    files: sortedFiles,
  };
}

export function formatAuthorshipYaml(manifest: ProjectAuthorshipManifest): string {
  const header = [
    '# Stagecraft Project Authorship Sidecar',
    '# Tracks estimated human/hand-written vs. AI-written word attribution per file and project-wide.',
    '# Rejected AI drafts and derived scene assemblies (scene_assembled.md) are listed for audit',
    '# without inflating or double-counting project totals.',
    '',
  ].join('\n');
  return header + YAML.stringify(manifest);
}

async function readRunMetaIfExists(outputFullPath: string): Promise<Partial<SavedRunRecord> | null> {
  const metaPath = path.join(path.dirname(outputFullPath), 'meta.yaml');
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    return (YAML.parse(raw) ?? {}) as Partial<SavedRunRecord>;
  } catch {
    return null;
  }
}

async function collectTrackableFiles(
  projectDir: string
): Promise<Array<{ relPath: string; fullPath: string }>> {
  const found: Array<{ relPath: string; fullPath: string }> = [];

  async function walk(dir: string) {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }> = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = normalizeRelativeProjectPath(path.relative(projectDir, fullPath));
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        await walk(fullPath);
      } else if (entry.isFile() && shouldTrackFile(relPath)) {
        found.push({ relPath, fullPath });
      }
    }
  }

  await walk(projectDir);
  return found.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

export async function readAuthorshipManifest(
  projectsDir: string,
  projectName: string
): Promise<ProjectAuthorshipManifest | null> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const sidecarPath = assertPathInside(projectDir, path.join(projectDir, AUTHORSHIP_SIDECAR_FILE));
  try {
    const raw = await fs.readFile(sidecarPath, 'utf8');
    const parsed = YAML.parse(raw) as Partial<ProjectAuthorshipManifest> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.files || typeof parsed.files !== 'object') {
      return null;
    }
    const files = parsed.files as Record<string, FileAuthorshipRecord>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : AUTHORSHIP_VERSION,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      summary: summarizeProjectAuthorship(files),
      files: sortFilesObject(files),
    };
  } catch {
    return null;
  }
}

export async function writeAuthorshipManifest(
  projectsDir: string,
  projectName: string,
  manifest: ProjectAuthorshipManifest
): Promise<string> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const sidecarPath = assertPathInside(projectDir, path.join(projectDir, AUTHORSHIP_SIDECAR_FILE));
  const normalized: ProjectAuthorshipManifest = makeManifest(manifest.files);
  await fs.writeFile(sidecarPath, formatAuthorshipYaml(normalized), 'utf8');
  return AUTHORSHIP_SIDECAR_FILE;
}

/**
 * Ensures `authorship.yaml` exists and reflects all files currently on disk.
 * Preserves existing human/AI attributions for files whose word count still matches;
 * treats newly discovered plain stage files as human-written and run outputs via `meta.yaml`.
 */
export async function syncProjectAuthorship(
  projectsDir: string,
  projectName: string,
  options?: { forceWrite?: boolean }
): Promise<ProjectAuthorshipManifest> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const existing = await readAuthorshipManifest(projectsDir, validName);
  const trackable = await collectTrackableFiles(projectDir);

  const nextFiles: Record<string, FileAuthorshipRecord> = {};
  const existingFiles = existing?.files ?? {};

  // First pass: non-assembled files
  for (const item of trackable) {
    const fileKind = classifyFileKindFromPath(item.relPath);
    if (fileKind === 'assembled-scene') continue;

    const content = await fs.readFile(item.fullPath, 'utf8').catch(() => '');
    const words = countWords(content);
    const prev = existingFiles[item.relPath];

    if (fileKind === 'ai-run' || fileKind === 'beat-prose') {
      const meta = await readRunMetaIfExists(item.fullPath);
      const isRejected = meta?.status === 'rejected';
      const isManualRun = Boolean(meta?.prompt?.startsWith('[Author-written'));
      if (prev && prev.totalWords === words && Boolean(prev.excludedFromTotals) === isRejected) {
        nextFiles[item.relPath] = prev;
      } else if (prev && prev.totalWords > 0 && words > 0) {
        // Keep ratio scaled proportionally if edited outside the app
        const ratio = prev.humanWords / prev.totalWords;
        const h = Math.round(words * ratio);
        nextFiles[item.relPath] = buildFileRecord({
          humanWords: h,
          aiWords: words - h,
          lastEditedBy: prev.lastEditedBy,
          fileKind,
          model: meta?.model || prev.model,
          excludedFromTotals: isRejected,
        });
      } else {
        nextFiles[item.relPath] = buildFileRecord({
          humanWords: isManualRun ? words : 0,
          aiWords: isManualRun ? 0 : words,
          lastEditedBy: isManualRun ? 'human' : 'ai',
          fileKind,
          model: meta?.model,
          excludedFromTotals: isRejected,
        });
      }
      continue;
    }

    // Plain stage file
    if (prev && prev.totalWords === words) {
      nextFiles[item.relPath] = prev;
    } else if (prev && prev.totalWords > 0) {
      const delta = words - prev.totalWords;
      if (delta >= 0) {
        // Unknown external addition defaults to human-written
        nextFiles[item.relPath] = buildFileRecord({
          humanWords: prev.humanWords + delta,
          aiWords: prev.aiWords,
          lastEditedBy: 'human',
          fileKind,
          model: prev.model,
        });
      } else {
        // Shrink proportionally if trimmed externally
        const ratio = words / prev.totalWords;
        const h = Math.round(prev.humanWords * ratio);
        const a = Math.max(0, words - h);
        nextFiles[item.relPath] = buildFileRecord({
          humanWords: h,
          aiWords: a,
          lastEditedBy: 'human',
          fileKind,
          model: prev.model,
        });
      }
    } else {
      nextFiles[item.relPath] = buildFileRecord({
        humanWords: words,
        aiWords: 0,
        lastEditedBy: 'human',
        fileKind,
      });
    }
  }

  // Second pass: derived scene_assembled.md files sum their sibling active beats
  for (const item of trackable) {
    const fileKind = classifyFileKindFromPath(item.relPath);
    if (fileKind !== 'assembled-scene') continue;

    const sceneDirPosix = path.posix.dirname(item.relPath);
    const beatPrefix = sceneDirPosix === '.' ? '' : `${sceneDirPosix}/`;
    let beatHuman = 0;
    let beatAi = 0;
    let matchedBeats = 0;

    for (const [k, rec] of Object.entries(nextFiles)) {
      if (
        rec.fileKind === 'beat-prose' &&
        !rec.excludedFromTotals &&
        k.startsWith(beatPrefix)
      ) {
        beatHuman += rec.humanWords;
        beatAi += rec.aiWords;
        matchedBeats += 1;
      }
    }

    if (matchedBeats > 0) {
      nextFiles[item.relPath] = buildFileRecord({
        humanWords: beatHuman,
        aiWords: beatAi,
        lastEditedBy: beatAi > beatHuman ? 'ai' : 'human',
        fileKind: 'assembled-scene',
        derived: true,
      });
    } else {
      const content = await fs.readFile(item.fullPath, 'utf8').catch(() => '');
      const words = countWords(content);
      nextFiles[item.relPath] = buildFileRecord({
        humanWords: words,
        aiWords: 0,
        lastEditedBy: 'human',
        fileKind: 'assembled-scene',
        derived: true,
      });
    }
  }

  const manifest = makeManifest(nextFiles);

  if (options?.forceWrite || !existing) {
    await writeAuthorshipManifest(projectsDir, validName, manifest);
  } else {
    // Check if keys or counts changed so we don't churn updatedAt unnecessarily
    const prevKeys = Object.keys(existingFiles).sort().join('|');
    const nextKeys = Object.keys(manifest.files).sort().join('|');
    const summaryChanged =
      existing.summary.humanWords !== manifest.summary.humanWords ||
      existing.summary.aiWords !== manifest.summary.aiWords ||
      existing.summary.excludedRejectedAiWords !== manifest.summary.excludedRejectedAiWords ||
      prevKeys !== nextKeys;
    if (summaryChanged) {
      await writeAuthorshipManifest(projectsDir, validName, manifest);
    }
  }

  return manifest;
}

export async function getOrCreateAuthorshipManifest(
  projectsDir: string,
  projectName: string
): Promise<ProjectAuthorshipManifest> {
  const existing = await readAuthorshipManifest(projectsDir, projectName);
  if (existing) return existing;
  return syncProjectAuthorship(projectsDir, projectName, { forceWrite: true });
}

export async function recordFileAuthorshipUpdate(params: {
  projectsDir: string;
  projectName: string;
  relativeToProject: string;
  previousText: string;
  nextText: string;
  editor: 'human' | 'ai';
  fileKind?: AuthorshipFileKind;
  replaceAll?: boolean;
  model?: string;
  excludedFromTotals?: boolean;
  derived?: boolean;
}): Promise<ProjectAuthorshipManifest> {
  const relPosix = normalizeRelativeProjectPath(params.relativeToProject);
  if (!shouldTrackFile(relPosix)) {
    return getOrCreateAuthorshipManifest(params.projectsDir, params.projectName);
  }

  const manifest = await getOrCreateAuthorshipManifest(params.projectsDir, params.projectName);
  const fileKind = params.fileKind ?? classifyFileKindFromPath(relPosix);

  const updatedRecord = computeUpdatedFileAttribution({
    previousRecord: manifest.files[relPosix],
    previousText: params.previousText,
    nextText: params.nextText,
    editor: params.editor,
    fileKind,
    replaceAll: params.replaceAll,
    model: params.model,
    excludedFromTotals: params.excludedFromTotals,
    derived: params.derived,
  });

  manifest.files[relPosix] = updatedRecord;
  const saved = makeManifest(manifest.files);
  await writeAuthorshipManifest(params.projectsDir, params.projectName, saved);
  return saved;
}

export async function updateRunAuthorshipExclusion(params: {
  projectsDir: string;
  projectName: string;
  relativeOutputPath: string;
  excluded: boolean;
}): Promise<ProjectAuthorshipManifest> {
  const relPosix = normalizeRelativeProjectPath(params.relativeOutputPath);
  const manifest = await getOrCreateAuthorshipManifest(params.projectsDir, params.projectName);
  const existing = manifest.files[relPosix];
  if (!existing) {
    return syncProjectAuthorship(params.projectsDir, params.projectName, { forceWrite: true });
  }
  manifest.files[relPosix] = buildFileRecord({
    humanWords: existing.humanWords,
    aiWords: existing.aiWords,
    lastEditedBy: existing.lastEditedBy,
    fileKind: existing.fileKind,
    model: existing.model,
    excludedFromTotals: params.excluded,
    derived: existing.derived,
  });
  const saved = makeManifest(manifest.files);
  await writeAuthorshipManifest(params.projectsDir, params.projectName, saved);
  return saved;
}

export async function recordAssembledSceneAuthorship(params: {
  projectsDir: string;
  projectName: string;
  st12StagePath: string;
  activeBeatOutputPaths: string[];
}): Promise<ProjectAuthorshipManifest> {
  const manifest = await getOrCreateAuthorshipManifest(params.projectsDir, params.projectName);
  const assembledRel = normalizeRelativeProjectPath(
    params.st12StagePath ? `${params.st12StagePath}/scene_assembled.md` : 'scene_assembled.md'
  );

  let humanWords = 0;
  let aiWords = 0;
  for (const beatRelRaw of params.activeBeatOutputPaths) {
    const beatRel = normalizeRelativeProjectPath(beatRelRaw);
    const rec = manifest.files[beatRel];
    if (rec && !rec.excludedFromTotals) {
      humanWords += rec.humanWords;
      aiWords += rec.aiWords;
    }
  }

  manifest.files[assembledRel] = buildFileRecord({
    humanWords,
    aiWords,
    lastEditedBy: aiWords > humanWords ? 'ai' : 'human',
    fileKind: 'assembled-scene',
    derived: true,
  });

  const saved = makeManifest(manifest.files);
  await writeAuthorshipManifest(params.projectsDir, params.projectName, saved);
  return saved;
}

export async function overrideFileAuthorshipOrigin(params: {
  projectsDir: string;
  projectName: string;
  relativeToProject: string;
  origin: 'human' | 'ai';
}): Promise<ProjectAuthorshipManifest> {
  const validName = validateProjectName(params.projectName);
  const projectDir = assertPathInside(params.projectsDir, path.join(params.projectsDir, validName));
  const relPosix = normalizeRelativeProjectPath(params.relativeToProject);
  if (!shouldTrackFile(relPosix)) {
    throw new Error(`File "${relPosix}" is not tracked in authorship.yaml.`);
  }

  const fullPath = assertPathInside(projectDir, path.join(projectDir, ...relPosix.split('/')));
  const content = await fs.readFile(fullPath, 'utf8');
  const words = countWords(content);

  const manifest = await getOrCreateAuthorshipManifest(params.projectsDir, validName);
  const existing = manifest.files[relPosix];
  const fileKind = existing?.fileKind ?? classifyFileKindFromPath(relPosix);

  manifest.files[relPosix] = buildFileRecord({
    humanWords: params.origin === 'human' ? words : 0,
    aiWords: params.origin === 'ai' ? words : 0,
    lastEditedBy: params.origin,
    fileKind,
    model: params.origin === 'ai' ? existing?.model : undefined,
    excludedFromTotals: existing?.excludedFromTotals,
    derived: existing?.derived,
  });

  const saved = makeManifest(manifest.files);
  await writeAuthorshipManifest(params.projectsDir, validName, saved);
  return saved;
}

export function isBeatOutputPath(relPosixPath: string): boolean {
  return ITERATION_DIR_RE.test(path.posix.basename(path.posix.dirname(relPosixPath))) &&
    relPosixPath.includes('/Sp_12_DraftBeat/');
}
