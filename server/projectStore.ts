import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type {
  EffectiveSettings,
  OverrideTarget,
  ProjectContextFileEntry,
  ProjectSummary,
  RegistryConfig,
  RunStatus,
  SavedRunRecord,
  ScopedOverrideRules,
  SettingValueMap,
  StageFileEntry,
  StageNode,
  UpwardWarning,
} from '../src/shared/types.ts';
import {
  buildAncestorStagePaths,
  hasAnyOverrideRule,
  mergeScopedOverrideRules,
  normalizeOverrideTarget,
  parseOverrideYamlDocument,
  resolveEffectiveSettings,
  serializeOverrideRules,
  type OverrideLayer,
} from './overrides.ts';
import {
  assertPathInside,
  classifyPrefix,
  ITERATION_DIR_RE,
  normalizeStageId,
  resolveStageDirectory,
  SAFE_STAGE_ID_RE,
  validateFileName,
  validateProjectName,
  validateToolOrStepFolderName,
} from './pathSafety.ts';
import { commitProjectChanges, getUncommittedCount, hasGitRepo, initGitRepo } from './gitService.ts';
import { extractStageIdFromPath, resolveStageTemplateChain } from './stageTemplates.ts';
import { DEFAULT_REGISTRY } from './registry.ts';
import { DEFAULT_STORY_BEATS } from './beatStore.ts';
import {
  AUTHORSHIP_SIDECAR_FILE,
  getOrCreateAuthorshipManifest,
  normalizeRelativeProjectPath,
  recordFileAuthorshipUpdate,
  syncProjectAuthorship,
  updateRunAuthorshipExclusion,
} from './authorship.ts';
import {
  extractGeneratedArtifacts,
  getStepArtifactSpecs,
  hydrateRunArtifacts,
  writeRunArtifacts,
} from './artifacts.ts';

const STARTER_PROJECT = 'Harbor_Chronicle';

const STARTER_OUTLINE = `# Harbor Chronicle — Project Brief

A quiet maritime mystery set in Port Veridian, where a tidal observatory logs anomalous acoustic signals beneath the harbor floor.
`;

const STARTER_PREMISE = `# St_0 — Premise, Intent & Style

## Premise
Maren Solis records a repeating three-beat acoustic signal beneath the fog-bound harbor of Port Veridian, drawing out old secrets buried beneath the pier.

## Voice & Style Guardrails
- Close third-person POV, past tense.
- Grounded, sensory maritime prose; avoid melodrama.
- Keep dialogue sparse and subtext-heavy.
`;

const STARTER_STYLE_MD = `# Style Guide (St_0/0)

- **POV:** Close third-person
- **Tense:** Past
- **Tone:** Grounded, atmospheric, restrained

## Avoid
- Over-explaining mysteries too early
- Purple prose
`;

export async function ensureStarterProject(projectsDir: string): Promise<void> {
  await fs.mkdir(projectsDir, { recursive: true });
  const entries = await fs.readdir(projectsDir, { withFileTypes: true });
  const projectDirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (projectDirs.length === 0) {
    await createProject(projectsDir, STARTER_PROJECT, true);
  }
}

export async function listProjects(projectsDir: string): Promise<ProjectSummary[]> {
  await fs.mkdir(projectsDir, { recursive: true });
  const entries = await fs.readdir(projectsDir, { withFileTypes: true });
  const summaries: ProjectSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const projectDir = assertPathInside(projectsDir, path.join(projectsDir, entry.name));
    const stat = await fs.stat(projectDir);
    const hasGit = await hasGitRepo(projectDir);
    const uncommittedCount = await getUncommittedCount(projectDir);
    const stageCount = await countStageIterations(projectDir);
    const authorshipManifest = await getOrCreateAuthorshipManifest(projectsDir, entry.name).catch(
      () => null
    );
    summaries.push({
      name: entry.name,
      createdAt: stat.birthtime.toISOString(),
      stageCount,
      hasGit,
      uncommittedCount,
      authorship: authorshipManifest?.summary,
    });
  }

  return summaries.sort((a, b) => a.name.localeCompare(b.name));
}

async function countStageIterations(dir: string): Promise<number> {
  let count = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('St_')) {
      const stageFolder = path.join(dir, entry.name);
      const iters = await fs.readdir(stageFolder, { withFileTypes: true });
      for (const iter of iters) {
        if (iter.isDirectory() && ITERATION_DIR_RE.test(iter.name)) {
          count += 1 + (await countStageIterations(path.join(stageFolder, iter.name)));
        }
      }
    }
  }
  return count;
}

