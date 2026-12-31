import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { RegistryConfig, SettingValueMap } from '../src/shared/types.ts';

export const DEFAULT_BACKENDS_YAML = `# Stagecraft System Backends Configuration
# Stored in the projects folder so system-wide settings stay outside distribution.
# Uncomment the ollama section below to enable a remote/LAN Ollama instance.

active_backend: lorem_ipsum

defaults:
  temperature: 0.7
  num_ctx: 4096
  max_tokens: 1024
  keep_alive: "5m"
  system_prompt: >
    You are a thoughtful collaborative writing partner. Respect the author's
    outline, world-building notes, and stage instructions. If essential details
    are missing, begin your response with "WARNING: " explaining what
    information is needed.

backends:
  lorem_ipsum:
    type: lorem_ipsum
    label: "Lorem Ipsum (Testing Backend)"
    enabled: true
    default_model: "lorem-editorial-v1"

  # ollama:
  #   type: ollama
  #   label: "Local Network Ollama"
  #   enabled: true
  #   endpoint: "http://192.168.1.50:11434"
  #   default_model: "llama3.1:8b"
  #   keep_alive: "5m"
  #   timeout_ms: 120000
`;

export const DEFAULT_REGISTRY: RegistryConfig = {
  version: 2,
  families: [
    {
      id: 'StageGeneral',
      label: 'General Tools',
      description: 'Core utility tools inherited across every stage.',
      defaultSettings: {},
    },
    {
      id: 'StageFoundation',
      label: 'Foundation',
      description: 'Book-invariant premise, intent, themes, and style guide.',
      defaultSettings: {
        temperature: 0.65,
        system_prompt:
          'Help establish book-invariant premise, reader promise, themes, and prose style rules. If anything conflicts with the author’s intent, start with "WARNING: ".',
      },
    },
    {
      id: 'StageOutline',
      label: 'Outlines',
      description: 'Shared outline decomposition rules inherited by Macro, Arc, Chapter, and Scene outlines.',
      defaultSettings: {
        temperature: 0.65,
        system_prompt:
          'Break narrative scope into clear causal outlines with entry state, central conflict, and exit state. Flag drift from the parent outline with "WARNING: ".',
      },
    },
    {
      id: 'StagePlotPoints',
      label: 'Plot Points',
      description: 'Shared milestone and setup/payoff rules inherited by High-Level, Arc, and Chapter plot points.',
      defaultSettings: {
        temperature: 0.55,
        system_prompt:
          'Define ordered plot points with explicit cause-and-effect, setup/payoff tracking, and pacing balance. Flag orphaned payoffs or drift from the parent layer with "WARNING: ".',
      },
    },
    {
      id: 'StageWorldBuilding',
      label: 'World Building',
      description: 'Shared canon tracking rules inherited by High-Level, Arc, and Chapter world building.',
      defaultSettings: {
        temperature: 0.3,
        system_prompt:
          'Maintain strict factual continuity for locations, factions, rules, props, and character dossiers. Never invent contradicting lore; emit "WARNING: " for newly proposed canon changes.',
      },
    },
    {
      id: 'StageBeats',
      label: 'Scene Beats',
      description: 'Decomposes scene outlines into granular filmable beats.',
      defaultSettings: {
        temperature: 0.5,
        system_prompt:
          'Output concrete, sequential story beats with clear intent, active characters, sensory cues, and micro-turns—never premature prose. Emit "WARNING: " if an unbriefed prop or character is needed.',
      },
    },
    {
      id: 'StageProse',
      label: 'Beat to Prose',
      description: 'Generates finished story prose beat-by-beat with strict style adherence.',
      defaultSettings: {
        temperature: 0.8,
        max_tokens: 768,
        system_prompt:
          'Draft finished prose strictly for the single assigned beat, honoring the style guide, POV, tense, and scoped character/setting notes. Flag any improvised canon detail or beat mismatch with "WARNING: ".',
      },
    },
    {
      id: 'StageDiagnostic',
      label: 'Diagnostic',
      description: 'Testing stage toggleable via registry.yaml.',
      defaultSettings: {},
    },
  ],
  stages: [
    {
      id: 'St_Gen',
      label: 'Stage General',
      description: 'Core workspace tools available across every stage.',
      family: 'StageGeneral',
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [
        {
          id: 'file_editor',
          label: 'Basic File Editor',
          description: 'Edit Markdown and YAML files in the current stage folder.',
          kind: 'file-editor',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
        {
          id: 'single_shot_ai',
          label: 'Single-Shot AI',
          description: 'Run a single-shot AI generation with stage context and output capture.',
          kind: 'single-shot-ai',
          outputPrefix: 'To_',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
        {
          id: 'interactive_notes_ai',
          label: 'Interactive Notes AI',
          description: 'Collaborate iteratively with visible dialogue to resolve ambiguities.',
          kind: 'interactive-notes-ai',
          outputPrefix: 'To_',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
        {
          id: 'layer_notes_builder',
          label: 'Layer Notes Builder',
          description:
            'Auto-selects expected files for this layer plus previous layer(s) notes.md files to synthesize a clean notes.md draft, surfacing missing details outside the file.',
          kind: 'interactive-notes-ai',
          outputPrefix: 'To_',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
        {
          id: 'child_stage_creator',
          label: 'Child Stage Creator',
          description: 'Create numbered child stage folders under the active stage.',
          kind: 'child-stage-creator',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
      ],
      steps: [],
    },
    {
      id: 'St_0',
      label: 'Premise, Intent & Style',
      description: 'Book-invariant premise, themes, reader promise, POV/tense, and style sheet.',
      family: 'StageFoundation',
      recommendedChildren: ['St_1'],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_0_PremiseInterview',
          label: 'Premise Interview',
          description: 'Surface ambiguities in genre, reader promise, themes, and endings.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
          recommendedNext: ['Sp_0_StyleSheet'],
        },
        {
          id: 'Sp_0_StyleSheet',
          label: 'Style Sheet Draft',
          description: 'Compile voice rules, POV/tense constraints, and guardrails.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
          recommendedNext: ['Sp_0_FreezeCheck'],
        },
        {
          id: 'Sp_0_FreezeCheck',
          label: 'Freeze Check',
          description: 'Verify no contradictions exist between premise, tone, and audience.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
          recommendedNext: [],
        },
      ],
    },
    {
      id: 'St_1',
      label: 'Macro Outline',
      description: 'Larger narrative arc (book or multi-book) and high-level world pillars.',
      family: 'StageOutline',
      recommendedChildren: ['St_2', 'St_3', 'St_4'],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      defaultSettings: {
        temperature: 0.65,
      },
      tools: [],
      steps: [
        {
          id: 'Sp_1_MacroArc',
          label: 'Macro Arc Interview',
          description: 'Shape major movements, reversals, climax, and series hooks.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_1_CorePillars',
          label: 'Core World Pillars',
          description: 'Establish non-negotiable world rules and macro conflicts.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_1_CohesionReview',
          label: 'Cohesion Review',
          description: 'Check macro plot feasibility against stated world pillars.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_2',
      label: 'High-Level Plot Points',
      description: 'Chapter- or multi-chapter-level plot milestones across the full story.',
      family: 'StagePlotPoints',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_2_PlotPointDraft',
          label: 'Plot Point Draft',
          description: 'Propose ordered high-level plot points with setup/payoff links.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_2_SubplotWeave',
          label: 'Subplot Weave',
          description: 'Align secondary arcs and foreshadowing across milestones.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_2_DeltaSync',
          label: 'Delta Sync',
          description: 'Re-run after an Arc completes to absorb drift or altered payoffs.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_3',
      label: 'High-Level World Building',
      description: 'Story-wide world details and master character bible.',
      family: 'StageWorldBuilding',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [
        {
          id: 'character_studio',
          label: 'Character Studio',
          description:
            'Semi-automatic workspace for Core Character List, Character Expansion, and 1-to-1 Integration Review.',
          kind: 'character-workflow',
          outputPrefix: 'To_',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
      ],
      steps: [
        {
          id: 'Sp_3_WorldIndex',
          label: 'World Index',
          description: 'Build canonical entries for locations, factions, rules, and chronology.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_3_CoreCharacterList',
          label: 'Core Character List',
          description:
            'Capture only essential character details (name, role(s), core relationships) in 1–2 sentences per character.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_3_CharacterExpansion',
          label: 'Character Expansion',
          description:
            'Expand a minimal blurb from the Core Character List into a dedicated char_<name>.md dossier.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_3_IntegrationReview',
          label: 'Integration Review',
          description:
            'Compare one character file against one other character file (1-to-1) and record a short sentence about any discrepancy.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_3_CharacterRevision',
          label: 'Character Revision (Future)',
          description:
            'Planned future step to apply Integration Review conflict notes back into individual character files.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
          disabled: true,
        },
        {
          id: 'Sp_3_CanonAudit',
          label: 'Canon Audit',
          description: 'Audit contradictions and reconcile deltas promoted from Arcs.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_4',
      label: 'Arc Outline',
      description: 'Breaks high-level plot points into smaller arcs under St_1.',
      family: 'StageOutline',
      extends: 'St_1',
      recommendedChildren: ['St_5', 'St_6', 'St_7'],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      defaultSettings: {
        temperature: 0.65,
      },
      tools: [],
      steps: [
        {
          id: 'Sp_4_ArcScope',
          label: 'Arc Scope',
          description: 'Define entry state, exit state, central question, and covered St_2 milestones.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_4_ArcDraft',
          label: 'Arc Outline Draft',
          description: 'Draft the arc narrative outline bridging entry to exit state.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_4_ArcCloseout',
          label: 'Arc Closeout',
          description: 'Summarize final arc outcomes and delta notes once chapters finish.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_5',
      label: 'Arc-Level Plot Points',
      description: 'Key plot points within the owning Arc.',
      family: 'StagePlotPoints',
      extends: 'St_2',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_5_BeatSequence',
          label: 'Arc Plot Sequence',
          description: 'Generate sequenced arc plot points mapped back to St_2.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_5_TensionCheck',
          label: 'Tension & Causality Check',
          description: 'Audit escalation, causality, and agency across the arc.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_5_DeltaSync',
          label: 'Delta Sync',
          description: 'Update remaining arc plot points after a chapter diverges.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_6',
      label: 'Arc-Level World Building',
      description: 'World details and character bios appearing inside the owning Arc.',
      family: 'StageWorldBuilding',
      extends: 'St_3',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_6_ExtractCastAndLore',
          label: 'Extract Cast & Lore',
          description: 'Pull relevant St_3 entries and flag newly invented arc entities.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_6_ArcStateNotes',
          label: 'Arc State Notes',
          description: 'Capture starting attitudes, injuries, secrets known, and setting states.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_6_PromoteDeltas',
          label: 'Promote Deltas',
          description: 'Package permanent canon changes for review in St_3.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_7',
      label: 'Chapter Outline',
      description: 'Breaks the owning Arc into chapters under St_4.',
      family: 'StageOutline',
      extends: 'St_4',
      recommendedChildren: ['St_8', 'St_9', 'St_10'],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_7_ChapterPlan',
          label: 'Chapter Plan',
          description: 'Draft chapter goal, POV, setting, emotional shift, and assigned St_5 points.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_7_HookAndTransition',
          label: 'Hook & Transition',
          description: 'Refine opening hook, closing beat, and prior-chapter handoff.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_7_ChapterCloseout',
          label: 'Chapter Closeout',
          description: 'Summarize what happened after prose is finalized.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_8',
      label: 'Chapter-Level Plot Points',
      description: 'Key events expected to happen inside the owning chapter.',
      family: 'StagePlotPoints',
      extends: 'St_5',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      defaultSettings: {
        temperature: 0.5,
      },
      tools: [],
      steps: [
        {
          id: 'Sp_8_ChapterEvents',
          label: 'Chapter Events',
          description: 'List ordered key events with stakes and character reactions.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_8_ContinuityCheck',
          label: 'Continuity Check',
          description: 'Verify events honor prior chapter state, inventory, and active secrets.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_9',
      label: 'Chapter-Level World Building',
      description: 'Compact world details and character bios appearing in the owning chapter.',
      family: 'StageWorldBuilding',
      extends: 'St_6',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_9_BuildContextPacket',
          label: 'Build Context Packet',
          description: 'Distill relevant cast, props, and location notes for St_10–St_12.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_9_DetailNotes',
          label: 'Local Detail Notes',
          description: 'Flesh out local sensory cues, layout, weather, and props.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
        {
          id: 'Sp_9_ChapterDelta',
          label: 'Chapter Delta Summary',
          description: 'Capture new details/promises to flag upward to St_6.',
          mode: 'async',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_10',
      label: 'Scene Outline',
      description: 'Breaks the owning chapter into discrete scenes under St_7.',
      family: 'StageOutline',
      extends: 'St_7',
      recommendedChildren: ['St_11', 'St_12'],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_10_SceneBrief',
          label: 'Scene Brief',
          description: 'Define Goal, Conflict, Outcome, POV, location, and pacing target.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_10_SceneDialogueNotes',
          label: 'Dialogue & Subtext Notes',
          description: 'Add subtext, dynamics, or specific lines to hit.',
          mode: 'sync',
          toolKind: 'interactive-notes-ai',
        },
      ],
    },
    {
      id: 'St_11',
      label: 'Scene Story Beats',
      description: 'Granular sequential beats for the owning scene so prose generation stays anchored.',
      family: 'StageBeats',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_11_GenerateBeats',
          label: 'Generate Story Beats',
          description: 'Output numbered micro-beats with intent, characters, cues, and word target.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
        {
          id: 'Sp_11_BeatReview',
          label: 'Beat Review',
          description: 'Check for skipped transitions, dropped props, or premature reveals.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
        },
      ],
    },
    {
      id: 'St_12',
      label: 'Beat to Prose',
      description: 'Converts scene beats into prose one beat at a time with early retry and 4-mode downstream control.',
      family: 'StageProse',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      defaultSettings: {
        temperature: 0.82,
        max_tokens: 768,
      },
      tools: [
        {
          id: 'beat_prose_studio',
          label: 'Beat-to-Prose Studio',
          description: 'Draft, accept, reject/retry, manually write, or regenerate from any beat.',
          kind: 'beat-prose',
          outputPrefix: 'Sp_',
          hidden: false,
          disabled: false,
          recommendedNext: [],
        },
      ],
      steps: [
        {
          id: 'Sp_12_DraftBeat',
          label: 'Draft Single Beat',
          description: 'Open Beat-to-Prose workspace to draft beats individually.',
          mode: 'sync',
          toolKind: 'beat-prose',
        },
        {
          id: 'Sp_12_AssembleScene',
          label: 'Assemble Scene',
          description: 'Compile accepted beats into scene_assembled.md and delta summary.',
          mode: 'sync',
          toolKind: 'beat-prose',
        },
      ],
    },
    {
      id: 'St_Diag',
      label: 'Diagnostic Stage',
      description: 'Testing stage and diagnostic step that can be hidden via registry.yaml.',
      family: 'StageDiagnostic',
      recommendedChildren: [],
      hidden: false,
      disabled: false,
      inheritGeneralTools: true,
      tools: [],
      steps: [
        {
          id: 'Sp_DiagCheck',
          label: 'Diagnostic Prompt Test',
          description: 'Test step execution, warning handling, and Sp_ run folder creation.',
          mode: 'sync',
          toolKind: 'single-shot-ai',
          recommendedNext: [],
        },
      ],
    },
  ],
};

export interface ParsedBackendsFile {
  active_backend: string;
  defaults: SettingValueMap;
  backends: Record<
    string,
    {
      type: 'ollama' | 'lorem_ipsum';
      label?: string;
      enabled?: boolean;
      endpoint?: string;
      default_model?: string;
      keep_alive?: string | number;
      timeout_ms?: number;
    }
  >;
}

const KEEP_ALIVE_DURATION_RE = /^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h|d))+$/i;

export function normalizeKeepAlive(raw: unknown): {
  apiValue: string | number;
  label: string;
} {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { apiValue: '5m', label: '5m' };
  }
  const str = String(raw).trim();
  if (str === '-1') {
    return { apiValue: -1, label: '-1' };
  }
  if (str === '0') {
    return { apiValue: 0, label: '0' };
  }
  if (/^\d+$/.test(str)) {
    const secs = Number(str);
    if (!Number.isSafeInteger(secs) || secs < 0 || secs > 31536000) {
      throw new Error(`Invalid keep_alive "${str}": seconds must be between 0 and 31536000.`);
    }
    return { apiValue: secs, label: `${secs}s` };
  }
  if (KEEP_ALIVE_DURATION_RE.test(str)) {
    return { apiValue: str.toLowerCase(), label: str.toLowerCase() };
  }
  throw new Error(
    `Invalid keep_alive "${str}". Use a duration like "5m", "30m", "1h", "0" (unload immediately), or "-1" (keep loaded).`
  );
}

export async function ensureBackendsYaml(projectsDir: string): Promise<ParsedBackendsFile> {
  await fs.mkdir(projectsDir, { recursive: true });
  const filePath = path.join(projectsDir, 'backends.yaml');
  try {
    await fs.access(filePath);
  } catch {
    await fs.writeFile(filePath, DEFAULT_BACKENDS_YAML, 'utf8');
  }

  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = (YAML.parse(raw) ?? {}) as Partial<ParsedBackendsFile>;

  return {
    active_backend: parsed.active_backend || 'lorem_ipsum',
    defaults: parsed.defaults ?? {},
    backends: parsed.backends ?? {
      lorem_ipsum: {
        type: 'lorem_ipsum',
        label: 'Lorem Ipsum (Testing Backend)',
        enabled: true,
        default_model: 'lorem-editorial-v1',
      },
    },
  };
}

export async function updateBackendsKeepAliveYaml(
  projectsDir: string,
  keepAliveRaw: unknown,
  backendId?: string
): Promise<ParsedBackendsFile> {
  const normalized = normalizeKeepAlive(keepAliveRaw);
  await ensureBackendsYaml(projectsDir);
  const filePath = path.join(projectsDir, 'backends.yaml');
  const raw = await fs.readFile(filePath, 'utf8');
  const doc = YAML.parseDocument(raw);

  if (backendId) {
    const backendsNode = doc.get('backends', true);
    if (!backendsNode || !YAML.isMap(backendsNode) || !backendsNode.has(backendId)) {
      throw new Error(`Backend "${backendId}" not found in backends.yaml.`);
    }
    doc.setIn(['backends', backendId, 'keep_alive'], normalized.label);
  } else {
    doc.setIn(['defaults', 'keep_alive'], normalized.label);
  }

  await fs.writeFile(filePath, doc.toString(), 'utf8');
  return ensureBackendsYaml(projectsDir);
}

export async function ensureRegistryYaml(projectsDir: string): Promise<RegistryConfig> {
  await fs.mkdir(projectsDir, { recursive: true });
  const filePath = path.join(projectsDir, 'registry.yaml');
  let shouldWriteDefault = false;
  try {
    const existingRaw = await fs.readFile(filePath, 'utf8');
    const existingParsed = (YAML.parse(existingRaw) ?? {}) as Partial<RegistryConfig>;
    // Upgrade legacy v1 placeholder registry seamlessly to v2 (St_0..St_12)
    if (!existingParsed.version || existingParsed.version < 2) {
      shouldWriteDefault = true;
    }
  } catch {
    shouldWriteDefault = true;
  }

  if (shouldWriteDefault) {
    const header =
      '# Stagecraft Stage, Step, and Tool Registry (v2 — St_0..St_12 Like-With-Like Templates)\n' +
      '# Code/template defaults inherit via `family` and `extends`. Project data nests strictly under physical parents.\n' +
      '# Set hidden: true or disabled: true on any stage, step, or tool to hide or disable it in the UI.\n\n';
    await fs.writeFile(filePath, header + YAML.stringify(DEFAULT_REGISTRY), 'utf8');
  }

  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = (YAML.parse(raw) ?? DEFAULT_REGISTRY) as RegistryConfig;
  if (!Array.isArray(parsed.stages)) {
    return DEFAULT_REGISTRY;
  }

  let mutatedRegistry = false;

  // Reconcile newly added default St_Gen utility tools into existing v2 registry.yaml
  // without altering existing entries or hidden/disabled customizations.
  const defaultGen = DEFAULT_REGISTRY.stages.find((s) => s.id === 'St_Gen');
  const existingGen = parsed.stages.find((s) => s.id === 'St_Gen');
  if (defaultGen && existingGen && Array.isArray(existingGen.tools)) {
    const existingIds = new Set(existingGen.tools.map((t) => t.id));
    const missingTools = defaultGen.tools.filter((t) => !existingIds.has(t.id));
    if (missingTools.length > 0) {
      const insertIdx = existingGen.tools.findIndex((t) => t.id === 'child_stage_creator');
      if (insertIdx >= 0) {
        existingGen.tools.splice(insertIdx, 0, ...missingTools.map((t) => ({ ...t })));
      } else {
        existingGen.tools.push(...missingTools.map((t) => ({ ...t })));
      }
      mutatedRegistry = true;
    }
  }

  // Reconcile St_3 Character Bible replacement -> Core Character List, Character Expansion,
  // Integration Review, Character Revision (Future), and Character Studio meta-tool.
  const defaultSt3 = DEFAULT_REGISTRY.stages.find((s) => s.id === 'St_3');
  const existingSt3 = parsed.stages.find((s) => s.id === 'St_3');
  if (defaultSt3 && existingSt3) {
    if (!Array.isArray(existingSt3.tools)) existingSt3.tools = [];
    const existingToolIds = new Set(existingSt3.tools.map((t) => t.id));
    for (const tool of defaultSt3.tools) {
      if (!existingToolIds.has(tool.id)) {
        existingSt3.tools.push({ ...tool });
        mutatedRegistry = true;
      }
    }

    if (Array.isArray(existingSt3.steps)) {
      const hasNewSteps = existingSt3.steps.some((s) => s.id === 'Sp_3_CoreCharacterList');
      const oldBibleIdx = existingSt3.steps.findIndex((s) => s.id === 'Sp_3_CharacterBible');
      const newCharSteps = defaultSt3.steps.filter((s) =>
        [
          'Sp_3_CoreCharacterList',
          'Sp_3_CharacterExpansion',
          'Sp_3_IntegrationReview',
          'Sp_3_CharacterRevision',
        ].includes(s.id)
      );

      if (!hasNewSteps && oldBibleIdx >= 0) {
        existingSt3.steps.splice(oldBibleIdx, 1, ...newCharSteps.map((s) => ({ ...s })));
        mutatedRegistry = true;
      } else {
        const existingStepIds = new Set(existingSt3.steps.map((s) => s.id));
        const missingSteps = newCharSteps.filter((s) => !existingStepIds.has(s.id));
        if (missingSteps.length > 0) {
          existingSt3.steps.push(...missingSteps.map((s) => ({ ...s })));
          mutatedRegistry = true;
        }
      }
    }
  }

  if (mutatedRegistry) {
    const header =
      '# Stagecraft Stage, Step, and Tool Registry (v2 — St_0..St_12 Like-With-Like Templates)\n' +
      '# Code/template defaults inherit via `family` and `extends`. Project data nests strictly under physical parents.\n' +
      '# Set hidden: true or disabled: true on any stage, step, or tool to hide or disable it in the UI.\n\n';
    await fs.writeFile(filePath, header + YAML.stringify(parsed), 'utf8');
  }

  return parsed;
}
