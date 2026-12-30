import type { ProjectContextFileEntry, RecommendedContextSpec } from './types';
import { normalizeContextPaths } from './contextPaths.ts';

export const LAYER_NOTES_TOOL_ID = 'layer_notes_builder';

function getBaseName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

function isSameOrAncestorStage(candidateStagePath: string, currentStagePath: string): boolean {
  if (!candidateStagePath) return true;
  if (!currentStagePath) return false;
  return candidateStagePath === currentStagePath || currentStagePath.startsWith(`${candidateStagePath}/`);
}

function matchesSourceLayer(
  candidateStagePath: string,
  sourceLayer: string,
  currentStagePath: string
): boolean {
  if (sourceLayer === 'Root') return candidateStagePath === '';
  if (sourceLayer === 'Current Stage') return candidateStagePath === currentStagePath;
  if (!sourceLayer.startsWith('St_')) return false;
  if (!candidateStagePath) return false;
  const segments = candidateStagePath.split('/');
  for (let i = 0; i < segments.length - 1; i += 2) {
    if (segments[i] === sourceLayer) {
      return i === segments.length - 2;
    }
  }
  return false;
}

function scoreCandidate(
  file: ProjectContextFileEntry,
  spec: RecommendedContextSpec,
  currentStagePath: string,
  exactCase: boolean
): number {
  const inSourceLayer = matchesSourceLayer(file.stagePath, spec.sourceLayer, currentStagePath);
  const inCurrentStage = file.stagePath === currentStagePath;
  const isAncestor = isSameOrAncestorStage(file.stagePath, currentStagePath);

  // Strict scoping for layer-local recommendations
  if (spec.sourceLayer === 'Current Stage' && !inCurrentStage) return -1;
  if (spec.sourceLayer === 'Root' && file.stagePath !== '') return -1;

  // For specific upstream/sibling stage layers (e.g. St_0, St_11), require matching that layer
  if (spec.sourceLayer.startsWith('St_') && !inSourceLayer) return -1;

  let score = exactCase ? 1000 : 0;
  if (file.sourceType === 'stage-file') score += 200;
  const depth = file.stagePath ? file.stagePath.split('/').length : 0;

  if (inSourceLayer && isAncestor) {
    score += 500 + depth;
  } else if (inSourceLayer) {
    // Prefer closest sibling branch (sharing longest stage-path prefix)
    const curParts = currentStagePath ? currentStagePath.split('/') : [];
    const candParts = file.stagePath ? file.stagePath.split('/') : [];
    let shared = 0;
    while (
      shared < curParts.length &&
      shared < candParts.length &&
      curParts[shared] === candParts[shared]
    ) {
      shared += 1;
    }
    score += 300 + shared * 10;
  } else if (inCurrentStage) {
    score += 300;
  } else if (file.stagePath === '') {
    score += 150;
  } else {
    score += 50;
  }

  return score;
}

export function findRecommendedContextMatch(
  spec: RecommendedContextSpec,
  availableFiles: ProjectContextFileEntry[],
  currentStagePath: string
): ProjectContextFileEntry | null {
  const targetExact = spec.fileName;
  const targetLower = spec.fileName.toLowerCase();

  let best: ProjectContextFileEntry | null = null;
  let bestScore = -1;

  for (const file of availableFiles) {
    const base = getBaseName(file.relativePath);
    const exactCase = base === targetExact;
    if (!exactCase && base.toLowerCase() !== targetLower) {
      continue;
    }
    const score = scoreCandidate(file, spec, currentStagePath, exactCase);
    if (score >= 0 && score > bestScore) {
      bestScore = score;
      best = file;
    }
  }

  return best;
}

/**
 * Returns every strict ancestor stage path ordered from project root ('') down to
 * the immediate parent stage. For project root (''), returns [].
 */
export function getAncestorStagePaths(stagePath: string): string[] {
  const trimmed = stagePath.trim();
  if (!trimmed) return [];
  const segments = trimmed.split('/').filter(Boolean);
  const ancestors: string[] = ['']; // Always check project root notes.md first
  for (let i = 2; i < segments.length; i += 2) {
    ancestors.push(segments.slice(0, i).join('/'));
  }
  return ancestors;
}

export interface LayerNotesAutoContextResult {
  selectedPaths: string[];
  expectedMatchedPaths: string[];
  ancestorNotesPaths: string[];
  missingExpected: RecommendedContextSpec[];
  skippedEmptyPaths: string[];
}

/**
 * Automatically selects:
 * 1) Non-empty expected files for the current layer (excluding Current Stage notes.md,
 *    which is the output target being generated).
 * 2) Non-empty notes.md files from every previous/ancestor layer (root through immediate parent).
 */
