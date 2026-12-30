import type { EffectiveSettings, InstructionDefaults, RegistryConfig } from '../src/shared/types.ts';
import { formatArtifactContractPrompt, getStepArtifactSpecs } from './artifacts.ts';
import { getStepRecommendedContext } from './recommendedContext.ts';
import { extractStageIdFromPath } from './stageTemplates.ts';

export const MAX_INSTRUCTION_CHARS = 16_000;

interface LayerTaskDefaults {
  label: string;
  singleShot: string;
  interactive: string;
}

export const LAYER_TASK_INSTRUCTIONS: Record<string, LayerTaskDefaults> = {
  Root: {
    label: 'Project Root',
    singleShot:
      'Fulfill the author’s project-level request using the attached context files. Keep guidance consistent with the book’s overall premise, structure, and canon, and flag any missing context instead of inventing facts.',
    interactive:
      'Collaborate iteratively at the project level through concise notes and targeted follow-up questions. Clarify goals, structural scope, and cross-stage dependencies before finalizing decisions.',
  },
  St_0: {
    label: 'Premise, Intent & Style',
    singleShot:
      'Establish or refine book-invariant premise, reader promise, core themes, POV/tense constraints, and style rules using the attached context files. Flag any tension between premise, tone, and audience instead of smoothing it over.',
    interactive:
      'Interview the author on genre, reader promise, themes, endings, and prose voice guardrails. Surface contradictions or unstated assumptions through focused follow-up questions before locking the foundation.',
  },
  St_1: {
    label: 'Macro Outline',
    singleShot:
      'Draft or refine the macro story outline with clear major movements, reversals, climax, and core world pillars aligned with St_0 premise and style. Note any structural gaps or unbriefed canon needs clearly.',
    interactive:
      'Collaborate iteratively on the book- or series-level arc, central conflicts, and non-negotiable world pillars. Ask targeted follow-up questions to test feasibility and pacing trade-offs before finalizing.',
  },
  St_2: {
    label: 'High-Level Plot Points',
    singleShot:
      'Propose or revise ordered high-level plot points across the full narrative aligned with St_1 macro movements. State cause-and-effect plus explicit setup/payoff links, and flag orphaned payoffs or drift from St_1.',
    interactive:
      'Collaborate on story-wide milestones, subplot weaves, and foreshadowing placements relative to St_1. Surface pacing bottlenecks, missing causal bridges, or altered payoffs before committing to the list.',
  },
  St_3: {
    label: 'High-Level World Building',
    singleShot:
      'Create or audit canonical story-wide entries for locations, factions, rules, chronology, and master character dossiers. Stay strictly consistent with existing context and clearly mark any newly proposed lore for review.',
    interactive:
      'Collaborate on master world index details and character bibles through focused questions. Probe motives, relationships, secrets, rule limits, and contradictions before promoting entries to canon.',
  },
  St_4: {
    label: 'Arc Outline',
    singleShot:
      'Draft or revise this arc’s narrative outline bridging entry state to exit state, aligned with St_1 macro scope and assigned St_2 milestones. Highlight central conflict, turning points, and any drift from parent plans.',
    interactive:
      'Collaborate on arc boundaries, central dramatic question, entry/exit states, and covered St_2 plot points. Surface scope creep or handoff issues with neighboring arcs before finalizing.',
  },
  St_5: {
    label: 'Arc-Level Plot Points',
    singleShot:
      'Generate or refine sequenced arc-level plot points mapped explicitly back to parent St_2 milestones. Emphasize escalation, character agency, and setup/payoff continuity, flagging drift or unresolved threads.',
    interactive:
      'Collaborate on arc beat progression, tension escalation, and causality checks against St_2. Ask pointed questions about character agency, weak transitions, and downstream ripple effects before finalizing.',
  },
  St_6: {
    label: 'Arc-Level World Building',
    singleShot:
      'Extract and scope world rules, locations, props, and character state notes relevant to this arc from St_3 canon. Separate existing canon from newly introduced arc entities, and flag permanent changes needing promotion to St_3.',
    interactive:
      'Collaborate on arc-specific character attitudes, injuries, secrets known, and setting states derived from St_3. Surface continuity conflicts and ask which new details should stay local versus promote upward.',
  },
  St_7: {
    label: 'Chapter Outline',
    singleShot:
      'Draft or refine this chapter’s outline with goal, POV, setting, emotional shift, opening hook, closing beat, and assigned St_5 plot points. Ensure a clean handoff from the prior chapter and flag drift from St_4/St_5.',
    interactive:
      'Collaborate on chapter shape, POV choice, emotional turn, opening hook, and closing transition against St_4 and St_5. Surface pacing bloat or unclear scene splits before finalizing.',
  },
  St_8: {
    label: 'Chapter-Level Plot Points',
    singleShot:
      'List or revise ordered chapter-level events with clear stakes, character reactions, and continuity against St_7 chapter intent, prior chapter state, inventory, and active secrets. Flag any unresolved conflicts or drift.',
    interactive:
      'Collaborate on key events inside this chapter, checking stakes, reaction logic, and continuity with St_7 and prior chapters. Ask focused questions to resolve timeline, prop, or knowledge gaps before finalizing.',
  },
  St_9: {
    label: 'Chapter-Level World Building',
    singleShot:
      'Distill a compact chapter-level context packet of active cast, props, location layout, weather, and sensory cues drawn from St_6/St_3. Clearly mark any new local details or promises that should be flagged upward to St_6.',
    interactive:
      'Collaborate on local sensory details, staging constraints, props, and character readiness for this chapter while staying anchored to St_6 and St_3. Surface missing physical details or canon tensions before finalizing.',
  },
  St_10: {
    label: 'Scene Outline',
    singleShot:
      'Draft or refine this scene brief with Goal, Conflict, Outcome, POV, location, cast present, and pacing target aligned with St_7/St_8. Flag any continuity drift or unbriefed props before moving to beats.',
    interactive:
      'Collaborate on scene dramatic goal, conflict, outcome, subtext, and character dynamics relative to St_7 and St_8. Ask targeted questions about unspoken motives and staging transitions before finalizing.',
  },
  St_11: {
    label: 'Scene Story Beats',
    singleShot:
      'Output numbered, sequential story micro-beats anchored to the St_10 scene brief, specifying intent, active characters, sensory cues, micro-turns, and rough word targets. Do not write finished prose; flag skipped transitions or unbriefed props.',
    interactive:
      'Collaborate on granular sequential scene beats aligned to St_10 without drafting finished prose. Probe for missing physical transitions, dropped props, weak micro-turns, or premature reveals before locking the beat list.',
  },
  St_12: {
    label: 'Beat to Prose',
    singleShot:
      'Draft finished prose strictly for the requested beat or scene excerpt, honoring the style guide, POV, tense, active cast, and sensory cues. Maintain seamless continuity from attached prior prose and flag any improvised canon or beat drift.',
    interactive:
      'Collaborate iteratively on prose voice, pacing, dialogue subtext, and sensory grounding for the active beat or scene. Surface continuity mismatches with St_11 beats or style drift before committing to final prose.',
  },
  St_Diag: {
    label: 'Diagnostic Stage',
    singleShot:
      'Run the requested diagnostic prompt clearly and concisely against the attached context files. Surface any warnings, missing context, or formatting issues explicitly for verification.',
    interactive:
      'Collaborate iteratively to verify prompt handling, context attachment, and warning behavior. Keep responses concise and highlight any unexpected behavior or missing inputs.',
  },
};

