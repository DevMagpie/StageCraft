import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type {
  BeatDefinition,
  BeatSlotState,
  BeatWorkspaceState,
  DownstreamChangeMode,
  RunStatus,
  SavedRunRecord,
  UpwardWarning,
} from '../src/shared/types.ts';
import {
  assertPathInside,
  ITERATION_DIR_RE,
  resolveStageDirectory,
  validateProjectName,
} from './pathSafety.ts';
import {
  normalizeRelativeProjectPath,
  recordAssembledSceneAuthorship,
  recordFileAuthorshipUpdate,
  updateRunAuthorshipExclusion,
} from './authorship.ts';
import { stripThinkTags } from '../src/shared/thinkTags.ts';

const BEAT_TOOL_FOLDER = 'Sp_12_DraftBeat';

export const DEFAULT_STORY_BEATS: BeatDefinition[] = [
  {
    index: 0,
    title: 'Arrival at the Observatory Pier',
    intent: 'Establish fog-bound Port Veridian atmosphere and Maren approaching the tidal station before dawn.',
    activeCharacters: ['Maren Solis'],
    cues: ['wet basalt steps', 'muffled foghorn', 'brass lantern'],
    targetWords: 180,
  },
  {
    index: 1,
    title: 'The Anomalous Hydrophone Reading',
    intent: 'Maren checks the overnight drum chart and spots a repeating rhythmic pulse beneath the harbor floor.',
    activeCharacters: ['Maren Solis'],
    cues: ['ink stylus scratch', 'three-beat interval', 'cold coffee'],
    targetWords: 200,
  },
  {
    index: 2,
    title: 'Captain Vane’s Warning',
    intent: 'Capt. Tomas Vane arrives off-schedule and reacts uneasily to the chart, hinting at a submerged wreck.',
    activeCharacters: ['Maren Solis', 'Capt. Tomas Vane'],
    cues: ['salt-stained oilskin', 'unspoken history', 'tight silence'],
    targetWords: 220,
  },
];

export function resolveParentScenePath(st12StagePath: string): string {
  const segs = st12StagePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  // Expect .../St_12/<iter>
  if (segs.length >= 2 && segs[segs.length - 2] === 'St_12') {
    return segs.slice(0, -2).join('/');
  }
  return segs.slice(0, -1).join('/');
}

export function resolveDirectParentStagePath(stagePath: string): string {
  const segs = stagePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (segs.length >= 2 && segs[segs.length - 2].startsWith('St_')) {
    return segs.slice(0, -2).join('/');
  }
  return '';
}

export function buildDeltaWarning(params: {
  sourceStagePath: string;
  targetStagePath: string;
  targetLabel: string;
  summary: string;
}): UpwardWarning {
  return {
    targetStagePath: params.targetStagePath,
    targetLabel: params.targetLabel,
    summary: params.summary,
    dismissed: false,
  };
}

export function parseBeatsFromYaml(raw: string): BeatDefinition[] {
  const parsed = YAML.parse(raw) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { beats?: unknown[] }).beats)
      ? (parsed as { beats: unknown[] }).beats
      : [];

  const result: BeatDefinition[] = [];
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const beat: BeatDefinition = {
      index: typeof obj.index === 'number' ? obj.index : idx,
      title: String(obj.title ?? `Beat ${idx}`),
      intent: String(obj.intent ?? obj.summary ?? ''),
    };
    if (Array.isArray(obj.activeCharacters)) {
      beat.activeCharacters = obj.activeCharacters.map(String);
    }
    if (Array.isArray(obj.cues)) {
      beat.cues = obj.cues.map(String);
    }
    if (typeof obj.targetWords === 'number') {
      beat.targetWords = obj.targetWords;
    }
    result.push(beat);
  }
  return result.sort((a, b) => a.index - b.index);
}