export async function createProject(
  projectsDir: string,
  rawName: string,
  seedStarterFiles = true
): Promise<ProjectSummary> {
  const name = validateProjectName(rawName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, name));

  try {
    await fs.access(projectDir);
    throw new Error(`Project "${name}" already exists.`);
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) throw err;
  }

  await fs.mkdir(projectDir, { recursive: true });

  if (seedStarterFiles) {
    // Strictly parent-nested data tree following St_0 -> St_1 -> {St_2, St_3, St_4 -> {St_5, St_6, St_7 -> {St_8, St_9, St_10 -> {St_11, St_12}}}}
    await fs.writeFile(path.join(projectDir, 'outline.md'), STARTER_OUTLINE, 'utf8');

    const st0 = path.join(projectDir, 'St_0', '0');
    const st1 = path.join(st0, 'St_1', '0');
    const st2 = path.join(st1, 'St_2', '0');
    const st3 = path.join(st1, 'St_3', '0');
    const st4 = path.join(st1, 'St_4', '0');
    const st5 = path.join(st4, 'St_5', '0');
    const st6 = path.join(st4, 'St_6', '0');
    const st7 = path.join(st4, 'St_7', '0');
    const st8 = path.join(st7, 'St_8', '0');
    const st9 = path.join(st7, 'St_9', '0');
    const st10 = path.join(st7, 'St_10', '0');
    const st11 = path.join(st10, 'St_11', '0');
    const st12 = path.join(st10, 'St_12', '0');

    for (const d of [st0, st1, st2, st3, st4, st5, st6, st7, st8, st9, st10, st11, st12]) {
      await fs.mkdir(d, { recursive: true });
    }

    await fs.writeFile(path.join(st0, 'premise.md'), STARTER_PREMISE, 'utf8');
    await fs.writeFile(path.join(st0, 'style_guide.md'), STARTER_STYLE_MD, 'utf8');
    await fs.writeFile(
      path.join(st1, 'macro_narrative.md'),
      '# Macro Outline (St_1/0)\n\nAct I: Discovery of the pulse. Act II: Mapping the submerged wreck. Act III: Reckoning with the harbor archive.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(st2, 'plot_points.md'),
      [
        '# High-Level Plot Points (St_2/0)',
        '',
        '- **PP_1:** Maren logs the first anomalous three-beat signal.',
        '- **PP_2:** Capt. Vane warns her off the southern sounding line.',
        '',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(st3, 'world_index.md'),
      [
        '# World Index (St_3/0)',
        '',
        '## Locations',
        '- **Port Veridian:** Terraced basalt cliffs over a deep-water sound.',
        '',
        '## Characters',
        '- **Maren Solis:** Acoustic archivist',
        '- **Capt. Tomas Vane:** Harbor pilot',
        '',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(st4, 'arc_outline.md'),
      '# Arc 0 — First Echo\n\nCovers the discovery of the pulse and the town’s initial hush.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(st5, 'arc_plot_points.md'),
      [
        '# Arc Plot Points (St_5/0)',
        '',
        '- Signal detected at dawn',
        '- Vane confronts Maren on the pier',
        '',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(st6, 'arc_characters.md'),
      [
        '# Arc Cast Roster (St_6/0)',
        '',
        '- Maren Solis',
        '- Capt. Tomas Vane',
        '',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(st7, 'chapter_outline.md'),
      '# Chapter 1 — Low Water\n\nPOV: Maren Solis. Establish the observatory routine and the first anomalous drum reading.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(st8, 'chapter_plot_points.md'),
      [
        '# Chapter Plot Points (St_8/0)',
        '',
        '1. Pier arrival',
        '2. Drum chart anomaly',
        '3. Vane’s quiet warning',
        '',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(st9, 'chapter_setting.md'),
      '# Chapter 1 Setting Packet\n\nPre-dawn sea fog, salt-crusted basalt steps, warm brass lantern, humming hydrophone rack.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(st10, 'scene_outline.md'),
      '# Scene 1 — The Drum Chart\n\nGoal: Complete routine check. Conflict: Abnormal signal + Vane’s deflection. Outcome: Yes-but (new unanswered question).\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(st11, 'story_beats.yaml'),
      YAML.stringify({ beats: DEFAULT_STORY_BEATS }),
      'utf8'
    );
    await fs.writeFile(
      path.join(st12, 'notes.md'),
      '# Beat to Prose (St_12/0)\n\nDraft each beat from sibling St_11/0/story_beats.yaml individually using Beat-to-Prose Studio.\n',
      'utf8'
    );
  } else {
    await fs.writeFile(
      path.join(projectDir, 'outline.md'),
      `# ${name} — Project Outline\n\nInitial outline and notes.\n`,
      'utf8'
    );
  }

  const authorshipManifest = await syncProjectAuthorship(projectsDir, name, { forceWrite: true });

  await initGitRepo(projectDir);
  await commitProjectChanges(projectDir, `Initialize project ${name}`);

  const stat = await fs.stat(projectDir);
  return {
    name,
    createdAt: stat.birthtime.toISOString(),
    stageCount: await countStageIterations(projectDir),
    hasGit: true,
    uncommittedCount: await getUncommittedCount(projectDir),
    authorship: authorshipManifest.summary,
  };
}

export async function deleteProject(projectsDir: string, rawName: string): Promise<void> {
  const name = validateProjectName(rawName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, name));
  await fs.rm(projectDir, { recursive: true, force: true });
}

async function countActiveUpwardWarningsInDir(dir: string): Promise<number> {
  let count = 0;
  async function scanRunContainer(container: string) {
    let entries: Array<{ name: string; isDirectory: () => boolean }> = [];
    try {
      entries = await fs.readdir(container, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || !ITERATION_DIR_RE.test(e.name)) continue;
      const metaPath = path.join(container, e.name, 'meta.yaml');
      try {
        const meta = (YAML.parse(await fs.readFile(metaPath, 'utf8')) ?? {}) as Partial<SavedRunRecord>;
        if (meta.upwardWarning && !meta.upwardWarning.dismissed) {
          count += 1;
        }
      } catch {
        // Ignore unreadable metadata
      }
    }
  }

  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (e.name.startsWith('To_') || e.name.startsWith('Sp_')) {
      await scanRunContainer(path.join(dir, e.name));
    } else if (ITERATION_DIR_RE.test(e.name)) {
      // Beat slot folder inside St_12/<iter>/<beatIndex>/Sp_12_DraftBeat/<run>/
      const beatDraftDir = path.join(dir, e.name, 'Sp_12_DraftBeat');
      await scanRunContainer(beatDraftDir);
    }
  }
  return count;
}

async function readStageDirectFiles(dir: string): Promise<{
  files: StageFileEntry[];
  overrideFiles: string[];
  toolRunFolders: Array<{ name: string; runs: number }>;
  stepRunFolders: Array<{ name: string; runs: number }>;
}> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: StageFileEntry[] = [];
  const overrideFiles: string[] = [];
  const toolRunFolders: Array<{ name: string; runs: number }> = [];
  const stepRunFolders: Array<{ name: string; runs: number }> = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;

    if (entry.isFile()) {
      const fullPath = path.join(dir, entry.name);
      const stat = await fs.stat(fullPath);
      const ext = path.extname(entry.name).toLowerCase();
      const kind =
        ext === '.md' || ext === '.markdown'
          ? 'markdown'
          : ext === '.yaml' || ext === '.yml'
            ? 'yaml'
            : 'other';
      const prefixType = classifyPrefix(entry.name);
      if (prefixType === 'Ov_') {
        overrideFiles.push(entry.name);
      }
      files.push({
        name: entry.name,
        relativePath: entry.name,
        kind,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        prefixType,
      });
    } else if (entry.isDirectory()) {
      if (entry.name.startsWith('To_')) {
        const subEntries = await fs.readdir(path.join(dir, entry.name), { withFileTypes: true });
        const runCount = subEntries.filter(
          (s) => s.isDirectory() && ITERATION_DIR_RE.test(s.name)
        ).length;
        toolRunFolders.push({ name: entry.name, runs: runCount });
      } else if (entry.name.startsWith('Sp_')) {
        const subEntries = await fs.readdir(path.join(dir, entry.name), { withFileTypes: true });
        const runCount = subEntries.filter(
          (s) => s.isDirectory() && ITERATION_DIR_RE.test(s.name)
        ).length;
        stepRunFolders.push({ name: entry.name, runs: runCount });
      }
      // Explicitly ignore St_* child stage directories here so File Editor never lists child stage files!
    }
  }

  files.sort((a, b) => a.name.localeCompare(b.name));
  toolRunFolders.sort((a, b) => a.name.localeCompare(b.name));
  stepRunFolders.sort((a, b) => a.name.localeCompare(b.name));

  return { files, overrideFiles, toolRunFolders, stepRunFolders };
}

