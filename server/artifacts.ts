import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ArtifactSpec,
  BeatDefinition,
  RunArtifactRecord,
  SavedRunRecord,
} from '../src/shared/types.ts';
import { parseMissingInfoNotice } from '../src/shared/layerNotesContext.ts';
import {
  assertPathInside,
  resolveStageDirectory,
  validateFileName,
  validateProjectName,
  validateToolOrStepFolderName,
} from './pathSafety.ts';
import { normalizeRelativeProjectPath, recordFileAuthorshipUpdate } from './authorship.ts';
import { stripThinkTags } from '../src/shared/thinkTags.ts';

/**
 * Explicit artifact handoff contracts for every AI step across St_0–St_12 and St_Diag.
 * When a step completes, its artifacts are extracted, validated, saved under
 * `<runDir>/artifacts/<fileName>`, and promoted to `<stageDir>/<fileName>` on
 * acceptance (or manual promotion) so downstream layers can consume them directly.
 */
export const STEP_ARTIFACT_CONTRACTS: Record<string, ArtifactSpec[]> = {
  // St_0 — Premise, Intent & Style
  Sp_0_PremiseInterview: [
    {
      fileName: 'premise.md',
      label: 'Premise & Intent Brief',
      format: 'markdown',
      description: 'Core premise, genre promise, central themes, audience, and ending intent.',
      downstreamLayers: ['St_1'],
      primary: true,
    },
  ],
  Sp_0_StyleSheet: [
    {
      fileName: 'style_guide.md',
      label: 'Style Guide',
      format: 'markdown',
      description: 'POV, tense, tone, prose guardrails, and taboo patterns.',
      downstreamLayers: ['St_1', 'St_12'],
      primary: true,
    },
  ],
  Sp_0_FreezeCheck: [
    {
      fileName: 'foundation_audit.md',
      label: 'Foundation Freeze Audit',
      format: 'markdown',
      description: 'Contradiction check across premise, tone, audience, and style sheet.',
      downstreamLayers: ['St_1'],
      primary: true,
    },
  ],

  // St_1 — Macro Outline
  Sp_1_MacroArc: [
    {
      fileName: 'macro_narrative.md',
      label: 'Macro Narrative Outline',
      format: 'markdown',
      description: 'Major movements, reversals, climax, and series hooks.',
      downstreamLayers: ['St_2', 'St_4'],
      primary: true,
    },
  ],
  Sp_1_CorePillars: [
    {
      fileName: 'world_pillars.md',
      label: 'Core World Pillars',
      format: 'markdown',
      description: 'Non-negotiable world rules, constraints, and macro conflicts.',
      downstreamLayers: ['St_3', 'St_4'],
      primary: true,
    },
  ],
  Sp_1_CohesionReview: [
    {
      fileName: 'macro_cohesion_review.md',
      label: 'Macro Cohesion Review',
      format: 'markdown',
      description: 'Feasibility audit comparing the macro outline against core world pillars.',
      downstreamLayers: ['St_2', 'St_3', 'St_4'],
      primary: true,
    },
  ],

  // St_2 — High-Level Plot Points
  Sp_2_PlotPointDraft: [
    {
      fileName: 'plot_points.md',
      label: 'High-Level Plot Points',
      format: 'markdown',
      description: 'Ordered story-wide milestones with cause/effect and setup/payoff links.',
      downstreamLayers: ['St_4', 'St_5'],
      primary: true,
    },
  ],
  Sp_2_SubplotWeave: [
    {
      fileName: 'subplots.md',
      label: 'Subplot Weave',
      format: 'markdown',
      description: 'Secondary arcs and foreshadowing threads aligned to macro milestones.',
      downstreamLayers: ['St_4', 'St_5'],
      primary: true,
    },
  ],
  Sp_2_DeltaSync: [
    {
      fileName: 'plot_points.md',
      label: 'Updated Plot Points',
      format: 'markdown',
      description: 'Revised high-level milestones incorporating arc drift or altered payoffs.',
      downstreamLayers: ['St_4', 'St_5'],
      primary: true,
    },
    {
      fileName: 'macro_delta.md',
      label: 'Macro Delta Summary',
      format: 'markdown',
      description: 'Summary of milestone changes absorbed from completed arcs.',
      downstreamLayers: ['St_4'],
    },
  ],

  // St_3 — High-Level World Building
  Sp_3_WorldIndex: [
    {
      fileName: 'world_index.md',
      label: 'World Index',
      format: 'markdown',
      description: 'Canonical locations, factions, rules, and chronology.',
      downstreamLayers: ['St_6', 'St_9'],
      primary: true,
    },
  ],
  Sp_3_CoreCharacterList: [
    {
      fileName: 'core_characters.md',
      label: 'Core Character List',
      format: 'markdown',
      description:
        'Minimal character roster containing only name, role(s), core relationships, and 1–2 sentence essentials per character.',
      downstreamLayers: ['St_3', 'St_6', 'St_9'],
      primary: true,
    },
  ],
  Sp_3_CharacterExpansion: [
    {
      fileName: 'char_profile.md',
      label: 'Expanded Character Profile',
      format: 'markdown',
      description:
        'Expanded dedicated dossier for a single character (use Character Studio to save directly as char_<name>.md).',
      downstreamLayers: ['St_3', 'St_6', 'St_9'],
      primary: true,
    },
  ],
  Sp_3_IntegrationReview: [
    {
      fileName: 'character_integration_review.md',
      label: 'Integration Review Notes',
      format: 'markdown',
      description:
        'One-to-one pairwise discrepancy notes comparing one character file against one other character file.',
      downstreamLayers: ['St_3'],
      primary: true,
    },
  ],
  Sp_3_CharacterRevision: [
    {
      fileName: 'char_revision_notes.md',
      label: 'Character Revision (Future)',
      format: 'markdown',
      description:
        'Planned future step for applying integration review notes back into individual character files.',
      downstreamLayers: ['St_6', 'St_9'],
      primary: true,
    },
  ],
  Sp_3_CanonAudit: [
    {
      fileName: 'canon_audit.md',
      label: 'Canon Audit',
      format: 'markdown',
      description: 'Continuity check and reconciliation log for canon deltas promoted from arcs.',
      downstreamLayers: ['St_6', 'St_9'],
      primary: true,
    },
  ],

  // St_4 — Arc Outline
  Sp_4_ArcScope: [
    {
      fileName: 'arc_scope.md',
      label: 'Arc Scope Contract',
      format: 'markdown',
      description: 'Entry state, exit state, central question, and covered St_2 milestones.',
      downstreamLayers: ['St_5', 'St_6', 'St_7'],
      primary: true,
    },
    {
      fileName: 'arc_outline.md',
      label: 'Arc Outline Summary',
      format: 'markdown',
      description: 'High-level arc framing notes ready for drafting and chapter planning.',
      downstreamLayers: ['St_5', 'St_7'],
    },
  ],
  Sp_4_ArcDraft: [
    {
      fileName: 'arc_outline.md',
      label: 'Arc Narrative Outline',
      format: 'markdown',
      description: 'Full arc outline bridging entry state to exit state.',
      downstreamLayers: ['St_5', 'St_6', 'St_7'],
      primary: true,
    },
  ],
  Sp_4_ArcCloseout: [
    {
      fileName: 'arc_closeout.md',
      label: 'Arc Closeout Summary',
      format: 'markdown',
      description: 'Final outcomes once the arc’s chapters conclude.',
      downstreamLayers: ['St_7'],
      primary: true,
    },
    {
      fileName: 'arc_delta.md',
      label: 'Arc Delta Notes',
      format: 'markdown',
      description: 'Changes to promote upward to St_2 plot points and St_3 canon.',
      downstreamLayers: ['St_2', 'St_3'],
    },
  ],

  // St_5 — Arc-Level Plot Points
  Sp_5_BeatSequence: [
    {
      fileName: 'arc_plot_points.md',
      label: 'Arc Plot Points',
      format: 'markdown',
      description: 'Sequenced arc milestones mapped back to parent St_2 plot points.',
      downstreamLayers: ['St_7', 'St_8'],
      primary: true,
    },
  ],
  Sp_5_TensionCheck: [
    {
      fileName: 'arc_tension_review.md',
      label: 'Arc Tension & Causality Review',
      format: 'markdown',
      description: 'Escalation, causality, and character agency audit for the arc.',
      downstreamLayers: ['St_7', 'St_8'],
      primary: true,
    },
  ],
  Sp_5_DeltaSync: [
    {
      fileName: 'arc_plot_points.md',
      label: 'Updated Arc Plot Points',
      format: 'markdown',
      description: 'Revised arc milestones after chapter divergence.',
      downstreamLayers: ['St_7', 'St_8'],
      primary: true,
    },
    {
      fileName: 'arc_delta.md',
      label: 'Arc Delta Log',
      format: 'markdown',
      description: 'Summary of updated beats and upward ripple flags.',
      downstreamLayers: ['St_2', 'St_7'],
    },
  ],

  // St_6 — Arc-Level World Building
  Sp_6_ExtractCastAndLore: [
    {
      fileName: 'arc_characters.md',
      label: 'Arc Cast Roster',
      format: 'markdown',
      description: 'Scoped character entries drawn from St_3 for this arc.',
      downstreamLayers: ['St_9'],
      primary: true,
    },
    {
      fileName: 'arc_lore.md',
      label: 'Arc Lore & Locations',
      format: 'markdown',
      description: 'Relevant St_3 world rules/locations plus newly flagged arc entities.',
      downstreamLayers: ['St_9'],
    },
  ],
  Sp_6_ArcStateNotes: [
    {
      fileName: 'arc_state_notes.md',
      label: 'Arc State Notes',
      format: 'markdown',
      description: 'Starting attitudes, injuries, secrets known, and setting states.',
      downstreamLayers: ['St_9'],
      primary: true,
    },
  ],
  Sp_6_PromoteDeltas: [
    {
      fileName: 'arc_canon_deltas.md',
      label: 'Promoted Canon Deltas',
      format: 'markdown',
      description: 'Permanent canon changes packaged for review in St_3.',
      downstreamLayers: ['St_3', 'St_9'],
      primary: true,
    },
  ],

  // St_7 — Chapter Outline
  Sp_7_ChapterPlan: [
    {
      fileName: 'chapter_outline.md',
      label: 'Chapter Outline',
      format: 'markdown',
      description: 'Chapter goal, POV, setting, emotional shift, and assigned St_5 points.',
      downstreamLayers: ['St_8', 'St_9', 'St_10'],
      primary: true,
    },
  ],
  Sp_7_HookAndTransition: [
    {
      fileName: 'chapter_transitions.md',
      label: 'Hooks & Transitions',
      format: 'markdown',
      description: 'Opening hook, closing beat, and prior-chapter handoff notes.',
      downstreamLayers: ['St_8', 'St_10'],
      primary: true,
    },
  ],
  Sp_7_ChapterCloseout: [
    {
      fileName: 'chapter_closeout.md',
      label: 'Chapter Closeout',
      format: 'markdown',
      description: 'Summary of actual events after chapter prose is finalized.',
      downstreamLayers: ['St_10'],
      primary: true,
    },
    {
      fileName: 'chapter_delta.md',
      label: 'Chapter Delta Summary',
      format: 'markdown',
      description: 'Changes to propagate upward to St_4/St_5.',
      downstreamLayers: ['St_4', 'St_5'],
    },
  ],

  // St_8 — Chapter-Level Plot Points
  Sp_8_ChapterEvents: [
    {
      fileName: 'chapter_plot_points.md',
      label: 'Chapter Plot Points',
      format: 'markdown',
      description: 'Ordered key chapter events with stakes and character reactions.',
      downstreamLayers: ['St_10'],
      primary: true,
    },
  ],
  Sp_8_ContinuityCheck: [
    {
      fileName: 'chapter_continuity_review.md',
      label: 'Chapter Continuity Review',
      format: 'markdown',
      description: 'Verification against prior chapter state, inventory, and active secrets.',
      downstreamLayers: ['St_10'],
      primary: true,
    },
  ],

  // St_9 — Chapter-Level World Building
  Sp_9_BuildContextPacket: [
    {
      fileName: 'chapter_setting.md',
      label: 'Chapter Setting Packet',
      format: 'markdown',
      description: 'Compact narrative packet of active cast, locations, atmosphere, and cues.',
      downstreamLayers: ['St_10', 'St_11', 'St_12'],
      primary: true,
    },
    {
      fileName: 'chapter_context_packet.md',
      label: 'Structured Context Packet',
      format: 'markdown',
      description: 'Structured cast, props, and location reference list for scene/beat tools.',
      downstreamLayers: ['St_10', 'St_11', 'St_12'],
    },
  ],
  Sp_9_DetailNotes: [
    {
      fileName: 'chapter_setting.md',
      label: 'Local Detail Notes',
      format: 'markdown',
      description: 'Sensory cues, layout, weather, and props grounded in St_6/St_3.',
      downstreamLayers: ['St_10', 'St_11', 'St_12'],
      primary: true,
    },
  ],
  Sp_9_ChapterDelta: [
    {
      fileName: 'chapter_delta.md',
      label: 'Chapter Canon Delta',
      format: 'markdown',
      description: 'New local details and promises flagged upward to St_6.',
      downstreamLayers: ['St_6', 'St_10'],
      primary: true,
    },
  ],

  // St_10 — Scene Outline
  Sp_10_SceneBrief: [
    {
      fileName: 'scene_outline.md',
      label: 'Scene Brief',
      format: 'markdown',
      description: 'Goal, Conflict, Outcome, POV, location, cast present, and pacing target.',
      downstreamLayers: ['St_11', 'St_12'],
      primary: true,
    },
  ],
  Sp_10_SceneDialogueNotes: [
    {
      fileName: 'scene_dialogue_notes.md',
      label: 'Dialogue & Subtext Notes',
      format: 'markdown',
      description: 'Subtext, character dynamics, and key lines to hit in beats and prose.',
      downstreamLayers: ['St_11', 'St_12'],
      primary: true,
    },
  ],

  // St_11 — Scene Story Beats
  Sp_11_GenerateBeats: [
    {
      fileName: 'story_beats.yaml',
      label: 'Story Beats YAML',
      format: 'yaml',
      description: 'Structured beat list consumed directly by sibling St_12 Beat-to-Prose Studio.',
      downstreamLayers: ['St_12'],
      primary: true,
    },
  ],
  Sp_11_BeatReview: [
    {
      fileName: 'beat_review.md',
      label: 'Beat Review Notes',
      format: 'markdown',
      description: 'Audit of transitions, props, micro-turns, and reveals prior to prose drafting.',
      downstreamLayers: ['St_12'],
      primary: true,
    },
  ],

  // St_12 — Beat to Prose
  Sp_12_AssembleScene: [
    {
      fileName: 'scene_assembled.md',
      label: 'Assembled Scene Prose',
      format: 'markdown',
      description: 'Compiled scene prose stitched from accepted beats.',
      downstreamLayers: ['St_7'],
      primary: true,
    },
    {
      fileName: 'scene_delta.md',
      label: 'Scene Delta Summary',
      format: 'markdown',
      description: 'Concise drift and continuity summary for upward review.',
      downstreamLayers: ['St_7', 'St_10', 'St_11'],
    },
  ],

  // St_Diag — Diagnostic Stage
  Sp_DiagCheck: [
    {
      fileName: 'diagnostic_report.md',
      label: 'Diagnostic Report',
      format: 'markdown',
      description: 'Verification output for step execution, warnings, and artifact handoff.',
      downstreamLayers: ['St_Diag'],
      primary: true,
    },
  ],

  // Generic St_Gen tool — Layer Notes Builder
  layer_notes_builder: [
    {
      fileName: 'notes.md',
      label: 'Layer Notes',
      format: 'markdown',
      description:
        'Clean synthesized notes file for this layer. Exclude missing-information notices, warnings, and questions from this file.',
      downstreamLayers: ['Current Stage'],
      primary: true,
    },
  ],
};

