import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import {
  buildCharacterPairs,
  CHARACTER_REVIEW_MARKDOWN_FILE,
  CHARACTER_REVIEW_SIDECAR_FILE,
  CORE_CHARACTERS_FILE,
  formatCharacterNameFromFile,
  getCharacterFileName,
  getPairKey,
  isCharacterDossierFile,
  parseCoreCharactersMarkdown,
  renderIntegrationReviewMarkdown,
  slugifyCharacterName,
} from '../src/shared/characterWorkflow.ts';
import type {
  CharacterFileRecord,
  CharacterIntegrationReviewEntry,
  CharacterReviewStatus,
  CharacterWorkflowState,
} from '../src/shared/types.ts';
import { countWords } from './authorship.ts';
import { assertPathInside, resolveStageDirectory, validateProjectName } from './pathSafety.ts';

function validateSafeCharacterFileName(raw: string): string {
  const trimmed = raw.trim();
  if (!isCharacterDossierFile(trimmed) || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    throw new Error(`Invalid character dossier file name "${raw}". Expected char_<name>.md.`);
  }
  return trimmed;
}

export function buildCharacterCorePrompt(): string {
  return [
    'Task: Core Character List (St_3).',
    'List ONLY the absolute essentials for each character: name, role(s), core relationships, and brief hook.',
    'Keep each character description to 1–2 short sentences (for example: "Adoptive sister, antagonist, girlfriend of Tracy Davis.").',
    'Format each character with a level-2 heading (`## Character Name`) followed by its 1–2 sentence blurb.',
  ].join('\n');
}

export function buildCharacterExpansionPrompt(characterName: string, blurb: string): string {
  return [
    `Task: Character Expansion (St_3) for "${characterName}".`,
    blurb ? `Core blurb: ${blurb}` : 'No core blurb provided; keep details consistent with attached context.',
    'Expand this minimal blurb into a dedicated, detailed Markdown dossier for this single character.',
    `Begin with \`# ${characterName}\`.`,
    'Include concise sections for Role & Relationships, Background, Motivation & Conflict, Personality & Voice, Key Secrets or Flaws, and Continuity Notes.',
    'Do not contradict any attached upstream context.',
  ].join('\n');
}

export function buildIntegrationReviewPrompt(nameA: string, nameB: string): string {
  return [
    `Task: 1-to-1 Integration Review (St_3) comparing "${nameA}" and "${nameB}".`,
    'Compare ONLY these two attached character files against each other for discrepancies (timeline, shared history, relationships, traits, secrets, roles, or conflicting facts).',
    'Reply with a SINGLE SHORT SENTENCE only:',
    '- If there is a conflict, write one short sentence naming the exact discrepancy.',
    '- If there are no conflicts, reply exactly: "No discrepancies found."',
    'Do not write paragraphs, bullet lists, or headers.',
  ].join('\n');
}

async function readReviewSidecar(stageDir: string): Promise<CharacterIntegrationReviewEntry[]> {
  const filePath = assertPathInside(stageDir, path.join(stageDir, CHARACTER_REVIEW_SIDECAR_FILE));
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = YAML.parse(raw) as { reviews?: CharacterIntegrationReviewEntry[] } | null;
    if (Array.isArray(parsed?.reviews)) {
      return parsed.reviews.filter(
        (r) =>
          r &&
          typeof r.pairKey === 'string' &&
          typeof r.fileA === 'string' &&
          typeof r.fileB === 'string' &&
          typeof r.note === 'string'
      );
    }
  } catch {
    // Missing or unreadable sidecar -> treat as empty
  }
  return [];
}

async function writeReviewFiles(
  stageDir: string,
  reviews: CharacterIntegrationReviewEntry[]
): Promise<{ sidecarPath: string; markdownPath: string }> {
  const sidecarPath = assertPathInside(stageDir, path.join(stageDir, CHARACTER_REVIEW_SIDECAR_FILE));
  const markdownPath = assertPathInside(stageDir, path.join(stageDir, CHARACTER_REVIEW_MARKDOWN_FILE));
  await fs.mkdir(stageDir, { recursive: true });
  await fs.writeFile(
    sidecarPath,
    YAML.stringify({ version: 1, reviews }),
    'utf8'
  );
  await fs.writeFile(
    markdownPath,
    renderIntegrationReviewMarkdown(reviews),
    'utf8'
  );
  return { sidecarPath, markdownPath };
}