export async function buildStageTree(
  projectsDir: string,
  projectName: string,
  registry: RegistryConfig
): Promise<StageNode> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDefMap = new Map(registry.stages.map((s) => [s.id, s]));
  const familyMap = new Map((registry.families ?? []).map((f) => [f.id, f]));

  async function scanNode(
    dir: string,
    stagePath: string,
    stageId: string,
    iteration?: string
  ): Promise<StageNode> {
    const direct = await readStageDirectFiles(dir);
    const upwardWarningCount = await countActiveUpwardWarningsInDir(dir);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const children: StageNode[] = [];

    const stageEntries = entries
      .filter((e) => e.isDirectory() && e.name.startsWith('St_'))
      .sort((a, b) => {
        const numA = Number(a.name.replace('St_', ''));
        const numB = Number(b.name.replace('St_', ''));
        if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
        return a.name.localeCompare(b.name);
      });

    for (const entry of stageEntries) {
      const childStageId = entry.name;
      const childDef = stageDefMap.get(childStageId);
      if (childDef?.hidden) continue;

      const stageContainerDir = path.join(dir, childStageId);
      const iterEntries = await fs.readdir(stageContainerDir, { withFileTypes: true });
      const numericIters = iterEntries
        .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
        .sort((a, b) => Number(a.name) - Number(b.name));

      for (const iterEntry of numericIters) {
        const childPath = stagePath
          ? `${stagePath}/${childStageId}/${iterEntry.name}`
          : `${childStageId}/${iterEntry.name}`;
        const childNode = await scanNode(
          path.join(stageContainerDir, iterEntry.name),
          childPath,
          childStageId,
          iterEntry.name
        );
        children.push(childNode);
      }
    }

    const def = stageDefMap.get(stageId);
    const family = def?.family ? familyMap.get(def.family) : undefined;
    const label =
      stagePath === ''
        ? validName
        : `${def?.label ?? stageId} #${iteration ?? '0'}`;

    return {
      id: stagePath || 'root',
      stageId,
      family: def?.family,
      familyLabel: family?.label,
      iteration,
      stagePath,
      label,
      files: direct.files,
      overrideFiles: direct.overrideFiles,
      toolRunFolders: direct.toolRunFolders,
      stepRunFolders: direct.stepRunFolders,
      children,
      hidden: def?.hidden,
      disabled: def?.disabled,
      upwardWarningCount,
    };
  }

  return scanNode(projectDir, '', 'Root');
}

export async function listStageFiles(
  projectsDir: string,
  projectName: string,
  stagePath: string
): Promise<StageFileEntry[]> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const direct = await readStageDirectFiles(stageDir);
  const manifest = await getOrCreateAuthorshipManifest(projectsDir, validName).catch(() => null);
  if (!manifest) return direct.files;

  const prefix = stagePath ? `${stagePath.replace(/^\/+|\/+$/g, '')}/` : '';
  return direct.files.map((entry) => {
    const rel = `${prefix}${entry.name}`;
    const authorship = manifest.files[rel];
    return authorship ? { ...entry, authorship } : entry;
  });
}