export function getStepArtifactSpecs(toolId: string, prefix?: 'To_' | 'Sp_'): ArtifactSpec[] {
  if (STEP_ARTIFACT_CONTRACTS[toolId]) {
    return STEP_ARTIFACT_CONTRACTS[toolId];
  }
  if (prefix === 'Sp_') {
    const prefixed = `Sp_${toolId}`;
    if (STEP_ARTIFACT_CONTRACTS[prefixed]) {
      return STEP_ARTIFACT_CONTRACTS[prefixed];
    }
  }
  return [];
}

/**
 * Formats an unambiguous artifact output contract appended to a step's task instructions.
 */
export function formatArtifactContractPrompt(specs: ArtifactSpec[]): string {
  if (specs.length === 0) return '';
  const list = specs
    .map((s) => {
      const schemaHint =
        s.fileName === 'story_beats.yaml'
          ? ' Use top-level `beats:` list with `index`, `title`, `intent`, `activeCharacters`, `cues`, and `targetWords`.'
          : s.format === 'yaml'
            ? ' Emit valid YAML only inside the block.'
            : '';
      return `- ${s.fileName} (${s.format}, for ${s.downstreamLayers.join(', ')}): ${s.description}${schemaHint}`;
    })
    .join('\n');

  return [
    'Required Handoff Artifacts (emit each file inside its own fenced block):',
    list,
    'Format each artifact exactly as:',
    '```artifact:<filename>',
    '<file content>',
    '```',
  ].join('\n');
}

