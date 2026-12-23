import type { EffectiveSettings, InstructionDefaults, RegistryConfig } from '../src/shared/types.ts';

export const MAX_INSTRUCTION_CHARS = 16_000;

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

export function resolveDefaultTaskInstruction(params: {
  registry: RegistryConfig;
  toolId: string;
  prefix?: 'To_' | 'Sp_';
  interactiveMode?: boolean;
  isBeatProse?: boolean;
}): {
  taskInstruction: string;
  taskSourceLabel: string;
  toolLabel: string;
} {
  const { registry, toolId, prefix, interactiveMode, isBeatProse } = params;

  if (isBeatProse || toolId === 'beat_prose_studio' || toolId === 'Sp_12_DraftBeat' || toolId === '12_DraftBeat') {
    return {
      toolLabel: 'Beat-to-Prose Studio',
      taskSourceLabel: 'Tool default: Beat-to-Prose Studio',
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
      return {
        toolLabel: matchedStep.label,
        taskSourceLabel: `Step default: ${matchedStep.label}`,
        taskInstruction: desc
          ? `Task: ${matchedStep.label}. ${desc}${
              isInteractive
                ? ' Collaborate iteratively and surface ambiguities or missing details before finalizing.'
                : ' Complete this step concisely using the attached context files and note any missing details clearly.'
            }`
          : `Complete the "${matchedStep.label}" step using the attached context files and the author's prompt.`,
      };
    }

    const matchedTool = stage.tools.find((t) => t.id === toolId);
    if (matchedTool && matchedTool.id !== 'single_shot_ai' && matchedTool.id !== 'interactive_notes_ai') {
      const desc = matchedTool.description?.trim();
      return {
        toolLabel: matchedTool.label,
        taskSourceLabel: `Tool default: ${matchedTool.label}`,
        taskInstruction: desc
          ? `Task: ${matchedTool.label}. ${desc}`
          : `Complete the "${matchedTool.label}" task using the attached context files and the author's prompt.`,
      };
    }
  }

  if (interactiveMode || toolId === 'interactive_notes_ai') {
    return {
      toolLabel: 'Interactive Notes AI',
      taskSourceLabel: 'Tool default: Interactive Notes AI',
      taskInstruction:
        'Collaborate iteratively with the author through concise notes and targeted follow-up questions. Surface ambiguities, continuity gaps, or trade-offs before committing to a final draft.',
    };
  }

  return {
    toolLabel: 'Single-Shot AI',
    taskSourceLabel: 'Tool default: Single-Shot AI',
    taskInstruction:
      'Produce a single, complete draft fulfilling the author’s prompt using the attached context files. Do not invent unbriefed canon facts; note missing details clearly.',
  };
}

export function buildInstructionDefaults(params: {
  registry: RegistryConfig;
  settings: EffectiveSettings;
  toolId: string;
  prefix?: 'To_' | 'Sp_';
  interactiveMode?: boolean;
  isBeatProse?: boolean;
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
  });

  return {
    toolId: params.toolId,
    toolLabel: task.toolLabel,
    baseInstruction,
    baseSourceLabel,
    taskInstruction: task.taskInstruction,
    taskSourceLabel: task.taskSourceLabel,
  };
}