export async function loadSiblingBeats(
  projectsDir: string,
  projectName: string,
  st12StagePath: string
): Promise<{ beats: BeatDefinition[]; beatsSourcePath: string }> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const sceneParent = resolveParentScenePath(st12StagePath);
  const st11Path = sceneParent ? `${sceneParent}/St_11/0` : 'St_11/0';
  const beatsFile = path.join(
    resolveStageDirectory(projectDir, st11Path),
    'story_beats.yaml'
  );

  try {
    const raw = await fs.readFile(beatsFile, 'utf8');
    const beats = parseBeatsFromYaml(raw);
    if (beats.length > 0) {
      return { beats, beatsSourcePath: `${st11Path}/story_beats.yaml` };
    }
  } catch {
    // Fallback below: check local beats.yaml inside St_12 stage folder
  }

  const localFile = path.join(resolveStageDirectory(projectDir, st12StagePath), 'story_beats.yaml');
  try {
    const raw = await fs.readFile(localFile, 'utf8');
    const beats = parseBeatsFromYaml(raw);
    if (beats.length > 0) {
      return { beats, beatsSourcePath: `${st12StagePath}/story_beats.yaml` };
    }
  } catch {
    // Create default starter beats in St_12 if none exist in St_11
  }

  return {
    beats: DEFAULT_STORY_BEATS,
    beatsSourcePath: `${st11Path}/story_beats.yaml (default template)`,
  };
}

function validateBeatIndex(beatIndex: number): number {
  if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex > 500) {
    throw new Error(`Invalid beat index: ${beatIndex}`);
  }
  return beatIndex;
}

async function readBeatRuns(beatDir: string, beatIndex: number): Promise<SavedRunRecord[]> {
  const toolDir = path.join(beatDir, BEAT_TOOL_FOLDER);
  let entries: Array<{ name: string; isDirectory: () => boolean }> = [];
  try {
    entries = await fs.readdir(toolDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const runDirs = entries
    .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
    .sort((a, b) => Number(b.name) - Number(a.name));

  const runs: SavedRunRecord[] = [];
  for (const runDir of runDirs) {
    const runPath = path.join(toolDir, runDir.name);
    try {
      const metaRaw = await fs.readFile(path.join(runPath, 'meta.yaml'), 'utf8');
      const output = await fs.readFile(path.join(runPath, 'output.md'), 'utf8').catch(() => '');
      const meta = (YAML.parse(metaRaw) ?? {}) as Partial<SavedRunRecord>;
      runs.push({
        runIndex: Number(runDir.name),
        folderName: `${beatIndex}/${BEAT_TOOL_FOLDER}/${runDir.name}`,
        toolId: BEAT_TOOL_FOLDER,
        prefix: 'Sp_',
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
      });
    } catch {
      // Skip incomplete folder
    }
  }
  return runs;
}

export async function getBeatWorkspaceState(
  projectsDir: string,
  projectName: string,
  st12StagePath: string
): Promise<BeatWorkspaceState> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const st12Dir = resolveStageDirectory(projectDir, st12StagePath);
  const { beats, beatsSourcePath } = await loadSiblingBeats(
    projectsDir,
    projectName,
    st12StagePath
  );

  const slots: BeatSlotState[] = [];
  const missingOrStaleIndices: number[] = [];
  const upwardWarnings: BeatWorkspaceState['upwardWarnings'] = [];

  for (const beat of beats) {
    const beatDir = assertPathInside(st12Dir, path.join(st12Dir, String(beat.index)));
    const runs = await readBeatRuns(beatDir, beat.index);
    const activeRun =
      runs.find((r) => r.status === 'accepted') ??
      runs.find((r) => r.status === 'pending') ??
      null;

    let status: BeatSlotState['status'] = 'empty';
    if (activeRun) {
      if (activeRun.prompt.startsWith('[Author-written')) {
        status = activeRun.status === 'rejected' ? 'rejected' : 'manual';
      } else {
        status = activeRun.status;
      }
    } else if (runs.length > 0) {
      status = 'rejected';
    }

    const stale = Boolean(activeRun?.stale);
    if (status === 'empty' || status === 'rejected' || stale) {
      missingOrStaleIndices.push(beat.index);
    }

    for (const run of runs) {
      if (run.upwardWarning && !run.upwardWarning.dismissed) {
        upwardWarnings.push({
          beatIndex: beat.index,
          runIndex: run.runIndex,
          warning: run.upwardWarning,
        });
      }
    }

    slots.push({
      beat,
      status,
      activeRun,
      runs,
      stale,
      staleReason: activeRun?.staleReason,
      upwardWarning:
        activeRun?.upwardWarning && !activeRun.upwardWarning.dismissed
          ? activeRun.upwardWarning
          : null,
    });
  }

  const assembledProse = await fs
    .readFile(path.join(st12Dir, 'scene_assembled.md'), 'utf8')
    .catch(() => '');
  const deltaSummary = await fs
    .readFile(path.join(st12Dir, 'scene_delta.md'), 'utf8')
    .catch(() => '');

  return {
    stagePath: st12StagePath,
    beatsSourcePath,
    beats: slots,
    assembledProse,
    deltaSummary,
    missingOrStaleIndices,
    upwardWarnings,
  };
}

export async function writeBeatRun(
  projectsDir: string,
  projectName: string,
  st12StagePath: string,
  beatIndex: number,
  record: Omit<SavedRunRecord, 'runIndex' | 'folderName' | 'toolId' | 'prefix'>
): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const idx = validateBeatIndex(beatIndex);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const st12Dir = resolveStageDirectory(projectDir, st12StagePath);
  const toolDir = assertPathInside(
    st12Dir,
    path.join(st12Dir, String(idx), BEAT_TOOL_FOLDER)
  );
  await fs.mkdir(toolDir, { recursive: true });

  const entries = await fs.readdir(toolDir, { withFileTypes: true });
  const nums = entries
    .filter((e) => e.isDirectory() && ITERATION_DIR_RE.test(e.name))
    .map((e) => Number(e.name));
  const runIndex = nums.length > 0 ? Math.max(...nums) + 1 : 0;

  const runDir = assertPathInside(toolDir, path.join(toolDir, String(runIndex)));
  await fs.mkdir(runDir, { recursive: true });

  const fullRecord: SavedRunRecord = {
    ...record,
    runIndex,
    folderName: `${idx}/${BEAT_TOOL_FOLDER}/${runIndex}`,
    toolId: BEAT_TOOL_FOLDER,
    prefix: 'Sp_',
  };

  const outputPath = path.join(runDir, 'output.md');
  const { output: _omitted, ...metaOnly } = fullRecord;
  await fs.writeFile(outputPath, record.output, 'utf8');
  await fs.writeFile(path.join(runDir, 'meta.yaml'), YAML.stringify(metaOnly), 'utf8');

  const isManualBeat = record.prompt.startsWith('[Author-written');
  await recordFileAuthorshipUpdate({
    projectsDir,
    projectName: validName,
    relativeToProject: normalizeRelativeProjectPath(path.relative(projectDir, outputPath)),
    previousText: '',
    nextText: record.output,
    editor: isManualBeat ? 'human' : 'ai',
    fileKind: 'beat-prose',
    replaceAll: true,
    model: isManualBeat ? undefined : record.model,
    excludedFromTotals: record.status === 'rejected',
  });

  return {
    run: fullRecord,
    relativeToProject: path.relative(projectDir, runDir),
  };
}

