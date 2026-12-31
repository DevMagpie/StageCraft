export type ToolKind =
  | 'projects'
  | 'file-editor'
  | 'single-shot-ai'
  | 'interactive-notes-ai'
  | 'child-stage-creator'
  | 'beat-prose'
  | 'character-workflow';

export type StageFamilyId =
  | 'StageGeneral'
  | 'StageFoundation'
  | 'StageOutline'
  | 'StagePlotPoints'
  | 'StageWorldBuilding'
  | 'StageBeats'
  | 'StageProse'
  | 'StageDiagnostic';

export interface ToolDefinition {
  id: string;
  label: string;
  description: string;
  kind: ToolKind;
  outputPrefix?: 'To_' | 'Sp_';
  hidden?: boolean;
  disabled?: boolean;
  recommendedNext?: string[];
}

export interface StepDefinition {
  id: string;
  label: string;
  description: string;
  mode: 'sync' | 'async';
  toolKind: ToolKind;
  hidden?: boolean;
  disabled?: boolean;
  recommendedNext?: string[];
}

export interface StageFamilyDefinition {
  id: StageFamilyId;
  label: string;
  description: string;
  defaultSettings: SettingValueMap;
}

export interface StageDefinition {
  id: string; // e.g. 'St_Gen', 'St_0'..'St_12', 'St_Diag'
  label: string;
  description: string;
  family?: StageFamilyId;
  extends?: string; // Like-With-Like parent stage ID (e.g. 'St_4' extends 'St_1', 'St_6' extends 'St_3')
  recommendedChildren?: string[]; // Physical data child Stage IDs suggested inside this stage
  defaultSettings?: SettingValueMap;
  hidden?: boolean;
  disabled?: boolean;
  inheritGeneralTools?: boolean;
  tools: ToolDefinition[];
  steps: StepDefinition[];
}

export interface RegistryConfig {
  version: number;
  families?: StageFamilyDefinition[];
  stages: StageDefinition[];
}

export interface SettingValueMap {
  backend?: string;
  model?: string;
  temperature?: number;
  num_ctx?: number;
  max_tokens?: number;
  keep_alive?: string | number;
  system_prompt?: string;
  [key: string]: string | number | boolean | null | undefined;
}

export type OverrideTarget =
  | { kind: 'all' }
  | { kind: 'family'; id: string }
  | { kind: 'stage'; id: string };

export interface ScopedOverrideRules {
  general: SettingValueMap;
  families: Record<string, SettingValueMap>;
  stages: Record<string, SettingValueMap>;
}

export interface SettingProvenance {
  value: string | number | boolean;
  sourceLabel: string; // e.g. 'Global Default (backends.yaml)', 'Template: StageWorldBuilding → St_3 → St_6', 'St_0/0 (Ov_settings.yaml → St_12)'
  sourcePath: string; // relative stage path, '' for root, '__global__' for backends.yaml, '__template__:...' for family/stage template
  sourceLayer: 'system' | 'global' | 'template' | 'override';
  isOverride: boolean;
  overrideTarget?: OverrideTarget;
  overrideTargetLabel?: string;
}

export interface EffectiveSettings {
  values: {
    backend: string;
    model: string;
    temperature: number;
    num_ctx: number;
    max_tokens: number;
    keep_alive: string;
    system_prompt: string;
    [key: string]: string | number | boolean;
  };
  provenance: Record<string, SettingProvenance>;
  ancestorScopes: Array<{
    stagePath: string;
    label: string;
    hasOverride: boolean;
  }>;
  scopedRules?: Record<string, ScopedOverrideRules>;
}

export type AuthorshipOrigin = 'human' | 'ai' | 'mixed';

export type AuthorshipFileKind =
  | 'stage-file'
  | 'ai-run'
  | 'beat-prose'
  | 'assembled-scene';

export interface FileAuthorshipRecord {
  humanWords: number;
  aiWords: number;
  totalWords: number;
  humanPercent: number;
  aiPercent: number;
  origin: AuthorshipOrigin;
  lastEditedBy: 'human' | 'ai';
  fileKind: AuthorshipFileKind;
  updatedAt: string;
  model?: string;
  /** True when the run was rejected; kept for audit without inflating project AI totals. */
  excludedFromTotals?: boolean;
  /** True for derived assemblies like scene_assembled.md to avoid double-counting beats. */
  derived?: boolean;
}

export interface ProjectAuthorshipSummary {
  humanWords: number;
  aiWords: number;
  totalWords: number;
  humanPercent: number;
  aiPercent: number;
  trackedFiles: number;
  humanOnlyFiles: number;
  aiOnlyFiles: number;
  mixedFiles: number;
  excludedRejectedAiWords: number;
}