export interface ExtractedArtifact {
  spec: ArtifactSpec;
  content: string;
  fallbackGenerated: boolean;
}

const ARTIFACT_BLOCK_RE = /```artifact:([^\s`]+)\r?\n([\s\S]*?)```/g;
const YAML_BLOCK_RE = /```(?:ya?ml)\r?\n([\s\S]*?)```/i;

function isValidYamlDocument(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = YAML.parse(trimmed);
    return parsed !== null && parsed !== undefined && typeof parsed === 'object';
  } catch {
    return false;
  }
}

function coerceStoryBeatsYaml(rawOutput: string): string {
  // First try any YAML block inside output
  const yamlMatch = YAML_BLOCK_RE.exec(rawOutput);
  if (yamlMatch) {
    try {
      const parsed = YAML.parse(yamlMatch[1]);
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray((parsed as { beats?: unknown[] }).beats)) {
          return YAML.stringify(parsed);
        }
        if (Array.isArray(parsed)) {
          return YAML.stringify({ beats: parsed });
        }
      }
    } catch {
      // Fall through to markdown list extraction
    }
  }

  // Extract numbered markdown lines (e.g. "1. Title: Intent" or "1. Intent")
  const beats: BeatDefinition[] = [];
  const lines = rawOutput.split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s*(\d+)[.)]\s+(?:\*\*)?([^:\n*]+?)(?:\*\*)?(?:\s*[:—-]\s*(.+))?$/.exec(line);
    if (!m) continue;
    const title = m[2].trim();
    const intent = (m[3] ?? m[2]).trim();
    if (!title || title.startsWith('http')) continue;
    beats.push({
      index: beats.length,
      title: title.slice(0, 80),
      intent,
      activeCharacters: [],
      cues: [],
      targetWords: 180,
    });
  }

  if (beats.length === 0) {
    const excerpt = rawOutput
      .trim()
      .split(/\n\s*\n/)
      .filter(Boolean)
      .slice(0, 3);
    const segments = excerpt.length > 0 ? excerpt : ['Draft beat distilled from step output.'];
    for (let i = 0; i < segments.length; i++) {
      beats.push({
        index: i,
        title: `Beat ${i + 1}`,
        intent: segments[i].replace(/\s+/g, ' ').slice(0, 220),
        activeCharacters: [],
        cues: [],
        targetWords: 180,
      });
    }
  }

  return YAML.stringify({ beats });
}

function coerceGenericYaml(spec: ArtifactSpec, rawOutput: string): string {
  const yamlMatch = YAML_BLOCK_RE.exec(rawOutput);
  if (yamlMatch && isValidYamlDocument(yamlMatch[1])) {
    return yamlMatch[1].trim() + '\n';
  }

  const items = rawOutput
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('```'))
    .slice(0, 24);

  const summary = rawOutput
    .replace(/```[\s\S]*?```/g, '')
    .trim()
    .slice(0, 500);

  return YAML.stringify({
    artifact: spec.fileName,
    downstream_layers: spec.downstreamLayers,
    summary: summary || `${spec.label} generated from AI step output.`,
    entries: items.length > 0 ? items : [summary || spec.description],
  });
}

