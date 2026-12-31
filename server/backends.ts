import type {
  BackendModelInfo,
  BackendStatusSummary,
  ChatMessage,
  GenerationStreamEvent,
  GenerationTelemetry,
  LoadedModelInfo,
} from '../src/shared/types.ts';
import { normalizeKeepAlive, type ParsedBackendsFile } from './registry.ts';
import { estimateTokenCount } from './contextBudget.ts';

export interface BackendGenerateRequest {
  model: string;
  systemPrompt: string;
  contextFiles: Array<{ name: string; content: string }>;
  prompt: string;
  history: ChatMessage[];
  temperature: number;
  numCtx: number;
  maxTokens: number;
  keepAlive?: string | number;
  forceContinue?: boolean;
}

export interface BackendGenerateResult {
  output: string;
  hasWarning: boolean;
  warningReason?: string;
  model: string;
  backendId: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    maxContextTokens: number;
  };
  telemetry?: GenerationTelemetry;
}

export type StreamCallback = (
  event: Extract<GenerationStreamEvent, { type: 'status' | 'chunk' }>
) => void;

export interface GenerationTimeoutDetails {
  timeoutMs: number;
  partialOutput: string;
  model: string;
  backendId: string;
  tokens: number;
  tokensPerSecond?: number;
  elapsedMs: number;
}

export class GenerationTimeoutError extends Error {
  readonly timedOut = true;
  readonly timeoutMs: number;
  readonly partialOutput: string;
  readonly model: string;
  readonly backendId: string;
  readonly tokens: number;
  readonly tokensPerSecond?: number;
  readonly elapsedMs: number;

  constructor(message: string, details: GenerationTimeoutDetails) {
    super(message);
    this.name = 'GenerationTimeoutError';
    this.timeoutMs = details.timeoutMs;
    this.partialOutput = details.partialOutput;
    this.model = details.model;
    this.backendId = details.backendId;
    this.tokens = details.tokens;
    this.tokensPerSecond = details.tokensPerSecond;
    this.elapsedMs = details.elapsedMs;
  }
}

/**
 * Inactivity timeout controller that resets its countdown whenever the backend
 * sends a response header or stream chunk.
 */
export class IdleTimeoutController {
  private readonly controller = new AbortController();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private _timedOut = false;
  private readonly timeoutMs: number;
  private readonly onTimeout?: () => void;

  constructor(timeoutMs: number, onTimeout?: () => void) {
    this.timeoutMs = Math.max(50, timeoutMs);
    this.onTimeout = onTimeout;
    this.reset();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get timedOut(): boolean {
    return this._timedOut;
  }

  reset(): void {
    if (this._timedOut || this.controller.signal.aborted) return;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this._timedOut = true;
      this.onTimeout?.();
      this.controller.abort(
        new Error(`No response received within ${formatTimeoutDuration(this.timeoutMs)}.`)
      );
    }, this.timeoutMs);
  }

  clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