export interface ProjectAuthorshipManifest {
  version: number;
  updatedAt: string;
  summary: ProjectAuthorshipSummary;
  files: Record<string, FileAuthorshipRecord>;
}

export interface StageFileEntry {
  name: string;
  relativePath: string;
  kind: 'markdown' | 'yaml' | 'other';
  sizeBytes: number;
  modifiedAt: string;
  prefixType: 'Ov_' | 'To_' | 'Sp_' | 'plain';
  authorship?: FileAuthorshipRecord;
}

export interface ProjectContextFileEntry {
  relativePath: string;
  name: string;
  stagePath: string;
  sourceType: 'stage-file' | 'run-output';
  sizeBytes: number;
  modifiedAt: string;
}

export interface StageNode {
  id: string; // e.g. 'root' or 'St_0/0/St_1/0'
  stageId: string; // e.g. 'Root' or 'St_0'
  family?: StageFamilyId;
  familyLabel?: string;
  iteration?: string; // e.g. '0', '1'
  stagePath: string; // '' for project root, or 'St_0/0/St_1/0'
  label: string;
  files: StageFileEntry[];
  overrideFiles: string[];
  toolRunFolders: Array<{ name: string; runs: number }>;
  stepRunFolders: Array<{ name: string; runs: number }>;
  children: StageNode[];
  hidden?: boolean;
  disabled?: boolean;
  upwardWarningCount?: number;
}

export interface ProjectSummary {
  name: string;
  createdAt: string;
  stageCount: number;
  hasGit: boolean;
  uncommittedCount: number;
  authorship?: ProjectAuthorshipSummary;
}

export interface ProjectWorkspaceState {
  project: ProjectSummary;
  tree: StageNode;
  registry: RegistryConfig;
  backends: BackendStatusSummary;
  authorship: ProjectAuthorshipManifest;
}

export interface BackendModelInfo {
  name: string;
  size?: number;
  modifiedAt?: string;
  details?: string;
}

export interface LoadedModelInfo {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  gpuPercent: number;
  expiresAt?: string;
  details?: string;
}

export interface BackendStatusSummary {
  activeBackendId: string;
  defaultKeepAlive: string;
  backends: Array<{
    id: string;
    label: string;
    type: 'ollama' | 'lorem_ipsum';
    configured: boolean;
    enabled: boolean;
    reachable: boolean;
    endpoint?: string;
    defaultModel: string;
    defaultKeepAlive: string;
    availableModels: BackendModelInfo[];
    runningModels: LoadedModelInfo[];
    error?: string;
  }>;
}

export interface GenerationTelemetry {
  tokensPerSecond?: number;
  promptTokensPerSecond?: number;
  loadDurationMs?: number;
  promptEvalDurationMs?: number;
  evalDurationMs?: number;
  totalDurationMs?: number;
}

export type GenerationStreamPhase =
  | 'checking'
  | 'loading'
  | 'swapping'
  | 'prompt_eval'
  | 'generating'
  | 'done'
  | 'error';

export type GenerationStreamEvent =
  | {
      type: 'status';
      phase: GenerationStreamPhase;
      message: string;
      model: string;
      previousModel?: string;
      elapsedMs: number;
    }
  | {
      type: 'chunk';
      delta: string;
      text: string;
      tokens: number;
      tokensPerSecond: number;
      elapsedMs: number;
      loadDurationMs?: number;
    }
  | {
      type: 'done';
      run: SavedRunRecord;
      commitSuggestion: GitCommitSuggestion;
      state?: BeatWorkspaceState;
    }
  | {
      type: 'error';
      error: string;
      timedOut?: boolean;
      partialOutput?: string;
      model?: string;
      tokens?: number;
      tokensPerSecond?: number;
      elapsedMs?: number;
    };

export type ArtifactFormat = 'markdown' | 'yaml' | 'text';

export interface ArtifactSpec {
  fileName: string;
  label: string;
  format: ArtifactFormat;
  description: string;
  downstreamLayers: string[]; // e.g. ['St_1'] or ['St_12']
  primary?: boolean;
}

export interface RunArtifactRecord {
  fileName: string;
  label: string;
  format: ArtifactFormat;
  description: string;
  downstreamLayers: string[];
  primary?: boolean;
  /** Relative path to the immutable copy inside the run folder (e.g. Sp_11_GenerateBeats/0/artifacts/story_beats.yaml) */
  runRelativePath: string;
  /** Relative path inside the project when promoted to the stage folder (e.g. St_0/0/.../St_11/0/story_beats.yaml) */
  stageRelativePath?: string;
  promoted: boolean;
  promotedAt?: string;
  sizeBytes: number;
  content?: string;
  fallbackGenerated?: boolean;
}