function stripArtifactFences(rawOutput: string): string {
  return rawOutput.replace(ARTIFACT_BLOCK_RE, '').trim();
}

/**
 * Extracts every declared handoff artifact from a completed step output.
 * Guarantees each declared spec produces a valid, safe artifact file even if
 * the underlying model skipped the fenced `artifact:<filename>` syntax.
 */
export function extractGeneratedArtifacts(
  rawOutput: string,
  specs: ArtifactSpec[]
): ExtractedArtifact[] {
  if (specs.length === 0) return [];

  // Always strip <think> reasoning segments from artifacts while keeping them in the chat log/output.md
  const outputWithoutThink = stripThinkTags(rawOutput);

  const parsedByName = new Map<string, string>();
  ARTIFACT_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ARTIFACT_BLOCK_RE.exec(outputWithoutThink)) !== null) {
    const rawName = match[1].trim();
    const content = stripThinkTags(match[2]).trim();
    if (!content) continue;
    try {
      const safeName = validateFileName(rawName);
      parsedByName.set(safeName, content + '\n');
    } catch {
      // Ignore unsafe filenames emitted by a model
    }
  }

  const cleanNarrativeFallback = parseMissingInfoNotice(
    stripArtifactFences(outputWithoutThink) || outputWithoutThink.trim()
  ).cleanedOutput;

  return specs.map((spec) => {
    const explicit = parsedByName.get(spec.fileName);
    if (explicit) {
      if (spec.format === 'yaml') {
        if (isValidYamlDocument(explicit)) {
          return { spec, content: explicit, fallbackGenerated: false };
        }
        // Invalid YAML inside explicit block -> safely coerce
        return {
          spec,
          content:
            spec.fileName === 'story_beats.yaml'
              ? coerceStoryBeatsYaml(explicit)
              : coerceGenericYaml(spec, explicit),
          fallbackGenerated: true,
        };
      }
      const sanitizedExplicit =
        spec.fileName === 'notes.md'
          ? parseMissingInfoNotice(explicit).cleanedOutput.trim()
          : explicit.trim();
      return {
        spec,
        content: sanitizedExplicit ? `${sanitizedExplicit}\n` : explicit,
        fallbackGenerated: false,
      };
    }

    // Fallback when model didn't wrap output in ```artifact:<filename>
    if (spec.format === 'yaml') {
      return {
        spec,
        content:
          spec.fileName === 'story_beats.yaml'
            ? coerceStoryBeatsYaml(cleanNarrativeFallback)
            : coerceGenericYaml(spec, cleanNarrativeFallback),
        fallbackGenerated: true,
      };
    }

    const body = cleanNarrativeFallback.trim();
    const content = body
      ? body.endsWith('\n')
        ? body
        : `${body}\n`
      : `# ${spec.label}\n\n${spec.description}\n`;

    return { spec, content, fallbackGenerated: true };
  });
}