export async function updateBeatRunMeta(
  projectsDir: string,
  projectName: string,
  st12StagePath: string,
  beatIndex: number,
  runIndex: number,
  patch: Partial<{
    status: RunStatus;
    stale: boolean;
    staleReason: string | undefined;
    output: string;
    upwardWarning: UpwardWarning;
  }>
): Promise<{ run: SavedRunRecord; relativeToProject: string }> {
  const validName = validateProjectName(projectName);
  const idx = validateBeatIndex(beatIndex);
  const rIdx = validateBeatIndex(runIndex);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const st12Dir = resolveStageDirectory(projectDir, st12StagePath);
  const runDir = assertPathInside(
    st12Dir,
    path.join(st12Dir, String(idx), BEAT_TOOL_FOLDER, String(rIdx))
  );

  const metaPath = path.join(runDir, 'meta.yaml');
  const outPath = path.join(runDir, 'output.md');
  const meta = (YAML.parse(await fs.readFile(metaPath, 'utf8')) ?? {}) as Partial<SavedRunRecord>;
  const existingOutput = await fs.readFile(outPath, 'utf8').catch(() => '');
  const finalOutput = patch.output !== undefined ? patch.output : existingOutput;

  const updatedMeta: Omit<SavedRunRecord, 'output'> = {
    runIndex: rIdx,
    folderName: `${idx}/${BEAT_TOOL_FOLDER}/${rIdx}`,
    toolId: BEAT_TOOL_FOLDER,
    prefix: 'Sp_',
    status: patch.status ?? meta.status ?? 'pending',
    createdAt: meta.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    backend: meta.backend ?? 'lorem_ipsum',
    model: meta.model ?? '',
    prompt: meta.prompt ?? '',
    hasWarning: Boolean(meta.hasWarning),
    warningReason: meta.warningReason,
    upwardWarning: patch.upwardWarning ?? meta.upwardWarning,
    stale: patch.stale !== undefined ? patch.stale : Boolean(meta.stale),
    staleReason:
      'staleReason' in patch ? patch.staleReason : meta.staleReason,
    contextFiles: Array.isArray(meta.contextFiles) ? meta.contextFiles : [],
    messages: Array.isArray(meta.messages) ? meta.messages : [],
    tokenUsage: meta.tokenUsage ?? {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      maxContextTokens: 4096,
    },
  };

  if (patch.output !== undefined) {
    await fs.writeFile(outPath, finalOutput, 'utf8');
  }
  await fs.writeFile(metaPath, YAML.stringify(updatedMeta), 'utf8');

  const relOutPath = normalizeRelativeProjectPath(path.relative(projectDir, outPath));
  if (patch.output !== undefined) {
    await recordFileAuthorshipUpdate({
      projectsDir,
      projectName: validName,
      relativeToProject: relOutPath,
      previousText: existingOutput,
      nextText: finalOutput,
      editor: 'human',
      fileKind: 'beat-prose',
      excludedFromTotals: updatedMeta.status === 'rejected',
    });
  } else if (patch.status !== undefined) {
    await updateRunAuthorshipExclusion({
      projectsDir,
      projectName: validName,
      relativeOutputPath: relOutPath,
      excluded: updatedMeta.status === 'rejected',
    });
  }

  return {
    run: { ...updatedMeta, output: finalOutput },
    relativeToProject: path.relative(projectDir, runDir),
  };
}

