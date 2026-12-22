import type {
  BackendModelInfo,
  BackendStatusSummary,
  ChatMessage,
} from '../src/shared/types.ts';
import type { ParsedBackendsFile } from './registry.ts';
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
}

export interface LLMBackend {
  readonly id: string;
  readonly label: string;
  readonly type: 'ollama' | 'lorem_ipsum';
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly endpoint?: string;
  readonly defaultModel: string;

  healthCheck(): Promise<{ reachable: boolean; error?: string }>;
  listModels(): Promise<BackendModelInfo[]>;
  generate(request: BackendGenerateRequest): Promise<BackendGenerateResult>;
}

const LOREM_PARAGRAPHS = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua, shaping the opening cadence and atmospheric tension across the manuscript.',
  'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Curabitur pretium tincidunt lacus, nulla gravida orci a odio, nullam varius turpis et commodo pharetra.',
  'Integer in mauris eu nibh euismod gravida. Duis ac tellus et risus vulputate vehicula. Donec lobortis risus a elit, et tempor orci ullamcorper sit amet, preserving continuity with prior stage notes.',
];

export class LoremIpsumBackend implements LLMBackend {
  readonly id: string;
  readonly label: string;
  readonly type = 'lorem_ipsum' as const;
  readonly configured = true;
  readonly enabled: boolean;
  readonly defaultModel: string;

  constructor(id: string, config: { label?: string; enabled?: boolean; default_model?: string }) {
    this.id = id;
    this.label = config.label ?? 'Lorem Ipsum (Testing Backend)';
    this.enabled = config.enabled ?? true;
    this.defaultModel = config.default_model ?? 'lorem-editorial-v1';
  }

  async healthCheck(): Promise<{ reachable: boolean; error?: string }> {
    return { reachable: this.enabled };
  }

  async listModels(): Promise<BackendModelInfo[]> {
    return [
      { name: 'lorem-editorial-v1', details: 'Structured prose & beat mock (4k ctx)' },
      { name: 'lorem-concise-v1', details: 'Short diagnostic test output' },
      { name: 'lorem-longform-v2', details: 'Extended multi-paragraph test output' },
    ];
  }

  async generate(request: BackendGenerateRequest): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(`Backend "${this.id}" is disabled in backends.yaml.`);
    }

    const promptLower = request.prompt.toLowerCase();
    const wantsWarning =
      !request.forceContinue &&
      (promptLower.includes('[warn]') ||
        promptLower.includes('trigger warning') ||
        promptLower.includes('ambiguous'));

    const contextSummary =
      request.contextFiles.length > 0
        ? `Referenced stage context: ${request.contextFiles.map((f) => f.name).join(', ')}.`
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
        request.model === 'lorem-concise-v1' ? 1 : request.model === 'lorem-longform-v2' ? 4 : 2;
      const body = LOREM_PARAGRAPHS.slice(0, paragraphCount).join('\n\n');
      const continuationTag = request.forceContinue ? ' (Continued upon author directive)' : '';
      const heading = `### Draft Output${continuationTag}`;
      const promptEcho = `> Prompt focus: ${request.prompt.trim().slice(0, 140)}`;
      output = `${heading}\n\n${promptEcho}\n\n${body}\n\n*${contextSummary}*`;
    }

    const promptText = [
      request.systemPrompt,
      ...request.contextFiles.map((f) => f.content),
      ...request.history.map((h) => h.content),
      request.prompt,
    ].join('\n');

    const promptTokens = estimateTokenCount(promptText);
    const completionTokens = estimateTokenCount(output);

    return {
      output,
      hasWarning,
      warningReason,
      model: request.model || this.defaultModel,
      backendId: this.id,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        maxContextTokens: request.numCtx,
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
  private readonly timeoutMs: number;

  constructor(
    id: string,
    config: {
      label?: string;
      enabled?: boolean;
      endpoint?: string;
      default_model?: string;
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
    this.timeoutMs = Math.max(1000, Math.min(120000, Number(config.timeout_ms) || 10000));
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

  async generate(request: BackendGenerateRequest): Promise<BackendGenerateResult> {
    if (!this.enabled) {
      throw new Error(
        `Request rejected: Ollama backend "${this.id}" is disabled in backends.yaml.`
      );
    }

    const contextSection =
      request.contextFiles.length > 0
        ? request.contextFiles
            .map((f) => `--- FILE: ${f.name} ---\n${f.content}`)
            .join('\n\n')
        : '';

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content: contextSection
          ? `${request.systemPrompt}\n\nStage Context Files:\n${contextSection}`
          : request.systemPrompt,
      },
      ...request.history.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      {
        role: 'user',
        content: request.forceContinue
          ? `${request.prompt}\n\n[Author directive: Proceed anyway using your best judgement despite earlier warnings.]`
          : request.prompt,
      },
    ];

    const selectedModel = request.model || this.defaultModel;
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: false,
          options: {
            temperature: request.temperature,
            num_ctx: request.numCtx,
            num_predict: request.maxTokens,
          },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Request rejected: Ollama backend at ${this.endpoint} is unresponsive (${detail}). Verify the remote machine is running Ollama and reachable.`
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Request rejected by Ollama (${response.status}): ${errText || response.statusText}`
      );
    }

    const payload = (await response.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };

    const output = payload.message?.content ?? '';
    const trimmed = output.trim();
    const hasWarning = /^WARNING:/i.test(trimmed);
    const warningReason = hasWarning
      ? trimmed.split('\n')[0].replace(/^WARNING:\s*/i, '').trim()
      : undefined;

    const promptTokens =
      payload.prompt_eval_count ??
      estimateTokenCount(messages.map((m) => m.content).join('\n'));
    const completionTokens = payload.eval_count ?? estimateTokenCount(output);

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
    };
  }
}

export class BackendRegistry {
  private readonly backends = new Map<string, LLMBackend>();
  private readonly configErrors = new Map<string, string>();
  public readonly activeBackendId: string;

  constructor(config: ParsedBackendsFile) {
    this.activeBackendId = config.active_backend || 'lorem_ipsum';

    for (const [id, entry] of Object.entries(config.backends)) {
      try {
        if (entry.type === 'lorem_ipsum') {
          this.backends.set(id, new LoremIpsumBackend(id, entry));
        } else if (entry.type === 'ollama') {
          this.backends.set(id, new OllamaBackend(id, entry));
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
      let error = health.error;

      if (health.reachable) {
        try {
          availableModels = await backend.listModels();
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
        availableModels,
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
        availableModels: [],
        error: configError,
      });
    }

    return {
      activeBackendId: this.activeBackendId,
      backends: entries,
    };
  }
}