export async function readStageFile(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawFileName: string
): Promise<{ fileName: string; content: string }> {
  const validName = validateProjectName(projectName);
  const fileName = validateFileName(rawFileName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const filePath = assertPathInside(stageDir, path.join(stageDir, fileName));
  const content = await fs.readFile(filePath, 'utf8');
  return { fileName, content };
}

function isExcludedContextSegment(name: string): boolean {
  return (
    !name ||
    name === '.' ||
    name === '..' ||
    name.startsWith('.') ||
    name === 'node_modules' ||
    name === AUTHORSHIP_SIDECAR_FILE ||
    name === 'meta.yaml' ||
    name.startsWith('Ov_')
  );
}

/**
 * Lists all attachable files across the project (stage files and saved run outputs),
 * skipping dotfiles, .git, Ov_* overrides, meta.yaml, authorship.yaml, and symlinks.
 */
export async function listProjectContextFiles(
  projectsDir: string,
  projectName: string
): Promise<ProjectContextFileEntry[]> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const results: ProjectContextFileEntry[] = [];

  async function walk(dir: string, relDir: string, insideRunFolder: boolean, ownerStagePath: string) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (isExcludedContextSegment(entry.name)) continue;

      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const fullPath = assertPathInside(projectDir, path.join(dir, entry.name));

      if (entry.isDirectory()) {
        const isRunRoot = entry.name.startsWith('To_') || entry.name.startsWith('Sp_');
        if (entry.name.startsWith('St_') && !insideRunFolder) {
          // Stage folder: descend into iteration subdirs (St_X/0)
          await walk(fullPath, relPath, false, ownerStagePath);
        } else if (relDir.split('/').pop()?.startsWith('St_') && ITERATION_DIR_RE.test(entry.name) && !insideRunFolder) {
          await walk(fullPath, relPath, false, relPath);
        } else if (isRunRoot || insideRunFolder) {
          await walk(fullPath, relPath, true, ownerStagePath);
        } else {
          await walk(fullPath, relPath, false, ownerStagePath);
        }
        continue;
      }

      if (!entry.isFile()) continue;

      if (insideRunFolder) {
        // Surface output.md and generated artifacts/* from run folders (skip internal metadata noise)
        const isRunArtifact =
          relPath.includes('/artifacts/') &&
          ['.md', '.txt', '.yaml', '.yml', '.json'].includes(path.extname(entry.name).toLowerCase());
        if (entry.name !== 'output.md' && !isRunArtifact) continue;
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (!['.md', '.txt', '.yaml', '.yml', '.json'].includes(ext)) continue;
      }

      const stat = await fs.stat(fullPath).catch(() => null);
      if (!stat) continue;

      results.push({
        relativePath: relPath,
        name: entry.name,
        stagePath: ownerStagePath,
        sourceType: insideRunFolder ? 'run-output' : 'stage-file',
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
    }
  }

  await walk(projectDir, '', false, '');
  return results.sort((a, b) => {
    if (a.sourceType !== b.sourceType) return a.sourceType === 'stage-file' ? -1 : 1;
    return a.relativePath.localeCompare(b.relativePath);
  });
}

/**
 * Safely reads a context file reference: either a flat filename within stagePath
 * or a project-relative POSIX path (e.g. St_0/0/premise.md or .../output.md).
 */
export async function readProjectContextFile(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawRef: string,
  options?: { preferProjectRoot?: boolean }
): Promise<{ name: string; content: string }> {
  const ref = rawRef.trim();
  if (!ref || ref.includes('\\') || ref.includes('\0') || ref.startsWith('/')) {
    throw new Error(`Invalid context file reference: ${rawRef}`);
  }

  const rawSegments = ref.split('/');
  if (rawSegments.some((seg) => seg === '.' || seg === '..')) {
    throw new Error(`Invalid context file reference: ${rawRef}`);
  }

  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));

  const readRegularFile = async (baseDir: string, filePath: string, label: string) => {
    const safeTarget = assertPathInside(baseDir, filePath);
    const lstat = await fs.lstat(safeTarget);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      throw new Error(`Invalid context file: ${label}`);
    }
    const content = await fs.readFile(safeTarget, 'utf8');
    return { name: label, content };
  };

  // Flat filename (no slash): picker returns project-root files (e.g. "outline.md") without a prefix.
  // Callers can pass preferProjectRoot: true so root files are never shadowed by stage-local files.
  // Legacy callers default to stageDir first, then fall back to project root on ENOENT.
  if (!ref.includes('/')) {
    if (isExcludedContextSegment(ref)) {
      throw new Error(`File "${ref}" cannot be attached as AI context.`);
    }
    const stageDir = resolveStageDirectory(projectDir, stagePath);
    const primaryDir = options?.preferProjectRoot ? projectDir : stageDir;
    const fallbackDir = options?.preferProjectRoot ? stageDir : projectDir;
    try {
      return await readRegularFile(primaryDir, path.join(primaryDir, ref), ref);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' && primaryDir !== fallbackDir) {
        return await readRegularFile(fallbackDir, path.join(fallbackDir, ref), ref);
      }
      throw err;
    }
  }

  const segments = rawSegments.filter(Boolean);
  if (segments.length === 0) {
    throw new Error(`Invalid context file reference: ${rawRef}`);
  }
  for (const seg of segments) {
    if (isExcludedContextSegment(seg)) {
      throw new Error(`Path "${ref}" cannot be attached as AI context.`);
    }
  }
  const normalizedRel = segments.join('/');
  return await readRegularFile(projectDir, path.join(projectDir, ...segments), normalizedRel);
}

export async function writeStageFile(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawFileName: string,
  content: string
): Promise<{ fileName: string; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const fileName = validateFileName(rawFileName);
  if (fileName === AUTHORSHIP_SIDECAR_FILE) {
    throw new Error('authorship.yaml is managed automatically by Stagecraft.');
  }
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  await fs.mkdir(stageDir, { recursive: true });
  const filePath = assertPathInside(stageDir, path.join(stageDir, fileName));
  const previousText = await fs.readFile(filePath, 'utf8').catch(() => '');
  await fs.writeFile(filePath, content, 'utf8');
  const relativeToProject = path.relative(projectDir, filePath);

  await recordFileAuthorshipUpdate({
    projectsDir,
    projectName: validName,
    relativeToProject,
    previousText,
    nextText: content,
    editor: 'human',
    fileKind: 'stage-file',
  });

  return {
    fileName,
    relativeToProject,
  };
}