export async function applyDownstreamBeatChange(
  projectsDir: string,
  projectName: string,
  st12StagePath: string,
  fromBeatIndex: number,
  mode: DownstreamChangeMode
): Promise<{
  affectedBeats: number[];
  deltaWritten: boolean;
  changedPaths: string[];
  summary: string;
}> {
  const validName = validateProjectName(projectName);
  const idx = validateBeatIndex(fromBeatIndex);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const st12Dir = resolveStageDirectory(projectDir, st12StagePath);
  const ws = await getBeatWorkspaceState(projectsDir, projectName, st12StagePath);
  const laterSlots = ws.beats.filter((s) => s.beat.index > idx && s.activeRun);

  const affectedBeats: number[] = [];
  const changedPaths: string[] = [];
  let deltaWritten = false;

  if (mode === 'reset_later') {
    // Archive active later runs as `status: rejected` so drafts remain preserved & recoverable in Saved Runs
    for (const slot of laterSlots) {
      if (!slot.activeRun) continue;
      const updated = await updateBeatRunMeta(
        projectsDir,
        projectName,
        st12StagePath,
        slot.beat.index,
        slot.activeRun.runIndex,
        {
          status: 'rejected',
          stale: false,
          staleReason: undefined,
        }
      );
      affectedBeats.push(slot.beat.index);
      changedPaths.push(updated.relativeToProject);
    }
    return {
      affectedBeats,
      deltaWritten,
      changedPaths,
      summary:
        affectedBeats.length > 0
          ? `Archived beats ${affectedBeats.join(', ')} as rejected so they can be regenerated (drafts preserved).`
          : 'No later active beats to reset.',
    };
  }

  if (mode === 'mark_stale') {
    for (const slot of laterSlots) {
      if (!slot.activeRun) continue;
      const updated = await updateBeatRunMeta(
        projectsDir,
        projectName,
        st12StagePath,
        slot.beat.index,
        slot.activeRun.runIndex,
        {
          stale: true,
          staleReason: `Beat ${idx} was changed or regenerated; review continuity.`,
        }
      );
      affectedBeats.push(slot.beat.index);
      changedPaths.push(updated.relativeToProject);
    }
    return {
      affectedBeats,
      deltaWritten,
      changedPaths,
      summary:
        affectedBeats.length > 0
          ? `Marked beats ${affectedBeats.join(', ')} as stale for review.`
          : 'No later active beats to mark stale.',
    };
  }

  if (mode === 'resummarize_only') {
    const deltaPath = assertPathInside(st12Dir, path.join(st12Dir, 'scene_delta.md'));
    const lines = [
      `# Scene Delta Summary`,
      ``,
      `Updated after Beat ${idx} changed at ${new Date().toISOString()}.`,
      `Later beats (${laterSlots.map((s) => s.beat.index).join(', ') || 'none'}) were preserved without regeneration.`,
      ``,
      `## Current Beat Status`,
      ...ws.beats.map(
        (s) => `- Beat ${s.beat.index} (${s.beat.title}): ${s.status}${s.stale ? ' [stale]' : ''}`
      ),
    ];
    await fs.writeFile(deltaPath, lines.join('\n') + '\n', 'utf8');
    changedPaths.push(path.relative(projectDir, deltaPath));
    deltaWritten = true;
    return {
      affectedBeats: laterSlots.map((s) => s.beat.index),
      deltaWritten,
      changedPaths,
      summary: `Re-ran scene summarization into scene_delta.md without modifying later beats.`,
    };
  }

  // mode === 'ignore' ("Trust me")
  for (const slot of laterSlots) {
    if (!slot.activeRun || !slot.activeRun.stale) continue;
    const updated = await updateBeatRunMeta(
      projectsDir,
      projectName,
      st12StagePath,
      slot.beat.index,
      slot.activeRun.runIndex,
      {
        stale: false,
        staleReason: undefined,
      }
    );
    affectedBeats.push(slot.beat.index);
    changedPaths.push(updated.relativeToProject);
  }
  return {
    affectedBeats,
    deltaWritten,
    changedPaths,
    summary: `Ignored downstream change impact after Beat ${idx}; later beats remain untouched.`,
  };
}