function formatTimeoutDuration(timeoutMs: number): string {
  if (timeoutMs < 1000) return `${Math.round(timeoutMs)}ms`;
  const seconds = timeoutMs / 1000;
  return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`;
}

export interface LLMBackend {
  readonly id: string;
  readonly label: string;
  readonly type: 'ollama' | 'lorem_ipsum';
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly endpoint?: string;
  readonly defaultModel: string;
  readonly defaultKeepAlive: string;

  healthCheck(): Promise<{ reachable: boolean; error?: string }>;
  listModels(): Promise<BackendModelInfo[]>;
  listRunningModels(): Promise<LoadedModelInfo[]>;
  loadModel(
    model?: string,
    keepAlive?: string | number
  ): Promise<{
    loaded: string;
    keepAlive: string;
    loadDurationMs?: number;
    modelInfo?: LoadedModelInfo;
  }>;
  unloadModel(model?: string): Promise<{ unloaded: string[] }>;
  generate(request: BackendGenerateRequest): Promise<BackendGenerateResult>;
  generateStream(
    request: BackendGenerateRequest,
    onEvent: StreamCallback,
    signal?: AbortSignal
  ): Promise<BackendGenerateResult>;
}

const LOREM_PARAGRAPHS = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua, shaping the opening cadence and atmospheric tension across the manuscript.',
  'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Curabitur pretium tincidunt lacus, nulla gravida orci a odio, nullam varius turpis et commodo pharetra.',
  'Integer in mauris eu nibh euismod gravida. Duis ac tellus et risus vulputate vehicula. Donec lobortis risus a elit, et tempor orci ullamcorper sit amet, preserving continuity with prior stage notes.',
];

// Process-level state for the testing backend so unload/swap actions persist across BackendRegistry instantiations
const loremLoadedModels = new Map<string, LoadedModelInfo[]>();

const LOREM_MODEL_SIZES: Record<string, { sizeBytes: number; sizeVramBytes: number; details: string }> = {
  'lorem-editorial-v1': {
    sizeBytes: 4_800_000_000,
    sizeVramBytes: 4_100_000_000,
    details: '4.8B · Q4_K_M (mock)',
  },
  'lorem-concise-v1': {
    sizeBytes: 2_200_000_000,
    sizeVramBytes: 2_200_000_000,
    details: '2.2B · Q4_K_M (mock)',
  },
  'lorem-longform-v2': {
    sizeBytes: 8_900_000_000,
    sizeVramBytes: 6_400_000_000,
    details: '8.9B · Q5_K_M (mock)',
  },
};

export function computeGpuPercent(sizeBytes: number, sizeVramBytes: number): number {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 0;
  if (!Number.isFinite(sizeVramBytes) || sizeVramBytes <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((sizeVramBytes / sizeBytes) * 100)));
}

function buildMockExpiry(keepAlive: string | number): string | undefined {
  const norm = normalizeKeepAlive(keepAlive);
  if (norm.apiValue === -1) {
    return new Date('2318-01-01T00:00:00.000Z').toISOString();
  }
  if (norm.apiValue === 0) return undefined;
  let ms = 5 * 60 * 1000;
  if (typeof norm.apiValue === 'number') {
    ms = norm.apiValue * 1000;
  } else {
    const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/i.exec(norm.apiValue);
    if (match) {
      const value = Number(match[1]);
      const unit = match[2].toLowerCase();
      const mult =
        unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
      ms = value * mult;
    }
  }
  return new Date(Date.now() + ms).toISOString();
}

export class LoremIpsumBackend implements LLMBackend {
  readonly id: string;
  readonly label: string;
  readonly type = 'lorem_ipsum' as const;
  readonly configured = true;
  readonly enabled: boolean;
  readonly defaultModel: string;
  readonly defaultKeepAlive: string;

  constructor(
    id: string,
    config: {
      label?: string;
      enabled?: boolean;
      default_model?: string;
      keep_alive?: string | number;
    }
  ) {
    this.id = id;
    this.label = config.label ?? 'Lorem Ipsum (Testing Backend)';
    this.enabled = config.enabled ?? true;
    this.defaultModel = config.default_model ?? 'lorem-editorial-v1';
    this.defaultKeepAlive = normalizeKeepAlive(config.keep_alive).label;
  }

  async healthCheck(): Promise<{ reachable: boolean; error?: string }> {
    return { reachable: this.enabled };
  }

  async listModels(): Promise<BackendModelInfo[]> {
    return [
      {
        name: 'lorem-editorial-v1',
        size: LOREM_MODEL_SIZES['lorem-editorial-v1'].sizeBytes,
        details: 'Structured prose & beat mock (4k ctx)',
      },
      {
        name: 'lorem-concise-v1',
        size: LOREM_MODEL_SIZES['lorem-concise-v1'].sizeBytes,
        details: 'Short diagnostic test output',
      },
      {
        name: 'lorem-longform-v2',
        size: LOREM_MODEL_SIZES['lorem-longform-v2'].sizeBytes,
        details: 'Extended multi-paragraph test output',
      },
    ];
  }

  async listRunningModels(): Promise<LoadedModelInfo[]> {
    if (!this.enabled) return [];
    const current = loremLoadedModels.get(this.id) ?? [];
    const now = Date.now();
    const active = current.filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > now);
    loremLoadedModels.set(this.id, active);
    return active;
  }

  async loadModel(
    model?: string,
    keepAlive?: string | number
  ): Promise<{
    loaded: string;
    keepAlive: string;
    loadDurationMs?: number;
    modelInfo?: LoadedModelInfo;
  }> {
    if (!this.enabled) {
      throw new Error(`Request rejected: Backend "${this.id}" is disabled in backends.yaml.`);
    }
    const target = model?.trim() || this.defaultModel;
    if (!target) {
      throw new Error('Request rejected: Specify a model name to load.');
    }
    const norm = normalizeKeepAlive(keepAlive ?? this.defaultKeepAlive);
    if (norm.apiValue === 0) {
      throw new Error(
        'Request rejected: keep_alive cannot be "0" when preloading a model (0 unloads immediately). Choose a duration like "5m", "15m", or "-1".'
      );
    }
    this.markModelLoaded(target, norm.apiValue);
    const running = await this.listRunningModels();
    const modelInfo = running.find((m) => m.name === target);
    return {
      loaded: target,
      keepAlive: norm.label,
      loadDurationMs: 120,
      modelInfo,
    };
  }

  async unloadModel(model?: string): Promise<{ unloaded: string[] }> {
    const current = await this.listRunningModels();
    if (!model) {
      loremLoadedModels.set(this.id, []);
      return { unloaded: current.map((m) => m.name) };
    }
    const next = current.filter((m) => m.name !== model);
    const removed = current.filter((m) => m.name === model).map((m) => m.name);
    loremLoadedModels.set(this.id, next);
    return { unloaded: removed };
  }

  private buildMockResult(request: BackendGenerateRequest): {
    output: string;
    hasWarning: boolean;
    warningReason?: string;
    selectedModel: string;
    promptTokens: number;
    completionTokens: number;
  } {
    const selectedModel = request.model || this.defaultModel;
    const promptLower = request.prompt.toLowerCase();
    const wantsWarning =
      !request.forceContinue &&
      (promptLower.includes('[warn]') ||
        promptLower.includes('trigger warning') ||
        promptLower.includes('ambiguous'));

    const nonEmptyContextFiles = request.contextFiles.filter(
      (f) => f.content.trim().length > 0
    );
    const contextSummary =
      nonEmptyContextFiles.length > 0
        ? `Referenced stage context: ${nonEmptyContextFiles.map((f) => f.name).join(', ')}.`
        : 'No stage context files attached.';

    let output = '';
    let hasWarning = false;
    let warningReason: string | undefined;

    if (wantsWarning) {
      hasWarning = true;
      warningReason =
        'Additional setting clarity or character motivation was requested before finalizing this draft.';
      output = [
        `WARNING: ${warningReason}`,
        '',
        'Before committing full prose, please confirm:',
        '1. Which character viewpoint anchors this sequence?',
        '2. Should the tone lean speculative or grounded?',
        '',
        `*Context note*: ${contextSummary}`,
      ].join('\n');
    } else {
      const paragraphCount =
        selectedModel === 'lorem-concise-v1' ? 1 : selectedModel === 'lorem-longform-v2' ? 4 : 2;
      const body = LOREM_PARAGRAPHS.slice(0, paragraphCount).join('\n\n');
      const continuationTag = request.forceContinue ? ' (Continued upon author directive)' : '';
      const heading = `### Draft Output${continuationTag}`;
      const trimmedPrompt = request.prompt.trim();
      const promptEcho = trimmedPrompt
        ? `> Prompt focus: ${trimmedPrompt.slice(0, 140)}`
        : '> Prompt focus: (No initial user input — running from instructions and context)';

      const isLayerNotesTask = request.systemPrompt.includes('Missing Information Notice');
      const isRevisionResolved =
        promptLower.includes('address the missing') ||
        promptLower.includes('[resolved]') ||
        promptLower.includes('[no-gaps]');

      const artifactBlocks: string[] = [];
      let externalMissingBlock = '';

      const isIntegrationReviewTask =
        request.systemPrompt.includes('Task: 1-to-1 Integration Review') &&
        !request.systemPrompt.includes('Required Handoff Artifacts');
      const isCharacterExpansionTask =
        request.systemPrompt.includes('Task: Character Expansion') &&
        !request.systemPrompt.includes('Required Handoff Artifacts');
      const isCoreCharacterTask = request.systemPrompt.includes('Task: Core Character List');

      if (isIntegrationReviewTask) {
        const pairMatch = request.systemPrompt.match(
          /comparing\s+"([^"]+)"\s+and\s+"([^"]+)"/i
        );
        const nameA = pairMatch?.[1] ?? (nonEmptyContextFiles[0]?.name ?? 'Character A');
        const nameB = pairMatch?.[2] ?? (nonEmptyContextFiles[1]?.name ?? 'Character B');
        const textA = (nonEmptyContextFiles[0]?.content ?? '').toLowerCase();
        const textB = (nonEmptyContextFiles[1]?.content ?? '').toLowerCase();

        // Surface simple obvious contradictions in test fixtures; otherwise emit a short review sentence.
        if (promptLower.includes('[clear]') || (textA.includes('consistent') && textB.includes('consistent'))) {
          output = 'No discrepancies found.';
        } else if (
          (textA.includes('only child') && textB.includes('sister')) ||
          (textB.includes('only child') && textA.includes('sister')) ||
          (textA.includes('brother') && textB.includes('only child')) ||
          (textB.includes('brother') && textA.includes('only child'))
        ) {
          output = `${nameA} and ${nameB} disagree on sibling status ("only child" vs. having a sibling).`;
        } else if (
          (textA.includes('never met') && textB.includes('childhood')) ||
          (textB.includes('never met') && textA.includes('childhood'))
        ) {
          output = `${nameA} and ${nameB} conflict on prior history ("never met" vs. knowing each other since childhood).`;
        } else {
          output = `Verify the shared timeline and relationship framing between ${nameA} and ${nameB} for consistency.`;
        }
      } else if (isCharacterExpansionTask) {
        const nameMatch = request.systemPrompt.match(/for\s+"([^"]+)"/i);
        const charName = nameMatch?.[1] ?? 'Character';
        const blurbMatch = request.systemPrompt.match(/Core blurb:\s*(.+)/i);
        const blurb = blurbMatch?.[1]?.trim() ?? 'Essential role and relationships drawn from the core character list.';
        output = [
          `# ${charName}`,
          '',
          `> Core summary: ${blurb}`,
          '',
          '## Role & Relationships',
          `- ${blurb}`,
          '- Keep direct relationships aligned with the other files in this stage.',
          '',
          '## Background',
          `- Raised in circumstances shaped by the story’s central conflict; key turning points tie back to upstream premise notes.`,
          '',
          '## Motivation & Conflict',
          `- Driven by a concrete personal need that collides with the plot’s primary stakes.`,
          '',
          '## Personality & Voice',
          '- Distinct speech rhythm, practical decision habits, and one telling physical mannerism.',
          '',
          '## Key Secrets or Flaws',
          '- Holds one private loyalty or blind spot that complicates alliances across later arcs.',
          '',
          '## Continuity Notes',
          `- ${contextSummary}`,
        ].join('\n');
      } else if (isLayerNotesTask) {
        const sources =
          nonEmptyContextFiles.length > 0
            ? nonEmptyContextFiles.map((f) => `- \`${f.name}\``).join('\n')
            : '- (No non-empty context files attached yet)';
        const cleanFocus = trimmedPrompt
          ? trimmedPrompt.replace(/\s+/g, ' ').slice(0, 180)
          : 'Synthesized from expected layer files and ancestor notes.';
        const notesLines = [
          '# Layer Notes',
          '',
          `> Focus: ${cleanFocus}`,
          '',
          '## Source Context Reviewed',
          sources,
          '',
          '## Key Decisions & Continuity',
          '- Core intent and constraints carried forward from the attached upstream files.',
          '- Maintain voice, stakes, and canon boundaries established in previous layers.',
          ...(isRevisionResolved
            ? [
                '',
                '## Author Additions',
                `- Incorporated author clarification: ${cleanFocus}`,
              ]
            : []),
        ];
        artifactBlocks.push(`\`\`\`artifact:notes.md\n${notesLines.join('\n')}\n\`\`\``);

        if (!isRevisionResolved) {
          const gapItems =
            nonEmptyContextFiles.length === 0
              ? [
                  'No non-empty upstream files were attached — add expected layer files or describe the core goal for this layer.',
                  'Confirm the primary conflict, tone, or target outcome before finalizing these notes.',
                ]
              : [
                  'Confirm whether any character motivations or world constraints should shift at this layer.',
                  'Specify any key reveal, prop, or pacing target not explicitly covered in the attached files.',
                ];
          externalMissingBlock = [
            '```missing-info',
            ...gapItems.map((item) => `- ${item}`),
            '```',
          ].join('\n');
        }
      } else if (isCoreCharacterTask) {
        const coreLines = [
          '# Core Character List',
          '',
          '## Protagonist',
          'Lead viewpoint character navigating the central conflict. Loyal to a fault and pressured by an old promise.',
          '',
          '## Antagonist',
          'Direct foil driving the opposing agenda. Shares a complicated history with the protagonist.',
        ];
        artifactBlocks.push(`\`\`\`artifact:core_characters.md\n${coreLines.join('\n')}\n\`\`\``);
      } else {
        // Detect required handoff artifacts declared by the step instruction contract
        const reqSectionIdx = request.systemPrompt.indexOf('Required Handoff Artifacts');
        if (reqSectionIdx !== -1) {
          const section = request.systemPrompt.slice(reqSectionIdx);
          const lineRe = /^-\s+([A-Za-z0-9._-]+)\s+\((markdown|yaml|text),\s+for\s+([^)]+)\):\s*(.*)$/gm;
          let m: RegExpExecArray | null;
          while ((m = lineRe.exec(section)) !== null) {
            const [, fileName, format, downstream, desc] = m;
            const cleanFocus = trimmedPrompt
              ? trimmedPrompt.replace(/\s+/g, ' ').slice(0, 140)
              : 'Run from instructions and attached context';
            let blockBody = '';
            if (fileName === 'story_beats.yaml') {
              blockBody = [
                'beats:',
                '  - index: 0',
                '    title: "Opening Grounding Beat"',
                `    intent: "Establish immediate scene pressure around: ${cleanFocus.replace(/"/g, "'")}"`,
                '    activeCharacters:',
                '      - "Maren Solis"',
                '    cues:',
                '      - "salt air"',
                '      - "low brass light"',
                '    targetWords: 180',
                '  - index: 1',
                '    title: "Escalating Discovery Beat"',
                '    intent: "Surface the core obstacle and sharpen character tension without premature resolution."',
                '    activeCharacters:',
                '      - "Maren Solis"',
                '      - "Capt. Tomas Vane"',
                '    cues:',
                '      - "clipped pause"',
                '      - "ledger entry"',
                '    targetWords: 200',
                '  - index: 2',
                '    title: "Closing Turn Beat"',
                '    intent: "End on a concrete yes-but outcome that hands off cleanly to the next scene."',
                '    activeCharacters:',
                '      - "Maren Solis"',
                '    cues:',
                '      - "distant foghorn"',
                '      - "locked chart drawer"',
                '    targetWords: 190',
              ].join('\n');
            } else if (format === 'yaml') {
              blockBody = [
                `artifact: "${fileName}"`,
                `downstream_layers: [${downstream.split(',').map((d) => `"${d.trim()}"`).join(', ')}]`,
                `focus: "${cleanFocus.replace(/"/g, "'")}"`,
                'status: "draft"',
                'entries:',
                `  - id: "${fileName.replace(/\W+/g, '_')}_01"`,
                `    summary: "${(desc || 'Primary handoff entry').replace(/"/g, "'")}"`,
                '    continuity_note: "Aligned with attached upstream context."',
                `  - id: "${fileName.replace(/\W+/g, '_')}_02"`,
                '    summary: "Secondary milestone or detail queued for downstream expansion."',
                '    continuity_note: "Verify against sibling stage notes before finalizing."',
              ].join('\n');
            } else {
              blockBody = [
                `# ${fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
                '',
                `> Handoff target: ${downstream}`,
                `> Focus: ${cleanFocus}`,
                '',
                body,
                '',
                `## Next-Layer Handoff Notes`,
                `- ${desc || 'Carry forward core facts and tone constraints to the next layer.'}`,
                `- ${contextSummary}`,
              ].join('\n');
            }
            artifactBlocks.push(`\`\`\`artifact:${fileName}\n${blockBody}\n\`\`\``);
          }
        }
      }

      if (!isIntegrationReviewTask && !isCharacterExpansionTask) {
        const sections = [heading, promptEcho];
        if (!isLayerNotesTask && !isCoreCharacterTask) {
          sections.push(body);
        }
        if (artifactBlocks.length > 0) {
          sections.push(...artifactBlocks);
        }
        if (externalMissingBlock) {
          sections.push(externalMissingBlock);
        }
        sections.push(`*${contextSummary}*`);
        const assembledOutput = sections.join('\n\n');

        if (promptLower.includes('[think]')) {
          const thinkBlock = [
            '<think>',
            trimmedPrompt
              ? `Considering the author’s prompt: "${trimmedPrompt.slice(0, 120)}".`
              : 'No initial user prompt provided; running directly from instructions and attached context.',
            `Checking attached context (${nonEmptyContextFiles.length} file(s)) to avoid inventing unbriefed canon.`,
            'Structuring the visible response and any required handoff artifacts separately from these reasoning notes.',
            '</think>',
          ].join('\n');
          output = `${thinkBlock}\n\n${assembledOutput}`;
        } else {
          output = assembledOutput;
        }
      }
    }

    const promptText = [
      request.systemPrompt,
      ...nonEmptyContextFiles.map((f) => f.content),
      ...request.history.filter((h) => !h.excludedFromHistory).map((h) => h.content),
      request.prompt,
    ].join('\n');

    return {
      output,
      hasWarning,
      warningReason,
      selectedModel,
      promptTokens: estimateTokenCount(promptText),
      completionTokens: estimateTokenCount(output),
    };
  }

  private markModelLoaded(model: string, keepAlive: string | number) {
    const norm = normalizeKeepAlive(keepAlive);
    if (norm.apiValue === 0) {
      loremLoadedModels.set(
        this.id,
        (loremLoadedModels.get(this.id) ?? []).filter((m) => m.name !== model)
      );
      return;
    }
    const spec = LOREM_MODEL_SIZES[model] ?? {
      sizeBytes: 4_800_000_000,
      sizeVramBytes: 4_100_000_000,
      details: 'mock',
    };
    const info: LoadedModelInfo = {
      name: model,
      sizeBytes: spec.sizeBytes,
      sizeVramBytes: spec.sizeVramBytes,
      gpuPercent: computeGpuPercent(spec.sizeBytes, spec.sizeVramBytes),
      expiresAt: buildMockExpiry(norm.apiValue),
      details: spec.details,
    };
    loremLoadedModels.set(this.id, [info]);
  }

  async generate(request: BackendGenerateRequest): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(`Backend "${this.id}" is disabled in backends.yaml.`);
    }
    const { output, hasWarning, warningReason, selectedModel, promptTokens, completionTokens } =
      this.buildMockResult(request);
    this.markModelLoaded(selectedModel, request.keepAlive ?? this.defaultKeepAlive);
    return {
      output,
      hasWarning,
      warningReason,
      model: selectedModel,
      backendId: this.id,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        maxContextTokens: request.numCtx,
      },
      telemetry: {
        tokensPerSecond: 64.0,
        loadDurationMs: 120,
        evalDurationMs: Math.round((completionTokens / 64) * 1000),
      },
    };
  }

  async generateStream(
    request: BackendGenerateRequest,
    onEvent: StreamCallback,
    signal?: AbortSignal
  ): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(`Backend "${this.id}" is disabled in backends.yaml.`);
    }
    const startedAt = Date.now();
    const { output, hasWarning, warningReason, selectedModel, promptTokens, completionTokens } =
      this.buildMockResult(request);

    const running = await this.listRunningModels();
    const alreadyLoaded = running.some((m) => m.name === selectedModel);
    const otherLoaded = running.find((m) => m.name !== selectedModel);

    if (!alreadyLoaded) {
      onEvent({
        type: 'status',
        phase: otherLoaded ? 'swapping' : 'loading',
        message: otherLoaded
          ? `Swapping model: unloading ${otherLoaded.name} and loading ${selectedModel}...`
          : `Loading ${selectedModel} into memory...`,
        model: selectedModel,
        previousModel: otherLoaded?.name,
        elapsedMs: Date.now() - startedAt,
      });
      await new Promise((resolve) => setTimeout(resolve, 180));
    } else {
      onEvent({
        type: 'status',
        phase: 'prompt_eval',
        message: `Evaluating prompt with ${selectedModel}...`,
        model: selectedModel,
        elapsedMs: Date.now() - startedAt,
      });
    }

    if (signal?.aborted) {
      throw new Error('Generation aborted by client.');
    }

    this.markModelLoaded(selectedModel, request.keepAlive ?? this.defaultKeepAlive);
    const loadDurationMs = Date.now() - startedAt;

    onEvent({
      type: 'status',
      phase: 'generating',
      message: `Generating with ${selectedModel}...`,
      model: selectedModel,
      elapsedMs: loadDurationMs,
    });

    const words = output.split(/(\s+)/);
    let assembled = '';
    const genStart = Date.now();
    const batchSize = Math.max(4, Math.ceil(words.length / 8));
    for (let i = 0; i < words.length; i += batchSize) {
      if (signal?.aborted) {
        throw new Error('Generation aborted by client.');
      }
      const delta = words.slice(i, i + batchSize).join('');
      assembled += delta;
      const tokens = estimateTokenCount(assembled);
      const genElapsedSec = Math.max(0.05, (Date.now() - genStart) / 1000);
      const tps = Number((tokens / genElapsedSec).toFixed(1));
      onEvent({
        type: 'chunk',
        delta,
        text: assembled,
        tokens,
        tokensPerSecond: tps,
        elapsedMs: Date.now() - startedAt,
        loadDurationMs,
      });
      await new Promise((resolve) => setTimeout(resolve, 35));
    }

    const totalEvalMs = Math.max(10, Date.now() - genStart);
    const finalTps = Number((completionTokens / (totalEvalMs / 1000)).toFixed(1));

    return {
      output,
      hasWarning,
      warningReason,
      model: selectedModel,
      backendId: this.id,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        maxContextTokens: request.numCtx,
      },
      telemetry: {
        tokensPerSecond: finalTps,
        loadDurationMs,
        evalDurationMs: totalEvalMs,
        totalDurationMs: Date.now() - startedAt,
      },
    };
  }
}

function validateOllamaEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid Ollama endpoint URL in backends.yaml: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported Ollama endpoint protocol "${parsed.protocol}". Use http: or https:.`);
  }
  return parsed;
}

export class OllamaBackend implements LLMBackend {
  readonly id: string;
  readonly label: string;
  readonly type = 'ollama' as const;
  readonly configured = true;
  readonly enabled: boolean;
  readonly endpoint: string;
  readonly defaultModel: string;
  readonly defaultKeepAlive: string;
  private readonly timeoutMs: number;

  constructor(
    id: string,
    config: {
      label?: string;
      enabled?: boolean;
      endpoint?: string;
      default_model?: string;
      keep_alive?: string | number;
      timeout_ms?: number;
    }
  ) {
    this.id = id;
    this.label = config.label ?? 'Remote Ollama';
    this.enabled = config.enabled ?? true;
    const rawEndpoint = config.endpoint?.trim() || '';
    if (!rawEndpoint) {
      throw new Error(`Ollama backend "${id}" is configured in backends.yaml without an endpoint.`);
    }
    const parsedUrl = validateOllamaEndpoint(rawEndpoint);
    this.endpoint = parsedUrl.toString().replace(/\/+$/, '');
    this.defaultModel = config.default_model ?? 'llama3.1:8b';
    this.defaultKeepAlive = normalizeKeepAlive(config.keep_alive).label;
    this.timeoutMs = Math.max(1000, Math.min(600000, Number(config.timeout_ms) || 120000));
  }

  async healthCheck(): Promise<{ reachable: boolean; error?: string }> {
    if (!this.enabled) {
      return { reachable: false, error: `Ollama backend "${this.id}" is disabled in backends.yaml.` };
    }
    try {
      const response = await fetch(`${this.endpoint}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 3500)),
      });
      if (!response.ok) {
        return {
          reachable: false,
          error: `Ollama at ${this.endpoint} returned HTTP ${response.status} (${response.statusText}).`,
        };
      }
      return { reachable: true };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        reachable: false,
        error: `Ollama instance at ${this.endpoint} is unresponsive: ${detail}`,
      };
    }
  }

  async listModels(): Promise<BackendModelInfo[]> {
    if (!this.enabled) {
      throw new Error(`Ollama backend "${this.id}" is disabled in backends.yaml.`);
    }
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 4000)),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Request rejected: Ollama at ${this.endpoint} is unresponsive while fetching models (${detail}).`
      );
    }
    if (!response.ok) {
      throw new Error(
        `Request rejected: Ollama at ${this.endpoint} returned HTTP ${response.status} when listing models.`
      );
    }
    const data = (await response.json()) as {
      models?: Array<{
        name: string;
        size?: number;
        modified_at?: string;
        details?: { parameter_size?: string; quantization_level?: string };
      }>;
    };
    return (data.models ?? []).map((m) => ({
      name: m.name,
      size: m.size,
      modifiedAt: m.modified_at,
      details: m.details
        ? [m.details.parameter_size, m.details.quantization_level].filter(Boolean).join(' · ')
        : undefined,
    }));
  }

  async listRunningModels(): Promise<LoadedModelInfo[]> {
    if (!this.enabled) return [];
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/ps`, {
        method: 'GET',
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 3500)),
      });
    } catch {
      return [];
    }
    if (!response.ok) return [];
    const data = (await response.json().catch(() => ({}))) as {
      models?: Array<{
        name?: string;
        model?: string;
        size?: number;
        size_vram?: number;
        expires_at?: string;
        details?: { parameter_size?: string; quantization_level?: string };
      }>;
    };
    return (data.models ?? []).map((m) => {
      const sizeBytes = Number(m.size ?? 0);
      const sizeVramBytes = Number(m.size_vram ?? 0);
      return {
        name: m.name || m.model || 'unknown',
        sizeBytes,
        sizeVramBytes,
        gpuPercent: computeGpuPercent(sizeBytes, sizeVramBytes),
        expiresAt: m.expires_at,
        details: m.details
          ? [m.details.parameter_size, m.details.quantization_level].filter(Boolean).join(' · ')
          : undefined,
      };
    });
  }

  async loadModel(
    model?: string,
    keepAlive?: string | number
  ): Promise<{
    loaded: string;
    keepAlive: string;
    loadDurationMs?: number;
    modelInfo?: LoadedModelInfo;
  }> {
    if (!this.enabled) {
      throw new Error(`Request rejected: Ollama backend "${this.id}" is disabled in backends.yaml.`);
    }
    const target = model?.trim() || this.defaultModel;
    if (!target) {
      throw new Error('Request rejected: Specify a model name to load.');
    }
    const norm = normalizeKeepAlive(keepAlive ?? this.defaultKeepAlive);
    if (norm.apiValue === 0) {
      throw new Error(
        'Request rejected: keep_alive cannot be "0" when preloading a model (0 unloads immediately). Choose a duration like "5m", "15m", or "-1".'
      );
    }

    // Use a generous timeout because cold-loading a large model onto VRAM can exceed normal generation timeouts.
    const preloadTimeoutMs = Math.max(this.timeoutMs * 4, 300_000);
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: target,
          keep_alive: norm.apiValue,
          stream: false,
        }),
        signal: AbortSignal.timeout(preloadTimeoutMs),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Request rejected: Failed to load "${target}" in Ollama at ${this.endpoint} (${detail}).`
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Request rejected by Ollama (${response.status}) when loading "${target}": ${errText || response.statusText}`
      );
    }

    const data = (await response.json().catch(() => ({}))) as { load_duration?: number };
    const loadDurationMs =
      typeof data.load_duration === 'number' && Number.isFinite(data.load_duration)
        ? Math.round(data.load_duration / 1_000_000)
        : undefined;

    let modelInfo: LoadedModelInfo | undefined;
    try {
      const running = await this.listRunningModels();
      modelInfo = running.find(
        (m) => m.name === target || m.name === `${target}:latest`
      );
    } catch {
      // Non-fatal: the model loaded successfully even if /api/ps failed immediately after
    }

    return {
      loaded: target,
      keepAlive: norm.label,
      loadDurationMs,
      modelInfo,
    };
  }

  async unloadModel(model?: string): Promise<{ unloaded: string[] }> {
    if (!this.enabled) {
      throw new Error(`Request rejected: Ollama backend "${this.id}" is disabled in backends.yaml.`);
    }
    const targets: string[] = [];
    if (model && model.trim()) {
      targets.push(model.trim());
    } else {
      const running = await this.listRunningModels();
      targets.push(...running.map((m) => m.name));
    }
    if (targets.length === 0) {
      return { unloaded: [] };
    }

    const unloaded: string[] = [];
    for (const target of targets) {
      let response: Response;
      try {
        response = await fetch(`${this.endpoint}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: target,
            keep_alive: 0,
            stream: false,
          }),
          signal: AbortSignal.timeout(Math.min(this.timeoutMs, 15000)),
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Request rejected: Failed to unload "${target}" from Ollama at ${this.endpoint} (${detail}).`
        );
      }
      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(
          `Request rejected by Ollama (${response.status}) when unloading "${target}": ${errText || response.statusText}`
        );
      }
      unloaded.push(target);
    }
    return { unloaded };
  }

  private buildMessages(request: BackendGenerateRequest) {
    return buildOllamaMessages(request);
  }

  private buildResult(
    selectedModel: string,
    output: string,
    messages: Array<{ content: string }>,
    numCtx: number,
    stats: {
      prompt_eval_count?: number;
      prompt_eval_duration?: number;
      eval_count?: number;
      eval_duration?: number;
      load_duration?: number;
      total_duration?: number;
    },
    fallbackEvalMs?: number
  ): BackendGenerateResult {
    const trimmed = output.trim();
    const hasWarning = /^WARNING:/i.test(trimmed);
    const warningReason = hasWarning
      ? trimmed.split('\n')[0].replace(/^WARNING:\s*/i, '').trim()
      : undefined;

    const promptTokens =
      stats.prompt_eval_count ?? estimateTokenCount(messages.map((m) => m.content).join('\n'));
    const completionTokens = stats.eval_count ?? estimateTokenCount(output);

    const loadDurationMs =
      stats.load_duration !== undefined ? Math.round(stats.load_duration / 1e6) : undefined;
    const promptEvalDurationMs =
      stats.prompt_eval_duration !== undefined
        ? Math.round(stats.prompt_eval_duration / 1e6)
        : undefined;
    const evalDurationMs =
      stats.eval_duration !== undefined
        ? Math.round(stats.eval_duration / 1e6)
        : fallbackEvalMs;
    const totalDurationMs =
      stats.total_duration !== undefined ? Math.round(stats.total_duration / 1e6) : undefined;

    const tokensPerSecond =
      evalDurationMs && evalDurationMs > 0
        ? Number((completionTokens / (evalDurationMs / 1000)).toFixed(1))
        : undefined;
    const promptTokensPerSecond =
      promptEvalDurationMs && promptEvalDurationMs > 0
        ? Number((promptTokens / (promptEvalDurationMs / 1000)).toFixed(1))
        : undefined;

    return {
      output,
      hasWarning,
      warningReason,
      model: selectedModel,
      backendId: this.id,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        maxContextTokens: numCtx,
      },
      telemetry: {
        tokensPerSecond,
        promptTokensPerSecond,
        loadDurationMs,
        promptEvalDurationMs,
        evalDurationMs,
        totalDurationMs,
      },
    };
  }

  async generate(request: BackendGenerateRequest): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(
        `Request rejected: Ollama backend "${this.id}" is disabled in backends.yaml.`
      );
    }

    const messages = this.buildMessages(request);
    const selectedModel = request.model || this.defaultModel;
    const keepAlive = normalizeKeepAlive(request.keepAlive ?? this.defaultKeepAlive).apiValue;
    const startedAt = Date.now();
    const idleTimeout = new IdleTimeoutController(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: false,
          keep_alive: keepAlive,
          options: {
            temperature: request.temperature,
            num_ctx: request.numCtx,
            num_predict: request.maxTokens,
          },
        }),
        signal: idleTimeout.signal,
      });
      idleTimeout.reset();
    } catch (err) {
      idleTimeout.clear();
      if (idleTimeout.timedOut) {
        throw new GenerationTimeoutError(
          `Ollama at ${this.endpoint} timed out after ${formatTimeoutDuration(this.timeoutMs)} without responding.`,
          {
            timeoutMs: this.timeoutMs,
            partialOutput: '',
            model: selectedModel,
            backendId: this.id,
            tokens: 0,
            elapsedMs: Date.now() - startedAt,
          }
        );
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Request rejected: Ollama backend at ${this.endpoint} is unresponsive (${detail}). Verify the remote machine is running Ollama and reachable.`
      );
    }

    if (!response.ok) {
      idleTimeout.clear();
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Request rejected by Ollama (${response.status}): ${errText || response.statusText}`
      );
    }

    let payload: {
      message?: { content?: string };
      prompt_eval_count?: number;
      prompt_eval_duration?: number;
      eval_count?: number;
      eval_duration?: number;
      load_duration?: number;
      total_duration?: number;
    };
    try {
      payload = (await response.json()) as typeof payload;
    } catch (err) {
      if (idleTimeout.timedOut) {
        throw new GenerationTimeoutError(
          `Ollama at ${this.endpoint} timed out after ${formatTimeoutDuration(this.timeoutMs)} while finishing the response.`,
          {
            timeoutMs: this.timeoutMs,
            partialOutput: '',
            model: selectedModel,
            backendId: this.id,
            tokens: 0,
            elapsedMs: Date.now() - startedAt,
          }
        );
      }
      throw err;
    } finally {
      idleTimeout.clear();
    }

    return this.buildResult(
      selectedModel,
      payload.message?.content ?? '',
      messages,
      request.numCtx,
      payload
    );
  }

  async generateStream(
    request: BackendGenerateRequest,
    onEvent: StreamCallback,
    signal?: AbortSignal
  ): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(
        `Request rejected: Ollama backend "${this.id}" is disabled in backends.yaml.`
      );
    }

    const startedAt = Date.now();
    const messages = this.buildMessages(request);
    const selectedModel = request.model || this.defaultModel;
    const keepAlive = normalizeKeepAlive(request.keepAlive ?? this.defaultKeepAlive).apiValue;

    onEvent({
      type: 'status',
      phase: 'checking',
      message: `Checking loaded models on ${this.label}...`,
      model: selectedModel,
      elapsedMs: 0,
    });

    const running = await this.listRunningModels();
    const alreadyLoaded = running.some(
      (m) => m.name === selectedModel || m.name === `${selectedModel}:latest`
    );
    const otherLoaded = running.find(
      (m) => m.name !== selectedModel && m.name !== `${selectedModel}:latest`
    );

    if (!alreadyLoaded) {
      onEvent({
        type: 'status',
        phase: otherLoaded ? 'swapping' : 'loading',
        message: otherLoaded
          ? `Swapping model: unloading ${otherLoaded.name} and loading ${selectedModel}...`
          : `Loading ${selectedModel} into memory...`,
        model: selectedModel,
        previousModel: otherLoaded?.name,
        elapsedMs: Date.now() - startedAt,
      });
    } else {
      onEvent({
        type: 'status',
        phase: 'prompt_eval',
        message: `Evaluating prompt with ${selectedModel}...`,
        model: selectedModel,
        elapsedMs: Date.now() - startedAt,
      });
    }

    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const idleTimeout = new IdleTimeoutController(this.timeoutMs, () => {
      activeReader?.cancel().catch(() => {});
    });
    const combinedSignal = signal
      ? AbortSignal.any([signal, idleTimeout.signal])
      : idleTimeout.signal;

    const buildTimeoutError = (
      partialOutput: string,
      tokenCount: number,
      firstTokenAt: number | null
    ): GenerationTimeoutError => {
      const now = Date.now();
      const liveTps =
        firstTokenAt !== null && tokenCount > 0
          ? Number((tokenCount / Math.max(0.05, (now - firstTokenAt) / 1000)).toFixed(1))
          : undefined;
      const waitLabel = formatTimeoutDuration(this.timeoutMs);
      const message = partialOutput.trim()
        ? `Ollama stopped responding for ${waitLabel}. Showing partial output received before the timeout.`
        : `Ollama did not respond within ${waitLabel}. Verify the model is loaded and reachable.`;
      return new GenerationTimeoutError(message, {
        timeoutMs: this.timeoutMs,
        partialOutput,
        model: selectedModel,
        backendId: this.id,
        tokens: tokenCount,
        tokensPerSecond: liveTps,
        elapsedMs: now - startedAt,
      });
    };

    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: true,
          keep_alive: keepAlive,
          options: {
            temperature: request.temperature,
            num_ctx: request.numCtx,
            num_predict: request.maxTokens,
          },
        }),
        signal: combinedSignal,
      });
      idleTimeout.reset();
    } catch (err) {
      idleTimeout.clear();
      if (idleTimeout.timedOut) {
        throw buildTimeoutError('', 0, null);
      }
      if (signal?.aborted) {
        throw new Error('Generation aborted by client.');
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Request rejected: Ollama backend at ${this.endpoint} is unresponsive (${detail}). Verify the remote machine is running Ollama and reachable.`
      );
    }

    if (!response.ok) {
      idleTimeout.clear();
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Request rejected by Ollama (${response.status}): ${errText || response.statusText}`
      );
    }

    if (!response.body) {
      idleTimeout.clear();
      throw new Error(`Request rejected: Ollama at ${this.endpoint} returned an empty stream.`);
    }

    const reader = response.body.getReader();
    activeReader = reader;
    const decoder = new TextDecoder();
    let buffer = '';
    let assembled = '';
    let tokenCount = 0;
    let firstTokenAt: number | null = null;
    let lastEmitAt = 0;
    let finalStats: {
      prompt_eval_count?: number;
      prompt_eval_duration?: number;
      eval_count?: number;
      eval_duration?: number;
      load_duration?: number;
      total_duration?: number;
    } = {};

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (idleTimeout.timedOut) {
          throw buildTimeoutError(assembled, tokenCount, firstTokenAt);
        }
        if (done) break;
        // Reset idle timeout whenever any data arrives from Ollama
        idleTimeout.reset();

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const chunk = JSON.parse(line) as {
            error?: string;
            message?: { content?: string };
            done?: boolean;
            prompt_eval_count?: number;
            prompt_eval_duration?: number;
            eval_count?: number;
            eval_duration?: number;
            load_duration?: number;
            total_duration?: number;
          };
          if (chunk.error) {
            throw new Error(`Request rejected by Ollama: ${chunk.error}`);
          }
          const delta = chunk.message?.content ?? '';
          if (delta) {
            const now = Date.now();
            if (firstTokenAt === null) {
              firstTokenAt = now;
              onEvent({
                type: 'status',
                phase: 'generating',
                message: `Generating with ${selectedModel}...`,
                model: selectedModel,
                elapsedMs: now - startedAt,
              });
            }
            assembled += delta;
            tokenCount += 1;
            const genElapsedSec = Math.max(0.05, (now - firstTokenAt) / 1000);
            const liveTps = Number((tokenCount / genElapsedSec).toFixed(1));
            if (now - lastEmitAt >= 45 || tokenCount <= 2) {
              lastEmitAt = now;
              onEvent({
                type: 'chunk',
                delta,
                text: assembled,
                tokens: tokenCount,
                tokensPerSecond: liveTps,
                elapsedMs: now - startedAt,
              });
            }
          }
          if (chunk.done) {
            finalStats = chunk;
          }
        }
      }
    } catch (err) {
      if (idleTimeout.timedOut) {
        throw buildTimeoutError(assembled, tokenCount, firstTokenAt);
      }
      if (signal?.aborted) {
        throw new Error('Generation aborted by client.');
      }
      throw err;
    } finally {
      idleTimeout.clear();
      activeReader = null;
      reader.releaseLock();
    }

    const fallbackEvalMs = firstTokenAt !== null ? Math.max(10, Date.now() - firstTokenAt) : undefined;
    return this.buildResult(selectedModel, assembled, messages, request.numCtx, finalStats, fallbackEvalMs);
  }
}

