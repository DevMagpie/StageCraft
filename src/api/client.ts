import type {
  BackendStatusSummary,
  BeatWorkspaceState,
  CharacterIntegrationReviewEntry,
  CharacterReviewStatus,
  CharacterWorkflowState,
  ChatMessage,
  ContextBreakdown,
  DownstreamChangeMode,
  EffectiveSettings,
  GenerationStreamEvent,
  GitCommitSuggestion,
  InstructionDefaults,
  OverrideTarget,
  ProjectAuthorshipManifest,
  ProjectContextFileEntry,
  ProjectSummary,
  ProjectWorkspaceState,
  RunStatus,
  SavedRunRecord,
  SettingValueMap,
  StageFileEntry,
} from '../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

async function consumeSseStream(
  url: string,
  body: unknown,
  onEvent: (event: GenerationStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }

  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processFrame = (frame: string) => {
    const lines = frame.split('\n');
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as GenerationStreamEvent;
          onEvent(parsed);
        } catch {
          // Ignore malformed keep-alive or partial chunk frames
        }
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf('\n\n');
    while (separatorIdx !== -1) {
      const frame = buffer.slice(0, separatorIdx);
      buffer = buffer.slice(separatorIdx + 2);
      processFrame(frame);
      separatorIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processFrame(buffer);
  }
}