export interface RecommendedContextSpec {
  fileName: string;
  sourceLayer: string; // e.g. 'Root', 'St_0', 'St_1', 'Current Stage'
  reason: string;
  optional?: boolean;
}

export interface InstructionDefaults {
  toolId: string;
  toolLabel: string;
  baseInstruction: string;
  baseSourceLabel: string;
  taskInstruction: string;
  taskSourceLabel: string;
  expectedArtifacts?: ArtifactSpec[];
  recommendedContext?: RecommendedContextSpec[];
}

export interface ContextBreakdown {
  maxContextTokens: number;
  systemAndOverridesTokens: number;
  stageFilesTokens: number;
  promptAndHistoryTokens: number;
  usedTokens: number;
  freeTokens: number;
  usagePercent: number;
  fileBreakdown: Array<{
    name: string;
    tokens: number;
  }>;
}

export type RunStatus = 'pending' | 'accepted' | 'rejected';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  isWarning?: boolean;
  excludedFromHistory?: boolean;
}

export interface UpwardWarning {
  targetStagePath: string;
  targetLabel: string;
  summary: string;
  dismissed: boolean;
  dismissedAt?: string;
}

export interface SavedRunRecord {
  runIndex: number;
  folderName: string; // e.g. 'To_SingleShot/0' or 'Sp_12_DraftBeat/0'
  toolId: string;
  prefix: 'To_' | 'Sp_';
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  backend: string;
  model: string;
  prompt: string;
  output: string;
  hasWarning: boolean;
  warningReason?: string;
  upwardWarning?: UpwardWarning;
  stale?: boolean;
  staleReason?: string;
  contextFiles: string[];
  systemInstruction?: string;
  taskInstruction?: string;
  messages: ChatMessage[];
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    maxContextTokens: number;
  };
  telemetry?: GenerationTelemetry;
  artifacts?: RunArtifactRecord[];
}

export interface BeatDefinition {
  index: number;
  title: string;
  intent: string;
  activeCharacters?: string[];
  cues?: string[];
  targetWords?: number;
}

export type DownstreamChangeMode =
  | 'reset_later'
  | 'mark_stale'
  | 'resummarize_only'
  | 'ignore';

export interface BeatSlotState {
  beat: BeatDefinition;
  status: 'empty' | 'pending' | 'accepted' | 'manual' | 'rejected';
  activeRun: SavedRunRecord | null;
  runs: SavedRunRecord[];
  stale: boolean;
  staleReason?: string;
  upwardWarning?: UpwardWarning | null;
}

export interface BeatWorkspaceState {
  stagePath: string;
  beatsSourcePath: string;
  beats: BeatSlotState[];
  assembledProse: string;
  deltaSummary: string;
  missingOrStaleIndices: number[];
  upwardWarnings: Array<{
    beatIndex: number;
    runIndex: number;
    warning: UpwardWarning;
  }>;
}

export interface GitCommitSuggestion {
  recommendedMessage: string;
  summary: string;
  changedPaths: string[];
}

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: 'project-graph' | ToolKind;
  pinned: boolean;
  stagePath: string; // '' for project root, or e.g. 'St_Chapter/0'
  toolId?: string;
  toolLabel?: string;
  initialFile?: string;
  initialRunIndex?: number;
}

export interface CoreCharacterEntry {
  name: string;
  slug: string;
  fileName: string;
  blurb: string;
}

export interface CharacterFileRecord {
  fileName: string;
  slug: string;
  characterName: string;
  wordCount: number;
  sizeBytes: number;
  modifiedAt: string;
  content: string;
}

export type CharacterReviewStatus = 'conflict' | 'clear' | 'resolved';

export interface CharacterIntegrationReviewEntry {
  pairKey: string;
  fileA: string;
  nameA: string;
  fileB: string;
  nameB: string;
  status: CharacterReviewStatus;
  note: string;
  checkedAt: string;
  model?: string;
}

export interface CharacterWorkflowState {
  stagePath: string;
  coreMarkdown: string;
  coreCharacters: CoreCharacterEntry[];
  characterFiles: CharacterFileRecord[];
  reviews: CharacterIntegrationReviewEntry[];
  totalUniquePairs: number;
  reviewMarkdownPath: string;
}