export function buildOllamaMessages(
  request: BackendGenerateRequest
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const nonEmptyContextFiles = request.contextFiles.filter(
    (f) => f.content.trim().length > 0
  );
  const contextSection =
    nonEmptyContextFiles.length > 0
      ? [
          'Attached Context Files (provided source material — reference these directly):',
          ...nonEmptyContextFiles.map(
            (f) =>
              `--- BEGIN FILE: ${f.name} ---\n${f.content.trimEnd()}\n--- END FILE: ${f.name} ---`
          ),
        ].join('\n\n')
      : '';

  const activeHistory = request.history
    .filter((m) => !m.excludedFromHistory)
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    {
      role: 'system',
      content: request.systemPrompt,
    },
  ];

  const trimmedPrompt = request.prompt.trim();
  const hasCurrentUserTurn = Boolean(trimmedPrompt || request.forceContinue);

  if (activeHistory.length === 0) {
    const userBody = hasCurrentUserTurn
      ? request.forceContinue
        ? `${trimmedPrompt || 'Continue anyway.'}\n\n[Author directive: Proceed anyway using your best judgement despite earlier warnings.]`
        : trimmedPrompt
      : 'Proceed using the system instructions, task instructions, and the attached context files above.';
    messages.push({
      role: 'user',
      content: contextSection ? `${contextSection}\n\n${userBody}` : userBody,
    });
  } else {
    if (contextSection) {
      if (activeHistory[0].role === 'user') {
        activeHistory[0] = {
          role: 'user',
          content: `${contextSection}\n\n${activeHistory[0].content}`,
        };
      } else {
        messages.push({ role: 'user', content: contextSection });
      }
    }
    messages.push(...activeHistory);
    if (hasCurrentUserTurn) {
      const baseUserContent = trimmedPrompt || 'Continue anyway.';
      const withDirective = request.forceContinue
        ? `${baseUserContent}\n\n[Author directive: Proceed anyway using your best judgement despite earlier warnings.]`
        : baseUserContent;
      const manifestNote =
        nonEmptyContextFiles.length > 0
          ? `\n\n[Attached context files included above: ${nonEmptyContextFiles.map((f) => f.name).join(', ')}]`
          : '';
      messages.push({
        role: 'user',
        content: `${withDirective}${manifestNote}`,
      });
    }
  }

  return messages;
}

