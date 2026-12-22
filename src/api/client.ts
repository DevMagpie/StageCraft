import type {
  BackendStatusSummary,
  BeatWorkspaceState,
  ChatMessage,
  ContextBreakdown,
  DownstreamChangeMode,
  EffectiveSettings,
  GitCommitSuggestion,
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

  getBackends: () => requestJson<BackendStatusSummary>('/api/backends'),

  listStageFiles: (projectName: string, stagePath: string) =>
    requestJson<{ files: StageFileEntry[] }>(
      `/api/projects/${encodeURIComponent(projectName)}/files?stagePath=${encodeURIComponent(
        stagePath
      )}`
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
    updates: SettingValueMap
  ) =>
    requestJson<{
      settings: EffectiveSettings;
      commitSuggestion: GitCommitSuggestion;
    }>(`/api/projects/${encodeURIComponent(projectName)}/overrides`, {
      method: 'PUT',
      body: JSON.stringify({ scopePath, targetStagePath, updates }),
    }),

  estimateContext: (
    projectName: string,
    stagePath: string,
    contextFiles: string[],
    prompt: string,
    history: ChatMessage[]
  ) =>
    requestJson<{ breakdown: ContextBreakdown }>(
      `/api/projects/${encodeURIComponent(projectName)}/context-estimate`,
      {
        method: 'POST',
        body: JSON.stringify({ stagePath, contextFiles, prompt, history }),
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
    }
  ) =>
    requestJson<{ run: SavedRunRecord; commitSuggestion: GitCommitSuggestion }>(
      `/api/projects/${encodeURIComponent(projectName)}/ai-run`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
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
    requestJson<{ run: SavedRunRecord; commitSuggestion: GitCommitSuggestion }>(
      `/api/projects/${encodeURIComponent(projectName)}/runs/${runIndex}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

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

  getBeats: (projectName: string, stagePath: string) =>
    requestJson<{ state: BeatWorkspaceState }>(
      `/api/projects/${encodeURIComponent(projectName)}/beats?stagePath=${encodeURIComponent(
        stagePath
      )}`
    ),

  runBeat: (
    projectName: string,
    beatIndex: number,
    payload: { stagePath: string; prompt?: string; forceContinue?: boolean }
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