/**
 * Writes extracted artifact files into `<runDir>/artifacts/<fileName>` and returns metadata records.
 */
export async function writeRunArtifacts(params: {
  projectDir: string;
  runDir: string;
  artifacts: ExtractedArtifact[];
}): Promise<RunArtifactRecord[]> {
  if (params.artifacts.length === 0) return [];
  const artifactsDir = assertPathInside(params.runDir, path.join(params.runDir, 'artifacts'));
  await fs.mkdir(artifactsDir, { recursive: true });

  const records: RunArtifactRecord[] = [];
  for (const item of params.artifacts) {
    const safeName = validateFileName(item.spec.fileName);
    const targetPath = assertPathInside(artifactsDir, path.join(artifactsDir, safeName));
    await fs.writeFile(targetPath, item.content, 'utf8');
    const relPath = normalizeRelativeProjectPath(path.relative(params.projectDir, targetPath));
    records.push({
      fileName: safeName,
      label: item.spec.label,
      format: item.spec.format,
      description: item.spec.description,
      downstreamLayers: [...item.spec.downstreamLayers],
      primary: item.spec.primary,
      runRelativePath: relPath,
      promoted: false,
      sizeBytes: Buffer.byteLength(item.content, 'utf8'),
      fallbackGenerated: item.fallbackGenerated,
    });
  }
  return records;
}