export async function createChildStage(
  projectsDir: string,
  projectName: string,
  parentStagePath: string,
  rawStageId: string
): Promise<{ stageId: string; iteration: string; stagePath: string; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const stageId = normalizeStageId(rawStageId);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const parentDir = resolveStageDirectory(projectDir, parentStagePath);
  const stageTypeDir = assertPathInside(parentDir, path.join(parentDir, stageId));
  await fs.mkdir(stageTypeDir, { recursive: true });

  const existing = await fs.readdir(stageTypeDir, { withFileTypes: true });
  const usedNums = existing
    .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
    .map((e) => Number(e.name));
  const nextIter = usedNums.length > 0 ? Math.max(...usedNums) + 1 : 0;
  const iterStr = String(nextIter);

  const iterDir = assertPathInside(stageTypeDir, path.join(stageTypeDir, iterStr));
  await fs.mkdir(iterDir, { recursive: true });
  await fs.writeFile(
    path.join(iterDir, 'notes.md'),
    `# ${stageId} — Iteration ${iterStr}\n\nNotes and context for this stage iteration.\n`,
    'utf8'
  );

  // Seed a starter story_beats.yaml when creating St_11
  if (stageId === 'St_11') {
    await fs.writeFile(
      path.join(iterDir, 'story_beats.yaml'),
      YAML.stringify({ beats: DEFAULT_STORY_BEATS }),
      'utf8'
    );
  }

  const stagePath = parentStagePath
    ? `${parentStagePath}/${stageId}/${iterStr}`
    : `${stageId}/${iterStr}`;

  await syncProjectAuthorship(projectsDir, validName, { forceWrite: true });

  return {
    stageId,
    iteration: iterStr,
    stagePath,
    relativeToProject: path.relative(projectDir, iterDir),
  };
}