export class BackendRegistry {
  private readonly backends = new Map<string, LLMBackend>();
  private readonly configErrors = new Map<string, string>();
  public readonly activeBackendId: string;
  public readonly defaultKeepAlive: string;

  constructor(config: ParsedBackendsFile) {
    this.activeBackendId = config.active_backend || 'lorem_ipsum';
    this.defaultKeepAlive = normalizeKeepAlive(config.defaults?.keep_alive).label;

    for (const [id, entry] of Object.entries(config.backends)) {
      try {
        const entryWithFallback = {
          ...entry,
          keep_alive: entry.keep_alive ?? this.defaultKeepAlive,
        };
        if (entry.type === 'lorem_ipsum') {
          this.backends.set(id, new LoremIpsumBackend(id, entryWithFallback));
        } else if (entry.type === 'ollama') {
          this.backends.set(id, new OllamaBackend(id, entryWithFallback));
        }
      } catch (err) {
        this.configErrors.set(id, err instanceof Error ? err.message : String(err));
      }
    }

    if (!this.backends.has('lorem_ipsum')) {
      this.backends.set(
        'lorem_ipsum',
        new LoremIpsumBackend('lorem_ipsum', {
          label: 'Lorem Ipsum (Testing Backend)',
          enabled: true,
          default_model: 'lorem-editorial-v1',
          keep_alive: this.defaultKeepAlive,
        })
      );
    }
  }