export function validateInstructionOverride(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new Error('Instruction override must be a string.');
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_INSTRUCTION_CHARS) {
    throw new Error(`Instruction override exceeds ${MAX_INSTRUCTION_CHARS.toLocaleString()} characters.`);
  }
  return trimmed;
}

export function composeSystemInstructions(
  baseInstruction: string,
  taskInstruction?: string
): string {
  const base = baseInstruction.trim();
  const task = (taskInstruction ?? '').trim();
  if (base && task) {
    return `Base System Instructions:\n${base}\n\nTask Instructions:\n${task}`;
  }
  return base || task;
}

function getLayerDefaults(stagePath?: string): {
  layerId: string;
  defaults: LayerTaskDefaults;
} {
  const stageId = extractStageIdFromPath(stagePath ?? '');
  if (stageId && LAYER_TASK_INSTRUCTIONS[stageId]) {
    return { layerId: stageId, defaults: LAYER_TASK_INSTRUCTIONS[stageId] };
  }
  return { layerId: 'Root', defaults: LAYER_TASK_INSTRUCTIONS.Root };
}

export function resolveDefaultTaskInstruction(params: {
  registry: RegistryConfig;
  toolId: string;
  prefix?: 'To_' | 'Sp_';
  interactiveMode?: boolean;
  isBeatProse?: boolean;
  stagePath?: string;
}): {
  taskInstruction: string;
  taskSourceLabel: string;
  toolLabel: string;
} {
  const { registry, toolId, prefix, interactiveMode, isBeatProse, stagePath } = params;
  const artifactSpecs = getStepArtifactSpecs(toolId, prefix);
  const artifactPrompt = formatArtifactContractPrompt(artifactSpecs);

  if (
    toolId === 'Sp_12_AssembleScene' ||
    (prefix === 'Sp_' && toolId === '12_AssembleScene')
  ) {
    return {
      toolLabel: 'Assemble Scene',
      taskSourceLabel: 'Step default: St_12 (Beat to Prose) · Assemble Scene',
      taskInstruction:
        'Layer: St_12 — Beat to Prose. Task: Assemble Scene. Compile accepted scene beats into cohesive continuous prose for scene_assembled.md, preserve voice and transitions across beat boundaries, and append a concise scene delta summary flagging any canon or beat drift without inventing new plot events.' +
        (artifactPrompt ? `\n\n${artifactPrompt}` : ''),
    };
  }

  if (isBeatProse || toolId === 'beat_prose_studio' || toolId === 'Sp_12_DraftBeat' || toolId === '12_DraftBeat') {
    return {
      toolLabel: 'Beat-to-Prose Studio',
      taskSourceLabel: 'Layer default: St_12 (Beat to Prose) · Beat-to-Prose Studio',
      taskInstruction:
        'Draft finished prose strictly for the single assigned beat. Honor the beat intent, active cast, and sensory cues, maintain seamless continuity from the previous beat excerpt, and stop cleanly once the beat resolves.',
    };
  }

  for (const stage of registry.stages) {
    const matchedStep = stage.steps.find(
      (s) => s.id === toolId || (prefix === 'Sp_' && s.id === `Sp_${toolId}`)
    );
    if (matchedStep) {
      const desc = matchedStep.description?.trim();
      const isInteractive = matchedStep.toolKind === 'interactive-notes-ai';
      const layerPrefix = `Layer: ${stage.id} — ${stage.label}.`;
      const baseStepTask = desc
        ? `${layerPrefix} Task: ${matchedStep.label}. ${desc}${
            isInteractive
              ? ' Collaborate iteratively and surface ambiguities or missing details before finalizing.'
              : ' Complete this step concisely using the attached context files and note any missing details clearly.'
          }`
        : `${layerPrefix} Complete the "${matchedStep.label}" step using the attached context files and the author's prompt.`;
      return {
        toolLabel: matchedStep.label,
        taskSourceLabel: `Step default: ${stage.id} (${stage.label}) · ${matchedStep.label}`,
        taskInstruction: artifactPrompt ? `${baseStepTask}\n\n${artifactPrompt}` : baseStepTask,
      };
    }

    const matchedTool = stage.tools.find((t) => t.id === toolId);
    if (
      matchedTool &&
      matchedTool.id !== 'single_shot_ai' &&
      matchedTool.id !== 'interactive_notes_ai' &&
      matchedTool.id !== 'layer_notes_builder'
    ) {
      const desc = matchedTool.description?.trim();
      return {
        toolLabel: matchedTool.label,
        taskSourceLabel: `Tool default: ${stage.id} (${stage.label}) · ${matchedTool.label}`,
        taskInstruction: desc
          ? `Layer: ${stage.id} — ${stage.label}. Task: ${matchedTool.label}. ${desc}`
          : `Layer: ${stage.id} — ${stage.label}. Complete the "${matchedTool.label}" task using the attached context files and the author's prompt.`,
      };
    }
  }

  const { layerId, defaults } = getLayerDefaults(stagePath);
  const layerSourcePrefix =
    layerId === 'Root'
      ? `Layer default: ${defaults.label}`
      : `Layer default: ${layerId} (${defaults.label})`;

  if (toolId === 'layer_notes_builder') {
    const artifactPrompt = formatArtifactContractPrompt(getStepArtifactSpecs(toolId, prefix));
    const baseTask = [
      `Layer: ${layerId} — ${defaults.label}. Task: Layer Notes Builder.`,
      'Synthesize a clean, well-structured `notes.md` for this layer using the attached expected layer files and previous layer(s) `notes.md` files.',
      'Do NOT invent unbriefed facts, and do NOT place questions, TODOs, warnings, or missing-information checklists inside `notes.md`.',
      'Missing Information Notice (keep STRICTLY OUTSIDE the `artifact:notes.md` block):',
      'If any expected information is missing, contradictory, or ambiguous, list each gap briefly in its own fenced block:',
      '```missing-info',
      '- <specific missing detail or question>',
      '```',
      'When the author replies with missing details or requests a revision, emit an updated clean `artifact:notes.md` incorporating their answers and drop resolved items from `missing-info`.',
    ].join('\n');
    return {
      toolLabel: 'Layer Notes Builder',
      taskSourceLabel: `${layerSourcePrefix} · Layer Notes Builder`,
      taskInstruction: artifactPrompt ? `${baseTask}\n\n${artifactPrompt}` : baseTask,
    };
  }

  if (interactiveMode || toolId === 'interactive_notes_ai') {
    return {
      toolLabel: 'Interactive Notes AI',
      taskSourceLabel: `${layerSourcePrefix} · Interactive Notes AI`,
      taskInstruction: defaults.interactive,
    };
  }

  return {
    toolLabel: 'Single-Shot AI',
    taskSourceLabel: `${layerSourcePrefix} · Single-Shot AI`,
    taskInstruction: defaults.singleShot,
  };
}