export async function assembleSceneProse(
  projectsDir: string,
  projectName: string,
  st12StagePath: string
): Promise<{
  assembledProse: string;
  deltaSummary: string;
  missingOrStaleIndices: number[];
  changedPaths: string[];
}> {
  const validName = validateProjectName(projectName);
  const projectDir = assertPathInside(projectsDir, path.join(projectsDir, validName));
  const st12Dir = resolveStageDirectory(projectDir, st12StagePath);
  const ws = await getBeatWorkspaceState(projectsDir, projectName, st12StagePath);

  const sections: string[] = [];
  for (const slot of ws.beats) {
    if (slot.activeRun && slot.activeRun.status !== 'rejected') {
      const marker = slot.stale ? '<!-- STALE: review continuity -->\n' : '';
      const cleanBeat = stripThinkTags(slot.activeRun.output).trim();
      if (cleanBeat) {
        sections.push(`${marker}${cleanBeat}`);
      } else {
        sections.push(`<!-- Beat ${slot.beat.index} (${slot.beat.title}): no visible prose output -->`);
      }
    } else {
      sections.push(`<!-- Beat ${slot.beat.index} (${slot.beat.title}): not yet drafted -->`);
    }
  }

  const assembledProse = sections.join('\n\n') + '\n';
  const assembledPath = assertPathInside(st12Dir, path.join(st12Dir, 'scene_assembled.md'));
  await fs.writeFile(assembledPath, assembledProse, 'utf8');

  const deltaLines = [
    `# Scene Delta Summary`,
    ``,
    `Assembled from ${st12StagePath} at ${new Date().toISOString()}.`,
    `Total beats: ${ws.beats.length}`,
    `Missing/stale beats: ${
      ws.missingOrStaleIndices.length > 0 ? ws.missingOrStaleIndices.join(', ') : 'none'
    }`,
    `Active upward warnings: ${ws.upwardWarnings.length}`,
  ];
  const deltaSummary = deltaLines.join('\n') + '\n';
  const deltaPath = assertPathInside(st12Dir, path.join(st12Dir, 'scene_delta.md'));
  await fs.writeFile(deltaPath, deltaSummary, 'utf8');

  const activeBeatOutputPaths: string[] = [];
  for (const slot of ws.beats) {
    if (slot.activeRun && slot.activeRun.status !== 'rejected') {
      const beatRel = `${st12StagePath}/${slot.activeRun.folderName}/output.md`;
      activeBeatOutputPaths.push(beatRel);
    }
  }
  await recordAssembledSceneAuthorship({
    projectsDir,
    projectName: validName,
    st12StagePath,
    activeBeatOutputPaths,
  });

  return {
    assembledProse,
    deltaSummary,
    missingOrStaleIndices: ws.missingOrStaleIndices,
    changedPaths: [
      path.relative(projectDir, assembledPath),
      path.relative(projectDir, deltaPath),
      'authorship.yaml',
    ],
  };
}