  getBackend(backendId?: string): LLMBackend {
    const id = backendId || this.activeBackendId;
    const configErr = this.configErrors.get(id);
    if (configErr) {
      throw new Error(`Request rejected: ${configErr}`);
    }
    const backend = this.backends.get(id);
    if (!backend) {
      throw new Error(
        `Request rejected: Backend "${id}" is not configured in backends.yaml.`
      );
    }
    if (!backend.enabled) {
      throw new Error(`Request rejected: Backend "${id}" is disabled in backends.yaml.`);
    }
    return backend;
  }

  async getStatusSummary(): Promise<BackendStatusSummary> {
    const entries: BackendStatusSummary['backends'] = [];

    for (const backend of this.backends.values()) {
      const health = await backend.healthCheck();
      let availableModels: BackendModelInfo[] = [];
      let runningModels: LoadedModelInfo[] = [];
      let error = health.error;

      if (health.reachable) {
        try {
          [availableModels, runningModels] = await Promise.all([
            backend.listModels(),
            backend.listRunningModels(),
          ]);
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
      }

      entries.push({
        id: backend.id,
        label: backend.label,
        type: backend.type,
        configured: backend.configured,
        enabled: backend.enabled,
        reachable: health.reachable,
        endpoint: backend.endpoint,
        defaultModel: backend.defaultModel,
        defaultKeepAlive: backend.defaultKeepAlive,
        availableModels,
        runningModels,
        error,
      });
    }

    for (const [id, configError] of this.configErrors.entries()) {
      entries.push({
        id,
        label: id,
        type: id.includes('ollama') ? 'ollama' : 'lorem_ipsum',
        configured: true,
        enabled: true,
        reachable: false,
        defaultModel: '',
        defaultKeepAlive: this.defaultKeepAlive,
        availableModels: [],
        runningModels: [],
        error: configError,
      });
    }

    return {
      activeBackendId: this.activeBackendId,
      defaultKeepAlive: this.defaultKeepAlive,
      backends: entries,
    };
  }
}