export async function deleteStageLayer(
  projectsDir: string,
  projectName: string,
  rawStagePath: string
): Promise<{
  stagePath: string;
  relativeToProject: string;
  parentStagePath: string;
  deletedDescendantCount: number;
  cleanedParentContainer: boolean;
}> {
  const validName = validateProjectName(projectName);
  const trimmed = rawStagePath.trim();
  if (!trimmed || trimmed.includes('\\') || trimmed.includes('\0') || trimmed.startsWith('/')) {
    throw new Error('Invalid stage layer path. Project Root cannot be deleted.');
  }

  const segments = trimmed.split('/').filter(Boolean);
  if (segments.length < 2 || segments.length % 2 !== 0) {
    throw new Error(`Invalid stage layer path: "${rawStagePath}". Expected St_*/<iteration>.`);
  }
  for (let i = 0; i < segments.length; i += 2) {
    const stSeg = segments[i];
    const iterSeg = segments[i + 1];
    if (
      stSeg === '.' ||
      stSeg === '..' ||
      iterSeg === '.' ||
      iterSeg === '..' ||
      !SAFE_STAGE_ID_RE.test(stSeg) ||
      !ITERATION_DIR_RE.test(iterSeg)
    ) {
      throw new Error(`Invalid stage layer path: "${rawStagePath}".`);
    }
  }

  const normalizedStagePath = segments.join('/');
  const parentStagePath = segments.slice(0, -2).join('/');
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const targetDir = resolveStageDirectory(projectDir, normalizedStagePath);
  if (targetDir === projectDir) {
    throw new Error('Project Root cannot be deleted.');
  }

  const stat = await fs.lstat(targetDir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Invalid stage layer directory: "${normalizedStagePath}".`);
  }

  const deletedDescendantCount = await countStageIterations(targetDir);
  await fs.rm(targetDir, { recursive: true, force: true });

  // Clean up the enclosing St_* folder if this was its last iteration
  let cleanedParentContainer = false;
  const stageTypeDir = assertPathInside(projectDir, path.dirname(targetDir));
  if (stageTypeDir !== projectDir) {
    try {
      const remaining = await fs.readdir(stageTypeDir);
      if (remaining.length === 0) {
        await fs.rmdir(stageTypeDir);
        cleanedParentContainer = true;
      }
    } catch {
      // Ignore cleanup race / missing folder
    }
  }

  await syncProjectAuthorship(projectsDir, validName, { forceWrite: true });

  return {
    stagePath: normalizedStagePath,
    relativeToProject: path.relative(projectDir, targetDir),
    parentStagePath,
    deletedDescendantCount,
    cleanedParentContainer,
  };
}

export async function loadOverrideLayers(
  projectsDir: string,
  projectName: string,
  targetStagePath: string
): Promise<OverrideLayer[]> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const ancestors = buildAncestorStagePaths(targetStagePath);
  const layers: OverrideLayer[] = [];

  for (const anc of ancestors) {
    const dir = resolveStageDirectory(projectDir, anc);
    let entries: string[] = [];
    try {
      entries = await fs.readdir(dir);
    } catch {
      continue;
    }
    const ovFiles = entries
      .filter((name) => name.startsWith('Ov_') && (name.endsWith('.yaml') || name.endsWith('.yml')))
      .sort();

    let mergedRules: ScopedOverrideRules = {
      general: {},
      families: {},
      stages: {},
    };
    let usedFileName = 'Ov_settings.yaml';
    for (const ovName of ovFiles) {
      usedFileName = ovName;
      try {
        const raw = await fs.readFile(path.join(dir, ovName), 'utf8');
        const parsed = parseOverrideYamlDocument(YAML.parse(raw));
        mergedRules = mergeScopedOverrideRules(mergedRules, parsed);
      } catch {
        // Ignore malformed YAML file rather than crashing settings view
      }
    }

    if (hasAnyOverrideRule(mergedRules)) {
      layers.push({
        stagePath: anc,
        label: anc === '' ? 'Project Root' : anc,
        fileName: usedFileName,
        values: mergedRules.general,
        families: mergedRules.families,
        stages: mergedRules.stages,
      });
    }
  }

  return layers;
}

export async function getStageEffectiveSettings(
  projectsDir: string,
  projectName: string,
  targetStagePath: string,
  globalDefaults: SettingValueMap,
  registry: RegistryConfig = DEFAULT_REGISTRY,
  backendDefaultModels: Record<string, string> = {}
): Promise<EffectiveSettings> {
  const stageId = extractStageIdFromPath(targetStagePath);
  const templateResult = resolveStageTemplateChain(registry, stageId);
  const layers = await loadOverrideLayers(projectsDir, projectName, targetStagePath);

  const familyLabels: Record<string, string> = {};
  for (const fam of registry.families ?? []) {
    familyLabels[fam.id] = fam.label;
  }
  const stageLabels: Record<string, string> = {};
  for (const st of registry.stages) {
    stageLabels[st.id] = st.label;
  }

  return resolveEffectiveSettings(
    globalDefaults,
    targetStagePath,
    layers,
    templateResult.inheritanceChain,
    backendDefaultModels,
    {
      targetStageId: stageId ?? undefined,
      targetFamilyId: templateResult.familyId,
      familyLabels,
      stageLabels,
    }
  );
}

const SAFE_OVERRIDE_TARGET_ID_RE = /^[A-Za-z0-9_]+$/;

export async function saveStageOverride(
  projectsDir: string,
  projectName: string,
  targetScopePath: string,
  updates: SettingValueMap,
  rawTargetScope?: OverrideTarget,
  registry?: RegistryConfig
): Promise<{
  relativeToProject: string;
  values: SettingValueMap;
  rules: ScopedOverrideRules;
  targetScope: OverrideTarget;
}> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const scopeDir = resolveStageDirectory(projectDir, targetScopePath);
  await fs.mkdir(scopeDir, { recursive: true });
  const ovPath = assertPathInside(scopeDir, path.join(scopeDir, 'Ov_settings.yaml'));

  const targetScope = normalizeOverrideTarget(rawTargetScope);
  if (targetScope.kind === 'family') {
    if (!SAFE_OVERRIDE_TARGET_ID_RE.test(targetScope.id)) {
      throw new Error(`Invalid override family ID: ${targetScope.id}`);
    }
    if (
      registry?.families &&
      !registry.families.some((fam) => fam.id === targetScope.id)
    ) {
      throw new Error(`Unknown Stage Family for override: ${targetScope.id}`);
    }
  } else if (targetScope.kind === 'stage') {
    if (!SAFE_OVERRIDE_TARGET_ID_RE.test(targetScope.id)) {
      throw new Error(`Invalid override layer ID: ${targetScope.id}`);
    }
    if (
      registry &&
      !registry.stages.some((st) => st.id === targetScope.id)
    ) {
      throw new Error(`Unknown Stage Layer ID for override: ${targetScope.id}`);
    }
  }

  let rules: ScopedOverrideRules = {
    general: {},
    families: {},
    stages: {},
  };
  try {
    const raw = await fs.readFile(ovPath, 'utf8');
    rules = parseOverrideYamlDocument(YAML.parse(raw));
  } catch {
    rules = { general: {}, families: {}, stages: {} };
  }

  const applyUpdatesToMap = (bucket: SettingValueMap) => {
    for (const [k, v] of Object.entries(updates)) {
      if (k === 'stages' || k === 'families') continue;
      if (v === null || v === undefined || v === '') {
        delete bucket[k];
      } else {
        bucket[k] = v;
      }
    }
  };

  let targetBucket: SettingValueMap;
  if (targetScope.kind === 'family') {
    targetBucket = { ...(rules.families[targetScope.id] ?? {}) };
    applyUpdatesToMap(targetBucket);
    if (Object.keys(targetBucket).length === 0) {
      delete rules.families[targetScope.id];
    } else {
      rules.families[targetScope.id] = targetBucket;
    }
  } else if (targetScope.kind === 'stage') {
    targetBucket = { ...(rules.stages[targetScope.id] ?? {}) };
    applyUpdatesToMap(targetBucket);
    if (Object.keys(targetBucket).length === 0) {
      delete rules.stages[targetScope.id];
    } else {
      rules.stages[targetScope.id] = targetBucket;
    }
  } else {
    targetBucket = { ...rules.general };
    applyUpdatesToMap(targetBucket);
    rules.general = targetBucket;
  }

  const serialized = serializeOverrideRules(rules);
  if (Object.keys(serialized).length === 0) {
    await fs.rm(ovPath, { force: true });
  } else {
    await fs.writeFile(ovPath, YAML.stringify(serialized), 'utf8');
  }

  return {
    relativeToProject: path.relative(projectDir, ovPath),
    values: targetBucket,
    rules,
    targetScope,
  };
}

export async function listToolRuns(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawToolId: string,
  prefix: 'To_' | 'Sp_' = 'To_'
): Promise<SavedRunRecord[]> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const folderName = validateToolOrStepFolderName(rawToolId, prefix);
  const toolDir = assertPathInside(stageDir, path.join(stageDir, folderName));

  let iterEntries: Array<{ name: string; isDirectory: () => boolean }> = [];
  try {
    iterEntries = await fs.readdir(toolDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const runs: SavedRunRecord[] = [];
  const runDirs = iterEntries
    .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
    .sort((a, b) => Number(b.name) - Number(a.name));

  for (const runDir of runDirs) {
    const runPath = path.join(toolDir, runDir.name);
    try {
      const metaRaw = await fs.readFile(path.join(runPath, 'meta.yaml'), 'utf8');
      const output = await fs.readFile(path.join(runPath, 'output.md'), 'utf8').catch(() => '');
      const meta = (YAML.parse(metaRaw) ?? {}) as Partial<SavedRunRecord>;
      runs.push({
        runIndex: Number(runDir.name),
        folderName: `${folderName}/${runDir.name}`,
        toolId: rawToolId,
        prefix,
        status: meta.status ?? 'pending',
        createdAt: meta.createdAt ?? new Date().toISOString(),
        updatedAt: meta.updatedAt ?? meta.createdAt ?? new Date().toISOString(),
        backend: meta.backend ?? 'lorem_ipsum',
        model: meta.model ?? '',
        prompt: meta.prompt ?? '',
        output,
        hasWarning: Boolean(meta.hasWarning),
        warningReason: meta.warningReason,
        upwardWarning: meta.upwardWarning,
        stale: Boolean(meta.stale),
        staleReason: meta.staleReason,
        contextFiles: Array.isArray(meta.contextFiles) ? meta.contextFiles : [],
        messages: Array.isArray(meta.messages) ? meta.messages : [],
        tokenUsage: meta.tokenUsage ?? {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          maxContextTokens: 4096,
        },
        telemetry: meta.telemetry,
        artifacts: await hydrateRunArtifacts(
          projectDir,
          Array.isArray(meta.artifacts) ? meta.artifacts : undefined
        ),
      });
    } catch {
      // Skip incomplete folder
    }
  }

  return runs;
}

export async function saveToolRun(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawToolId: string,
  prefix: 'To_' | 'Sp_',
  record: Omit<SavedRunRecord, 'runIndex' | 'folderName'>,
  existingRunIndex?: number
): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const folderName = validateToolOrStepFolderName(rawToolId, prefix);
  const toolDir = assertPathInside(stageDir, path.join(stageDir, folderName));
  await fs.mkdir(toolDir, { recursive: true });

  let runIndex = existingRunIndex;
  if (runIndex === undefined || runIndex === null || Number.isNaN(runIndex)) {
    const entries = await fs.readdir(toolDir, { withFileTypes: true });
    const existingNums = entries
      .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
      .map((e) => Number(e.name));
    runIndex = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 0;
  }

  const runDir = assertPathInside(toolDir, path.join(toolDir, String(runIndex)));
  await fs.mkdir(runDir, { recursive: true });

  const specs = getStepArtifactSpecs(rawToolId, prefix);
  let artifactRecords = record.artifacts;
  if (specs.length > 0 && !record.hasWarning && record.output.trim().length > 0) {
    const extracted = extractGeneratedArtifacts(record.output, specs);
    artifactRecords = await writeRunArtifacts({
      projectDir,
      runDir,
      artifacts: extracted,
    });
  }

  const fullRecord: SavedRunRecord = {
    ...record,
    runIndex,
    folderName: `${folderName}/${runIndex}`,
    ...(artifactRecords && artifactRecords.length > 0 ? { artifacts: artifactRecords } : {}),
  };

  const outputPath = path.join(runDir, 'output.md');
  const previousText = await fs.readFile(outputPath, 'utf8').catch(() => '');
  const { output: _ignored, ...metaWithoutOutput } = fullRecord;
  const serializedMeta = {
    ...metaWithoutOutput,
    ...(metaWithoutOutput.artifacts
      ? { artifacts: metaWithoutOutput.artifacts.map(({ content: _c, ...rest }) => rest) }
      : {}),
  };
  await fs.writeFile(outputPath, record.output, 'utf8');
  await fs.writeFile(path.join(runDir, 'meta.yaml'), YAML.stringify(serializedMeta), 'utf8');

  const isManualAuthorRun = record.prompt.startsWith('[Author-written');
  await recordFileAuthorshipUpdate({
    projectsDir,
    projectName: validName,
    relativeToProject: normalizeRelativeProjectPath(path.relative(projectDir, outputPath)),
    previousText,
    nextText: record.output,
    editor: isManualAuthorRun ? 'human' : 'ai',
    fileKind: 'ai-run',
    replaceAll: true,
    model: isManualAuthorRun ? undefined : record.model,
    excludedFromTotals: record.status === 'rejected',
  });

  const hydratedArtifacts = await hydrateRunArtifacts(projectDir, fullRecord.artifacts);

  return {
    run: {
      ...fullRecord,
      ...(hydratedArtifacts.length > 0 ? { artifacts: hydratedArtifacts } : {}),
    },
    relativeToProject: path.relative(projectDir, runDir),
  };
}

export async function updateToolRunStatus(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawToolId: string,
  prefix: 'To_' | 'Sp_',
  runIndex: number,
  status: RunStatus,
  editedOutput?: string,
  upwardWarning?: UpwardWarning
): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const folderName = validateToolOrStepFolderName(rawToolId, prefix);
  const runDir = assertPathInside(stageDir, path.join(stageDir, folderName, String(runIndex)));

  const metaRaw = await fs.readFile(path.join(runDir, 'meta.yaml'), 'utf8');
  const currentOutput = await fs.readFile(path.join(runDir, 'output.md'), 'utf8');
  const meta = (YAML.parse(metaRaw) ?? {}) as SavedRunRecord;

  const finalOutput = editedOutput !== undefined ? editedOutput : currentOutput;

  // If the user edited the output and saved, re-extract run artifacts so promotions match the edit
  let nextArtifacts = meta.artifacts;
  const specs = getStepArtifactSpecs(rawToolId, prefix);
  if (editedOutput !== undefined && specs.length > 0 && finalOutput.trim().length > 0) {
    const extracted = extractGeneratedArtifacts(finalOutput, specs);
    nextArtifacts = await writeRunArtifacts({
      projectDir,
      runDir,
      artifacts: extracted,
    });
  }

  const updatedMeta: Omit<SavedRunRecord, 'output'> = {
    ...meta,
    runIndex,
    folderName: `${folderName}/${runIndex}`,
    status,
    upwardWarning: upwardWarning ?? meta.upwardWarning,
    updatedAt: new Date().toISOString(),
    ...(nextArtifacts && nextArtifacts.length > 0
      ? { artifacts: nextArtifacts.map(({ content: _c, ...rest }) => rest) }
      : {}),
  };

  const outputPath = path.join(runDir, 'output.md');
  if (editedOutput !== undefined) {
    await fs.writeFile(outputPath, finalOutput, 'utf8');
  }
  await fs.writeFile(path.join(runDir, 'meta.yaml'), YAML.stringify(updatedMeta), 'utf8');

  const relOutputPath = normalizeRelativeProjectPath(path.relative(projectDir, outputPath));
  if (editedOutput !== undefined) {
    await recordFileAuthorshipUpdate({
      projectsDir,
      projectName: validName,
      relativeToProject: relOutputPath,
      previousText: currentOutput,
      nextText: finalOutput,
      editor: 'human',
      fileKind: 'ai-run',
      excludedFromTotals: status === 'rejected',
    });
  } else {
    await updateRunAuthorshipExclusion({
      projectsDir,
      projectName: validName,
      relativeOutputPath: relOutputPath,
      excluded: status === 'rejected',
    });
  }

  const hydratedArtifacts = await hydrateRunArtifacts(projectDir, updatedMeta.artifacts);

  return {
    run: {
      ...updatedMeta,
      ...(hydratedArtifacts.length > 0 ? { artifacts: hydratedArtifacts } : {}),
      output: finalOutput,
    },
    relativeToProject: path.relative(projectDir, runDir),
  };
}

export async function dismissRunUpwardWarning(
  projectsDir: string,
  projectName: string,
  stagePath: string,
  rawToolId: string,
  prefix: 'To_' | 'Sp_',
  runIndex: number
): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, stagePath);
  const folderName = validateToolOrStepFolderName(rawToolId, prefix);
  const runDir = assertPathInside(stageDir, path.join(stageDir, folderName, String(runIndex)));
  const metaPath = path.join(runDir, 'meta.yaml');
  const meta = (YAML.parse(await fs.readFile(metaPath, 'utf8')) ?? {}) as SavedRunRecord;
  const output = await fs.readFile(path.join(runDir, 'output.md'), 'utf8').catch(() => '');

  const updatedWarning: UpwardWarning | undefined = meta.upwardWarning
    ? { ...meta.upwardWarning, dismissed: true, dismissedAt: new Date().toISOString() }
    : undefined;

  const updatedMeta: Omit<SavedRunRecord, 'output'> = {
    ...meta,
    runIndex,
    folderName: `${folderName}/${runIndex}`,
    upwardWarning: updatedWarning,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(metaPath, YAML.stringify(updatedMeta), 'utf8');
  return {
    run: { ...updatedMeta, output },
    relativeToProject: path.relative(projectDir, runDir),
  };
}

export async function updateToolRunMessageExclusion(params: {
  projectsDir: string;
  projectName: string;
  stagePath: string;
  rawToolId: string;
  prefix: 'To_' | 'Sp_';
  runIndex: number;
  messageIndex?: number;
  excluded: boolean;
}): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(params.projectName);
  const projectDir = assertPathInside(params.projectsDir, path.join(params.projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, params.stagePath);
  const folderName = validateToolOrStepFolderName(params.rawToolId, params.prefix);
  const runDir = assertPathInside(stageDir, path.join(stageDir, folderName, String(params.runIndex)));
  const metaPath = path.join(runDir, 'meta.yaml');
  const meta = (YAML.parse(await fs.readFile(metaPath, 'utf8')) ?? {}) as SavedRunRecord;
  const output = await fs.readFile(path.join(runDir, 'output.md'), 'utf8').catch(() => '');

  const currentMessages = Array.isArray(meta.messages) ? meta.messages : [];
  let updatedMessages = currentMessages;

  if (params.messageIndex === undefined) {
    updatedMessages = currentMessages.map((msg) => {
      if (params.excluded) {
        return { ...msg, excludedFromHistory: true };
      }
      const next = { ...msg };
      delete next.excludedFromHistory;
      return next;
    });
  } else {
    if (
      !Number.isInteger(params.messageIndex) ||
      params.messageIndex < 0 ||
      params.messageIndex >= currentMessages.length
    ) {
      throw new Error(`Invalid message index ${params.messageIndex}.`);
    }
    updatedMessages = currentMessages.map((msg, idx) => {
      if (idx !== params.messageIndex) return msg;
      if (params.excluded) {
        return { ...msg, excludedFromHistory: true };
      }
      const next = { ...msg };
      delete next.excludedFromHistory;
      return next;
    });
  }

  const updatedMeta: Omit<SavedRunRecord, 'output'> = {
    ...meta,
    runIndex: params.runIndex,
    folderName: `${folderName}/${params.runIndex}`,
    messages: updatedMessages,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(metaPath, YAML.stringify(updatedMeta), 'utf8');
  return {
    run: { ...updatedMeta, output },
    relativeToProject: path.relative(projectDir, runDir),
  };
}