export async function getCharacterWorkflowState(
  projectsDir: string,
  projectName: string,
  stagePath: string
): Promise<CharacterWorkflowState> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  await fs.mkdir(stageDir, { recursive: true });

  let coreMarkdown = '';
  try {
    coreMarkdown = await fs.readFile(path.join(stageDir, CORE_CHARACTERS_FILE), 'utf8');
  } catch {
    coreMarkdown = '';
  }

  const coreCharacters = parseCoreCharactersMarkdown(coreMarkdown);

  const dirEntries = await fs.readdir(stageDir, { withFileTypes: true });
  const characterFiles: CharacterFileRecord[] = [];
  for (const entry of dirEntries) {
    if (!entry.isFile() || !isCharacterDossierFile(entry.name)) continue;
    const fullPath = assertPathInside(stageDir, path.join(stageDir, entry.name));
    const [content, stat] = await Promise.all([
      fs.readFile(fullPath, 'utf8'),
      fs.stat(fullPath),
    ]);
    const matchedCore = coreCharacters.find((c) => c.fileName === entry.name);
    const slug = slugifyCharacterName(entry.name.replace(/^char_/i, '').replace(/\.md$/i, ''));
    characterFiles.push({
      fileName: entry.name,
      slug,
      characterName: matchedCore?.name ?? formatCharacterNameFromFile(entry.name, content),
      wordCount: countWords(content),
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      content,
    });
  }
  characterFiles.sort((a, b) => a.characterName.localeCompare(b.characterName));

  const validFileSet = new Set(characterFiles.map((f) => f.fileName));
  const allReviews = await readReviewSidecar(stageDir);
  const reviews = allReviews.filter(
    (r) => validFileSet.has(r.fileA) && validFileSet.has(r.fileB)
  );

  const totalUniquePairs = buildCharacterPairs(characterFiles.map((f) => f.fileName)).length;
  const reviewMarkdownPath = stagePath
    ? `${stagePath}/${CHARACTER_REVIEW_MARKDOWN_FILE}`
    : CHARACTER_REVIEW_MARKDOWN_FILE;

  return {
    stagePath,
    coreMarkdown,
    coreCharacters,
    characterFiles,
    reviews,
    totalUniquePairs,
    reviewMarkdownPath,
  };
}

export async function readCharacterDossierFile(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawFileName: string
): Promise<{ fileName: string; characterName: string; content: string; relativePath: string }> {
  const validName = validateProjectName(projectName);
  const fileName = validateSafeCharacterFileName(rawFileName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const fullPath = assertPathInside(stageDir, path.join(stageDir, fileName));
  const content = await fs.readFile(fullPath, 'utf8');
  return {
    fileName,
    characterName: formatCharacterNameFromFile(fileName, content),
    content,
    relativePath: path.relative(projectDir, fullPath).replace(/\\/g, '/'),
  };
}

export async function saveCharacterReviewEntry(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  entry: {
    fileA: string;
    nameA: string;
    fileB: string;
    nameB: string;
    status: CharacterReviewStatus;
    note: string;
    model?: string;
  }
): Promise<{
  entry: CharacterIntegrationReviewEntry;
  changedPaths: string[];
}> {
  const validName = validateProjectName(projectName);
  const safeA = validateSafeCharacterFileName(entry.fileA);
  const safeB = validateSafeCharacterFileName(entry.fileB);
  if (safeA === safeB) {
    throw new Error('Cannot compare a character file against itself.');
  }

  const [fileA, fileB] =
    safeA.localeCompare(safeB) <= 0 ? [safeA, safeB] : [safeB, safeA];
  const [nameA, nameB] =
    safeA.localeCompare(safeB) <= 0
      ? [entry.nameA, entry.nameB]
      : [entry.nameB, entry.nameA];

  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const reviews = await readReviewSidecar(stageDir);

  const pairKey = getPairKey(fileA, fileB);
  const record: CharacterIntegrationReviewEntry = {
    pairKey,
    fileA,
    nameA: nameA.trim() || formatCharacterNameFromFile(fileA),
    fileB,
    nameB: nameB.trim() || formatCharacterNameFromFile(fileB),
    status: entry.status,
    note: entry.note.trim() || 'No discrepancies found.',
    checkedAt: new Date().toISOString(),
    ...(entry.model ? { model: entry.model } : {}),
  };

  const existingIdx = reviews.findIndex((r) => r.pairKey === pairKey);
  if (existingIdx >= 0) {
    reviews[existingIdx] = record;
  } else {
    reviews.push(record);
  }

  const written = await writeReviewFiles(stageDir, reviews);
  return {
    entry: record,
    changedPaths: [
      path.relative(projectDir, written.sidecarPath).replace(/\\/g, '/'),
      path.relative(projectDir, written.markdownPath).replace(/\\/g, '/'),
    ],
  };
}

export async function updateCharacterReviewEntry(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  pairKey: string,
  updates: { status?: CharacterReviewStatus; note?: string }
): Promise<{
  entry: CharacterIntegrationReviewEntry;
  changedPaths: string[];
}> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const reviews = await readReviewSidecar(stageDir);

  const idx = reviews.findIndex((r) => r.pairKey === pairKey);
  if (idx < 0) {
    throw new Error(`Integration review entry "${pairKey}" not found.`);
  }

  const nextStatus = updates.status ?? reviews[idx].status;
  if (!['conflict', 'clear', 'resolved'].includes(nextStatus)) {
    throw new Error(`Invalid review status "${nextStatus}".`);
  }

  reviews[idx] = {
    ...reviews[idx],
    status: nextStatus,
    note: updates.note !== undefined ? updates.note.trim() : reviews[idx].note,
    checkedAt: new Date().toISOString(),
  };

  const written = await writeReviewFiles(stageDir, reviews);
  return {
    entry: reviews[idx],
    changedPaths: [
      path.relative(projectDir, written.sidecarPath).replace(/\\/g, '/'),
      path.relative(projectDir, written.markdownPath).replace(/\\/g, '/'),
    ],
  };
}

export { getCharacterFileName };