export function selectLayerNotesAutoContext(
  stagePath: string,
  recommendedSpecs: readonly RecommendedContextSpec[],
  availableFiles: ProjectContextFileEntry[]
): LayerNotesAutoContextResult {
  const expectedMatchedPaths: string[] = [];
  const ancestorNotesPaths: string[] = [];
  const missingExpected: RecommendedContextSpec[] = [];
  const skippedEmptyPaths: string[] = [];

  for (const spec of recommendedSpecs) {
    if (
      spec.sourceLayer === 'Current Stage' &&
      spec.fileName.toLowerCase() === 'notes.md'
    ) {
      continue;
    }
    const match = findRecommendedContextMatch(spec, availableFiles, stagePath);
    if (!match) {
      missingExpected.push(spec);
      continue;
    }
    if (match.sizeBytes <= 0) {
      skippedEmptyPaths.push(match.relativePath);
      missingExpected.push(spec);
      continue;
    }
    expectedMatchedPaths.push(match.relativePath);
  }

  // Gather previous layer(s) notes.md files from root down to immediate parent
  const ancestors = getAncestorStagePaths(stagePath);
  for (const ancestorPath of ancestors) {
    const candidates = availableFiles.filter(
      (f) =>
        f.sourceType === 'stage-file' &&
        f.stagePath === ancestorPath &&
        getBaseName(f.relativePath).toLowerCase() === 'notes.md'
    );
    if (candidates.length === 0) continue;
    const preferred =
      candidates.find((f) => getBaseName(f.relativePath) === 'notes.md') ??
      candidates[0];
    if (preferred.sizeBytes <= 0) {
      skippedEmptyPaths.push(preferred.relativePath);
      continue;
    }
    ancestorNotesPaths.push(preferred.relativePath);
  }

  const selectedPaths = normalizeContextPaths([
    ...expectedMatchedPaths,
    ...ancestorNotesPaths,
  ]);

  return {
    selectedPaths,
    expectedMatchedPaths: normalizeContextPaths(expectedMatchedPaths),
    ancestorNotesPaths: normalizeContextPaths(ancestorNotesPaths),
    missingExpected,
    skippedEmptyPaths: normalizeContextPaths(skippedEmptyPaths),
  };
}

const MISSING_INFO_FENCE_RE = /```missing-info\r?\n([\s\S]*?)```/gi;
const ARTIFACT_FENCE_RE = /```artifact:[^\s`]+\r?\n[\s\S]*?```/g;

function normalizeBulletLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
    .replace(/^\*\*(?:WARNING|MISSING INFO)\*\*:\s*/i, '')
    .trim();
}

export interface ParsedMissingInfoNotice {
  items: string[];
  cleanedOutput: string;
}

/**
 * Extracts missing-information items reported outside the `artifact:notes.md` block
 * (` ```missing-info ... ``` ` fenced blocks, or leading WARNING:/MISSING INFO: notes
 * outside artifact fences). Always strips those blocks from `cleanedOutput` so they
 * never leak into clean `notes.md` artifacts.
 */
export function parseMissingInfoNotice(rawOutput: string): ParsedMissingInfoNotice {
  const items: string[] = [];
  const seen = new Set<string>();
  const addItem = (raw: string) => {
    const clean = normalizeBulletLine(raw);
    if (!clean || clean.length < 3) return;
    if (/^none$/i.test(clean) || /^no missing information\.?$/i.test(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    items.push(clean);
  };

  // Strip artifact blocks only when scanning for non-fenced warnings
  const withoutArtifacts = rawOutput.replace(ARTIFACT_FENCE_RE, '\n');

  MISSING_INFO_FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MISSING_INFO_FENCE_RE.exec(withoutArtifacts)) !== null) {
    const blockLines = match[1].split(/\r?\n/);
    for (const line of blockLines) {
      addItem(line);
    }
  }

  // Fallback: detect standalone WARNING: or MISSING INFO: lines outside artifact blocks
  const withoutFencedMissing = withoutArtifacts.replace(MISSING_INFO_FENCE_RE, '\n');
  const lines = withoutFencedMissing.split(/\r?\n/);
  const removableWarningLines = new Set<string>();
  let inMissingSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:\*\*)?(?:WARNING|MISSING INFO(?:RMATION)?)\s*:/i.test(trimmed)) {
      const rest = trimmed.replace(/^(?:\*\*)?(?:WARNING|MISSING INFO(?:RMATION)?)\s*:\s*(?:\*\*)?/i, '').trim();
      if (rest) addItem(rest);
      removableWarningLines.add(line);
      inMissingSection = true;
      continue;
    }
    if (inMissingSection) {
      if (/^\s*(?:[-*•]|\d+[.)])\s+/.test(line)) {
        addItem(line);
        removableWarningLines.add(line);
      } else if (!trimmed) {
        inMissingSection = false;
      } else {
        inMissingSection = false;
      }
    }
  }

  // Produce cleaned text without missing-info fenced blocks or standalone WARNING:/MISSING INFO: lines
  let cleanedOutput = rawOutput.replace(MISSING_INFO_FENCE_RE, '').trim();
  if (removableWarningLines.size > 0) {
    cleanedOutput = cleanedOutput
      .split(/\r?\n/)
      .filter((line) => !removableWarningLines.has(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return { items, cleanedOutput };
}