/**
 * Reads artifact contents for display in the workspace UI.
 */
export async function hydrateRunArtifacts(
  projectDir: string,
  artifacts: RunArtifactRecord[] | undefined
): Promise<RunArtifactRecord[]> {
  if (!artifacts || artifacts.length === 0) return [];
  const hydrated: RunArtifactRecord[] = [];
  for (const art of artifacts) {
    try {
      const fullPath = assertPathInside(
        projectDir,
        path.join(projectDir, ...art.runRelativePath.split('/').filter(Boolean))
      );
      const content = await fs.readFile(fullPath, 'utf8');
      hydrated.push({ ...art, content });
    } catch {
      hydrated.push(art);
    }
  }
  return hydrated;
}

/**
 * Copies one or all artifacts from a saved run into the owning stage folder
 * (`<stagePath>/<fileName>`) so downstream layers can consume them directly.
 */
export async function promoteRunArtifacts(params: {
  projectsDir: string;
  projectName: string;
  stagePath: string;
  toolId: string;
  prefix: 'To_' | 'Sp_';
  runIndex: number;
  fileName?: string;
}): Promise<{
  run: SavedRunRecord;
  promotedFiles: string[];
  relativeRunDir: string;
}> {
  const validName = validateProjectName(params.projectName);
  const projectDir = assertPathInside(params.projectsDir, path.join(params.projectsDir, validName));
  const stageDir = resolveStageDirectory(projectDir, params.stagePath);
  const folderName = validateToolOrStepFolderName(params.toolId, params.prefix);
  const runDir = assertPathInside(stageDir, path.join(stageDir, folderName, String(params.runIndex)));
  const metaPath = path.join(runDir, 'meta.yaml');

  const metaRaw = await fs.readFile(metaPath, 'utf8');
  const meta = (YAML.parse(metaRaw) ?? {}) as SavedRunRecord;
  const output = await fs.readFile(path.join(runDir, 'output.md'), 'utf8').catch(() => '');

  const artifacts = Array.isArray(meta.artifacts) ? [...meta.artifacts] : [];
  if (artifacts.length === 0) {
    return {
      run: { ...meta, output, runIndex: params.runIndex, folderName: `${folderName}/${params.runIndex}` },
      promotedFiles: [],
      relativeRunDir: normalizeRelativeProjectPath(path.relative(projectDir, runDir)),
    };
  }

  const targetName = params.fileName ? validateFileName(params.fileName) : undefined;
  const now = new Date().toISOString();
  const promotedFiles: string[] = [];
  const isManualAuthorRun = Boolean(meta.prompt?.startsWith('[Author-written'));

  for (let i = 0; i < artifacts.length; i++) {
    const art = artifacts[i];
    if (targetName && art.fileName !== targetName) continue;

    const safeName = validateFileName(art.fileName);
    const srcPath = assertPathInside(
      projectDir,
      path.join(projectDir, ...art.runRelativePath.split('/').filter(Boolean))
    );
    const content = await fs.readFile(srcPath, 'utf8');
    const dstPath = assertPathInside(stageDir, path.join(stageDir, safeName));
    const previousText = await fs.readFile(dstPath, 'utf8').catch(() => '');
    await fs.writeFile(dstPath, content, 'utf8');

    const stageRel = normalizeRelativeProjectPath(path.relative(projectDir, dstPath));
    artifacts[i] = {
      ...art,
      stageRelativePath: stageRel,
      promoted: true,
      promotedAt: now,
    };
    promotedFiles.push(stageRel);

    await recordFileAuthorshipUpdate({
      projectsDir: params.projectsDir,
      projectName: validName,
      relativeToProject: stageRel,
      previousText,
      nextText: content,
      editor: isManualAuthorRun ? 'human' : 'ai',
      fileKind: safeName === 'scene_assembled.md' ? 'assembled-scene' : 'stage-file',
      replaceAll: true,
      model: isManualAuthorRun ? undefined : meta.model,
    });
  }

  const updatedMeta: Omit<SavedRunRecord, 'output'> = {
    ...meta,
    runIndex: params.runIndex,
    folderName: `${folderName}/${params.runIndex}`,
    artifacts: artifacts.map(({ content: _c, ...rest }) => rest),
    updatedAt: now,
  };
  await fs.writeFile(metaPath, YAML.stringify(updatedMeta), 'utf8');

  const hydratedArtifacts = await hydrateRunArtifacts(projectDir, updatedMeta.artifacts);

  return {
    run: {
      ...updatedMeta,
      artifacts: hydratedArtifacts,
      output,
    },
    promotedFiles,
    relativeRunDir: normalizeRelativeProjectPath(path.relative(projectDir, runDir)),
  };
}