export const api = {
  listProjects: () => requestJson<{ projects: ProjectSummary[] }>('/api/projects'),

  createProject: (name: string, seedStarterFiles = true) =>
    requestJson<{ project: ProjectSummary }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name, seedStarterFiles }),
    }),

  deleteProject: (name: string) =>
    requestJson<{ deleted: boolean; projects: ProjectSummary[] }>(
      `/api/projects/${encodeURIComponent(name)}`,
      { method: 'DELETE' }
    ),

  getWorkspace: (projectName: string) =>
    requestJson<ProjectWorkspaceState>(
      `/api/projects/${encodeURIComponent(projectName)}/workspace`
    ),

  getAuthorship: (projectName: string) =>
    requestJson<{ manifest: ProjectAuthorshipManifest }>(
      `/api/projects/${encodeURIComponent(projectName)}/authorship`
    ),

  rescanAuthorship: (projectName: string) =>
    requestJson<{
      manifest: ProjectAuthorshipManifest;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/authorship/rescan`, {
      method: 'POST',
    }),

  overrideFileAuthorship: (
    projectName: string,
    relativePath: string,
    origin: 'human' | 'ai'
  ) =>
    requestJson<{
      manifest: ProjectAuthorshipManifest;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/authorship/file`, {
      method: 'PATCH',
      body: JSON.stringify({ relativePath, origin }),
    }),

  getBackends: () => requestJson<BackendStatusSummary>('/api/backends'),

  updateBackendDefaults: (keepAlive: string, backendId?: string) =>
    requestJson<BackendStatusSummary>('/api/backends/defaults', {
      method: 'PATCH',
      body: JSON.stringify({ keepAlive, backendId }),
    }),

  loadBackendModel: (backendId: string, model?: string, keepAlive?: string) =>
    requestJson<{
      loaded: string;
      keepAlive: string;
      loadDurationMs?: number;
      status: BackendStatusSummary;
    }>(`/api/backends/${encodeURIComponent(backendId)}/load`, {
      method: 'POST',
      body: JSON.stringify({ model, keepAlive }),
    }),

  unloadBackendModel: (backendId: string, model?: string) =>
    requestJson<{ unloaded: string[]; status: BackendStatusSummary }>(
      `/api/backends/${encodeURIComponent(backendId)}/unload`,
      {
        method: 'POST',
        body: JSON.stringify({ model }),
      }
    ),

  listStageFiles: (projectName: string, stagePath: string) =>
    requestJson<{ files: StageFileEntry[] }>(
      `/api/projects/${encodeURIComponent(projectName)}/files?stagePath=${encodeURIComponent(
        stagePath
      )}`
    ),

  listContextFiles: (projectName: string) =>
    requestJson<{ files: ProjectContextFileEntry[] }>(
      `/api/projects/${encodeURIComponent(projectName)}/context-files`
    ),

  readStageFile: (projectName: string, stagePath: string, fileName: string) =>
    requestJson<{ fileName: string; content: string }>(
      `/api/projects/${encodeURIComponent(projectName)}/file?stagePath=${encodeURIComponent(
        stagePath
      )}&fileName=${encodeURIComponent(fileName)}`
    ),

  writeStageFile: (
    projectName: string,
    stagePath: string,
    fileName: string,
    content: string
  ) =>
    requestJson<{
      saved: boolean;
      fileName: string;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/file`, {
      method: 'PUT',
      body: JSON.stringify({ stagePath, fileName, content }),
    }),

  createChildStage: (projectName: string, parentStagePath: string, stageId: string) =>
    requestJson<{
      created: { stageId: string; iteration: string; stagePath: string };
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/stages`, {
      method: 'POST',
      body: JSON.stringify({ parentStagePath, stageId }),
    }),

  deleteStageLayer: (projectName: string, stagePath: string) =>
    requestJson<{
      deleted: {
        stagePath: string;
        relativeToProject: string;
        parentStagePath: string;
        deletedDescendantCount: number;
        cleanedParentContainer: boolean;
      };
      commitSuggestion: GitCommitSuggestion;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/stages?stagePath=${encodeURIComponent(
        stagePath
      )}`,
      { method: 'DELETE' }
    ),

  getSettings: (projectName: string, stagePath: string) =>
    requestJson<{ settings: EffectiveSettings }>(
      `/api/projects/${encodeURIComponent(projectName)}/settings?stagePath=${encodeURIComponent(
        stagePath
      )}`
    ),

  saveOverride: (
    projectName: string,
    scopePath: string,
    targetStagePath: string,
    updates: SettingValueMap,
    targetScope?: OverrideTarget
  ) =>
    requestJson<{
      settings: EffectiveSettings;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/overrides`, {
      method: 'PUT',
      body: JSON.stringify({ scopePath, targetStagePath, updates, targetScope }),
    }),

  getInstructions: (
    projectName: string,
    stagePath: string,
    toolId: string,
    prefix: 'To_' | 'Sp_' = 'To_',
    options?: { interactiveMode?: boolean; isBeatProse?: boolean }
  ) =>
    requestJson<{ instructions: InstructionDefaults }>(
      `/api/projects/${encodeURIComponent(projectName)}/instructions?stagePath=${encodeURIComponent(
        stagePath
      )}&toolId=${encodeURIComponent(toolId)}&prefix=${encodeURIComponent(prefix)}${
        options?.interactiveMode ? '&interactiveMode=true' : ''
      }${options?.isBeatProse ? '&isBeatProse=true' : ''}`
    ),

  estimateContext: (
    projectName: string,
    stagePath: string,
    contextFiles: string[],
    prompt: string,
    history: ChatMessage[],
    options?: { systemInstruction?: string; taskInstruction?: string; beatIndex?: number }
  ) =>
    requestJson<{
      breakdown: ContextBreakdown;
      missingFiles?: string[];
      emptyFiles?: string[];
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/context-estimate`,
      {
        method: 'POST',
        body: JSON.stringify({
          stagePath,
          contextFiles,
          prompt,
          history,
          systemInstruction: options?.systemInstruction,
          taskInstruction: options?.taskInstruction,
          beatIndex: options?.beatIndex,
        }),
      }
    ),

  listRuns: (
    projectName: string,
    stagePath: string,
    toolId: string,
    prefix: 'To_' | 'Sp_' = 'To_'
  ) =>
    requestJson<{ runs: SavedRunRecord[] }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs?stagePath=${encodeURIComponent(
        stagePath
      )}&toolId=${encodeURIComponent(toolId)}&prefix=${encodeURIComponent(prefix)}`
    ),

  executeAiRun: (
    projectName: string,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      prompt: string;
      contextFiles: string[];
      history: ChatMessage[];
      forceContinue?: boolean;
      runIndex?: number;
      systemInstruction?: string;
      taskInstruction?: string;
    }
  ) =>
    requestJson<{ run: SavedRunRecord; commitSuggestion: GitCommitSuggestion }>(
      `/api/projects/${encodeURIComponent(projectName)}/ai-run`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  streamAiRun: (
    projectName: string,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      prompt: string;
      contextFiles: string[];
      history: ChatMessage[];
      forceContinue?: boolean;
      runIndex?: number;
      systemInstruction?: string;
      taskInstruction?: string;
    },
    onEvent: (event: GenerationStreamEvent) => void,
    signal?: AbortSignal
  ) =>
    consumeSseStream(
      `/api/projects/${encodeURIComponent(projectName)}/ai-run/stream`,
      payload,
      onEvent,
      signal
    ),

  updateRunStatus: (
    projectName: string,
    runIndex: number,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      status: RunStatus;
      output?: string;
    }
  ) =>
    requestJson<{
      run: SavedRunRecord;
      promotedFiles?: string[];
      commitSuggestion: GitCommitSuggestion;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  promoteRunArtifacts: (
    projectName: string,
    runIndex: number,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      fileName?: string;
    }
  ) =>
    requestJson<{
      run: SavedRunRecord;
      promotedFiles: string[];
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}/artifacts/promote`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  dismissRunWarning: (
    projectName: string,
    runIndex: number,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
    }
  ) =>
    requestJson<{ run: SavedRunRecord; commitSuggestion: GitCommitSuggestion }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}/dismiss-warning`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  setRunMessageExcluded: (
    projectName: string,
    runIndex: number,
    messageIndex: number,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      excluded: boolean;
    }
  ) =>
    requestJson<{ run: SavedRunRecord }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}/messages/${messageIndex}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  setAllRunMessagesExcluded: (
    projectName: string,
    runIndex: number,
    payload: {
      stagePath: string;
      toolId: string;
      prefix: 'To_' | 'Sp_';
      excluded: boolean;
    }
  ) =>
    requestJson<{ run: SavedRunRecord }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}/messages`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  getBeats: (projectName: string, stagePath: string) =>
    requestJson<{ state: BeatWorkspaceState }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats?stagePath=${encodeURIComponent(
        stagePath
      )}`
    ),

  runBeat: (
    projectName: string,
    beatIndex: number,
    payload: {
      stagePath: string;
      prompt?: string;
      forceContinue?: boolean;
      contextFiles?: string[];
      systemInstruction?: string;
      taskInstruction?: string;
    }
  ) =>
    requestJson<{
      run: SavedRunRecord;
      state: BeatWorkspaceState;
      commitSuggestion: GitCommitSuggestion;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats/${beatIndex}/run`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  streamBeatRun: (
    projectName: string,
    beatIndex: number,
    payload: {
      stagePath: string;
      prompt?: string;
      forceContinue?: boolean;
      contextFiles?: string[];
      systemInstruction?: string;
      taskInstruction?: string;
    },
    onEvent: (event: GenerationStreamEvent) => void,
    signal?: AbortSignal
  ) =>
    consumeSseStream(
      `/api/projects/${encodeURIComponent(projectName)}/beats/${beatIndex}/run/stream`,
      payload,
      onEvent,
      signal
    ),

  saveManualBeat: (
    projectName: string,
    beatIndex: number,
    payload: { stagePath: string; output: string }
  ) =>
    requestJson<{
      run: SavedRunRecord;
      state: BeatWorkspaceState;
      commitSuggestion: GitCommitSuggestion;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats/${beatIndex}/manual`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateBeatRun: (
    projectName: string,
    beatIndex: number,
    runIndex: number,
    payload: {
      stagePath: string;
      status?: RunStatus;
      output?: string;
      dismissWarning?: boolean;
    }
  ) =>
    requestJson<{
      run: SavedRunRecord;
      state: BeatWorkspaceState;
      commitSuggestion: GitCommitSuggestion;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats/${beatIndex}/runs/${runIndex}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  applyDownstreamBeats: (
    projectName: string,
    beatIndex: number,
    payload: { stagePath: string; mode: DownstreamChangeMode }
  ) =>
    requestJson<{
      result: { affectedBeats: number[]; deltaWritten: boolean; summary: string };
      state: BeatWorkspaceState;
      commitSuggestion: GitCommitSuggestion | null;
    }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats/${beatIndex}/downstream`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  assembleScene: (projectName: string, stagePath: string) =>
    requestJson<{
      assembled: { assembledProse: string; deltaSummary: string; missingOrStaleIndices: number[] };
      state: BeatWorkspaceState;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/beats/assemble`, {
      method: 'POST',
      body: JSON.stringify({ stagePath }),
    }),

  getCharacterWorkflow: (projectName: string, stagePath: string) =>
    requestJson<{ state: CharacterWorkflowState }>(
      `/api/projects/${encodeURIComponent(projectName)}/characters?stagePath=${encodeURIComponent(
        stagePath
      )}`
    ),

  saveCoreCharacters: (projectName: string, stagePath: string, content: string) =>
    requestJson<{ state: CharacterWorkflowState; commitSuggestion: GitCommitSuggestion }>(
      `/api/projects/${encodeURIComponent(projectName)}/characters/core`,
      {
        method: 'POST',
        body: JSON.stringify({ stagePath, content }),
      }
    ),

  saveCharacterDossier: (
    projectName: string,
    payload: {
      stagePath: string;
      characterName?: string;
      fileName?: string;
      content: string;
    }
  ) =>
    requestJson<{
      fileName: string;
      state: CharacterWorkflowState;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/characters/dossier`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  expandCharacter: (
    projectName: string,
    payload: {
      stagePath: string;
      characterName: string;
      blurb?: string;
      instructions?: string;
      saveToDisk?: boolean;
    }
  ) =>
    requestJson<{
      fileName: string;
      content: string;
      model: string;
      saved: boolean;
      state: CharacterWorkflowState;
      commitSuggestion?: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/characters/expand`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reviewCharacterPair: (
    projectName: string,
    payload: {
      stagePath: string;
      fileA: string;
      fileB: string;
      prompt?: string;
    }
  ) =>
    requestJson<{
      entry: CharacterIntegrationReviewEntry;
      state: CharacterWorkflowState;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/characters/review-pair`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCharacterReview: (
    projectName: string,
    payload: {
      stagePath: string;
      pairKey: string;
      status?: CharacterReviewStatus;
      note?: string;
    }
  ) =>
    requestJson<{
      entry: CharacterIntegrationReviewEntry;
      state: CharacterWorkflowState;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/characters/review`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  commitGit: (projectName: string, message: string, paths?: string[]) =>
    requestJson<{
      committed: boolean;
      hash?: string;
      message: string;
      uncommittedCount: number;
    }>(`/api/projects/${encodeURIComponent(projectName)}/git/commit`, {
      method: 'POST',
      body: JSON.stringify({ message, paths }),
    }),
};