export function buildInstructionDefaults(params: {
  registry: RegistryConfig;
  settings: EffectiveSettings;
  toolId: string;
  prefix?: 'To_' | 'Sp_';
  interactiveMode?: boolean;
  isBeatProse?: boolean;
  stagePath?: string;
}): InstructionDefaults {
  const baseInstruction = String(params.settings.values.system_prompt ?? '').trim();
  const baseSourceLabel =
    params.settings.provenance.system_prompt?.sourceLabel || 'Global: backends.yaml';
  const task = resolveDefaultTaskInstruction({
    registry: params.registry,
    toolId: params.toolId,
    prefix: params.prefix,
    interactiveMode: params.interactiveMode,
    isBeatProse: params.isBeatProse,
    stagePath: params.stagePath,
  });
  const expectedArtifacts = getStepArtifactSpecs(params.toolId, params.prefix);
  const recommendedContext = getStepRecommendedContext(
    params.toolId,
    params.prefix,
    params.stagePath
  );

  return {
    toolId: params.toolId,
    toolLabel: task.toolLabel,
    baseInstruction,
    baseSourceLabel,
    taskInstruction: task.taskInstruction,
    taskSourceLabel: task.taskSourceLabel,
    ...(expectedArtifacts.length > 0 ? { expectedArtifacts } : {}),
    ...(recommendedContext.length > 0 ? { recommendedContext } : {}),
  };
}
