import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type {
  BackendStatusSummary,
  ContextBreakdown,
  EffectiveSettings,
  OverrideTarget,
  ProjectAuthorshipManifest,
  RegistryConfig,
  SettingValueMap,
  WorkspaceTab,
} from '../shared/types';
import { AuthorshipMeter } from './AuthorshipMeter';
import { ContextMeter } from './ContextMeter';

interface RightSidebarProps {
  activeTab: WorkspaceTab | null;
  activeStagePath?: string;
  registry?: RegistryConfig | null;
  settings: EffectiveSettings | null;
  backends: BackendStatusSummary | null;
  authorship?: ProjectAuthorshipManifest | null;
  contextBreakdown: ContextBreakdown | null;
  isSavingOverride: boolean;
  onSaveOverride: (
    scopePath: string,
    updates: SettingValueMap,
    targetScope?: OverrideTarget
  ) => Promise<void>;
  onRefreshBackends?: () => Promise<void>;
  onUpdateKeepAlive?: (keepAlive: string, backendId?: string) => Promise<void>;
  onLoadModel?: (
    backendId: string,
    model?: string,
    keepAlive?: string
  ) => Promise<{ loaded: string; keepAlive: string; loadDurationMs?: number }>;
  onUnloadModel?: (backendId: string, model?: string) => Promise<void>;
  onRescanAuthorship?: () => Promise<void>;
}

function decodeOverrideTarget(encoded: string): OverrideTarget {
  if (encoded.startsWith('family:')) {
    const id = encoded.slice('family:'.length).trim();
    if (id) return { kind: 'family', id };
  }
  if (encoded.startsWith('stage:')) {
    const id = encoded.slice('stage:'.length).trim();
    if (id) return { kind: 'stage', id };
  }
  return { kind: 'all' };
}

function formatRuleTargetLabel(
  target: OverrideTarget,
  registry?: RegistryConfig | null
): string {
  if (target.kind === 'family') {
    const fam = registry?.families?.find((f) => f.id === target.id);
    return fam ? `${fam.label} (${fam.id})` : target.id;
  }
  if (target.kind === 'stage') {
    const st = registry?.stages.find((s) => s.id === target.id);
    return st ? `${st.id} — ${st.label}` : target.id;
  }
  return 'All layers';
}

const KEEP_ALIVE_PRESETS = ['0', '5m', '15m', '30m', '1h', '-1'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${Math.round(mb)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatExpiry(expiresAt?: string): string {
  if (!expiresAt) return 'Active';
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return 'Active';
  const diffSec = Math.round((ms - Date.now()) / 1000);
  if (diffSec > 60 * 60 * 24 * 30) return 'Pinned indefinitely';
  if (diffSec <= 0) return 'Unloads immediately';
  if (diffSec < 60) return `Unloads in ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins < 60) return secs > 0 ? `Unloads in ${mins}m ${secs}s` : `Unloads in ${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `Unloads in ${hours}h ${remMins}m` : `Unloads in ${hours}h`;
}

type BackendSummaryEntry = BackendStatusSummary['backends'][number];

function resolveSyncedModelDraft(
  backendInfo: BackendSummaryEntry | undefined,
  candidateModel: string
): string {
  const candidate = candidateModel.trim();
  if (!backendInfo) return '';
  const models = backendInfo.availableModels;
  if (models.length > 0) {
    if (candidate && models.some((m) => m.name === candidate)) return candidate;
    if (backendInfo.defaultModel && models.some((m) => m.name === backendInfo.defaultModel)) {
      return backendInfo.defaultModel;
    }
    return models[0].name;
  }
  return backendInfo.defaultModel || candidate;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  activeTab,
  activeStagePath,
  registry,
  settings,
  backends,
  authorship,
  contextBreakdown,
  isSavingOverride,
  onSaveOverride,
  onRefreshBackends,
  onUpdateKeepAlive,
  onLoadModel,
  onUnloadModel,
  onRescanAuthorship,
}) => {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState<string>('');
  const [pairedModelDraft, setPairedModelDraft] = useState<string>('');
  const [scopePath, setScopePath] = useState<string>('');
  const [targetScopeKey, setTargetScopeKey] = useState<string>('all');

  const [keepAliveDraft, setKeepAliveDraft] = useState<string>(
    backends?.defaultKeepAlive ?? '5m'
  );
  const [savingKeepAlive, setSavingKeepAlive] = useState(false);
  const [refreshingBackends, setRefreshingBackends] = useState(false);
  const [rescanningAuthorship, setRescanningAuthorship] = useState(false);
  const [preloadModelByBackend, setPreloadModelByBackend] = useState<Record<string, string>>({});
  const [loadingTarget, setLoadingTarget] = useState<string | null>(null);
  const [unloadingTarget, setUnloadingTarget] = useState<string | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [backendNotice, setBackendNotice] = useState<string | null>(null);

  const currentStagePath = activeStagePath ?? activeTab?.stagePath ?? '';

  useEffect(() => {
    setScopePath(currentStagePath);
    setTargetScopeKey('all');
    setEditingKey(null);
  }, [activeTab?.id, currentStagePath]);

  useEffect(() => {
    if (backends?.defaultKeepAlive) {
      setKeepAliveDraft(backends.defaultKeepAlive);
    }
  }, [backends?.defaultKeepAlive]);

  const activeBackendInfo = backends?.backends.find(
    (b) => b.id === (settings?.values.backend || backends.activeBackendId)
  );
  const draftBackendInfo =
    editingKey === 'backend'
      ? backends?.backends.find((b) => b.id === draftValue)
      : undefined;

  const modelMismatch = Boolean(
    activeBackendInfo &&
      activeBackendInfo.reachable &&
      activeBackendInfo.availableModels.length > 0 &&
      settings &&
      !activeBackendInfo.availableModels.some(
        (m) => m.name === String(settings.values.model ?? '')
      )
  );

  // Keep model select value strictly matched to a real option if backend models refresh while editing
  useEffect(() => {
    if (editingKey === 'model' && activeBackendInfo && activeBackendInfo.availableModels.length > 0) {
      const synced = resolveSyncedModelDraft(activeBackendInfo, draftValue);
      if (synced !== draftValue) {
        setDraftValue(synced);
      }
    }
  }, [editingKey, activeBackendInfo, draftValue]);

  const startEditing = (key: string, currentVal: string | number | boolean) => {
    setEditingKey(key);
    setScopePath(currentStagePath);
    setTargetScopeKey('all');
    const raw = String(currentVal ?? '');

    if (key === 'backend') {
      const availableBackends = backends?.backends ?? [];
      const matched = availableBackends.some((b) => b.id === raw)
        ? raw
        : availableBackends[0]?.id ?? raw;
      const targetBackend = availableBackends.find((b) => b.id === matched);
      setDraftValue(matched);
      setPairedModelDraft(
        resolveSyncedModelDraft(targetBackend, String(settings?.values.model ?? ''))
      );
      return;
    }

    if (key === 'model') {
      setDraftValue(resolveSyncedModelDraft(activeBackendInfo, raw));
      return;
    }

    setDraftValue(raw);
  };

  const handleBackendDraftChange = (nextBackendId: string) => {
    setDraftValue(nextBackendId);
    const nextBackend = backends?.backends.find((b) => b.id === nextBackendId);
    const isSameBackend = nextBackendId === String(settings?.values.backend ?? '');
    const candidate = isSameBackend ? String(settings?.values.model ?? '') : '';
    setPairedModelDraft(resolveSyncedModelDraft(nextBackend, candidate));
  };

  const submitOverride = async (key: string) => {
    const targetScope = decodeOverrideTarget(targetScopeKey);

    if (key === 'backend') {
      const nextBackendId = draftValue.trim();
      const nextBackend = backends?.backends.find((b) => b.id === nextBackendId);
      const syncedModel = nextBackend
        ? resolveSyncedModelDraft(nextBackend, pairedModelDraft)
        : pairedModelDraft.trim();
      const updates: SettingValueMap = { backend: nextBackendId };
      if (syncedModel) {
        updates.model = syncedModel;
      }
      await onSaveOverride(scopePath, updates, targetScope);
      setEditingKey(null);
      return;
    }

    if (key === 'model') {
      const syncedModel = resolveSyncedModelDraft(activeBackendInfo, draftValue);
      await onSaveOverride(scopePath, { model: syncedModel }, targetScope);
      setEditingKey(null);
      return;
    }

    let parsed: string | number = draftValue;
    if (key === 'temperature') {
      parsed = Math.max(0, Math.min(2, Number(draftValue) || 0.7));
    } else if (key === 'num_ctx' || key === 'max_tokens') {
      parsed = Math.max(128, Math.round(Number(draftValue) || 1024));
    } else if (key === 'keep_alive') {
      parsed = draftValue.trim();
    }
    await onSaveOverride(scopePath, { [key]: parsed }, targetScope);
    setEditingKey(null);
  };

  const clearOverride = async (
    key: string,
    clearScopePath: string,
    targetScope?: OverrideTarget
  ) => {
    await onSaveOverride(clearScopePath, { [key]: null }, targetScope);
    setEditingKey(null);
  };

  const handleQuickSyncModel = async () => {
    if (!activeBackendInfo) return;
    const syncedModel = resolveSyncedModelDraft(
      activeBackendInfo,
      String(settings?.values.model ?? '')
    );
    if (!syncedModel) return;
    await onSaveOverride(currentStagePath, { model: syncedModel });
  };

  const handleRefreshBackends = async () => {
    if (!onRefreshBackends) return;
    setRefreshingBackends(true);
    setBackendError(null);
    try {
      await onRefreshBackends();
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingBackends(false);
    }
  };

  const handleSaveKeepAlive = async (overrideValue?: string) => {
    if (!onUpdateKeepAlive) return;
    const valueToSave = (overrideValue ?? keepAliveDraft).trim();
    if (!valueToSave) return;
    setSavingKeepAlive(true);
    setBackendError(null);
    setBackendNotice(null);
    try {
      await onUpdateKeepAlive(valueToSave);
      setKeepAliveDraft(valueToSave);
      setBackendNotice(`Saved default keep-alive: ${valueToSave}`);
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKeepAlive(false);
    }
  };

  const handleLoad = async (backendInfo: BackendSummaryEntry, model: string) => {
    if (!onLoadModel) return;
    const targetModel = model.trim();
    if (!targetModel) return;
    const targetKey = `${backendInfo.id}:${targetModel}`;
    setLoadingTarget(targetKey);
    setBackendError(null);
    setBackendNotice(null);
    try {
      const effectiveKa =
        settings?.values.backend === backendInfo.id && settings.values.keep_alive
          ? String(settings.values.keep_alive)
          : backendInfo.defaultKeepAlive;
      const res = await onLoadModel(backendInfo.id, targetModel, effectiveKa);
      const timing =
        typeof res.loadDurationMs === 'number'
          ? ` in ${(res.loadDurationMs / 1000).toFixed(res.loadDurationMs >= 10000 ? 0 : 1)}s`
          : '';
      setBackendNotice(`Loaded ${res.loaded}${timing} (keep-alive: ${res.keepAlive})`);
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTarget(null);
    }
  };

  const handleUnload = async (backendId: string, model?: string) => {
    if (!onUnloadModel) return;
    const targetKey = `${backendId}:${model ?? '__all__'}`;
    setUnloadingTarget(targetKey);
    setBackendError(null);
    setBackendNotice(null);
    try {
      await onUnloadModel(backendId, model);
      setBackendNotice(model ? `Unloaded ${model}` : 'Unloaded all loaded models');
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setUnloadingTarget(null);
    }
  };

  const settingDefs: Array<{
    key: string;
    label: string;
    type: 'select' | 'number' | 'text' | 'textarea';
  }> = [
    { key: 'backend', label: 'Backend', type: 'select' },
    { key: 'model', label: 'Model', type: 'select' },
    { key: 'temperature', label: 'Temperature', type: 'number' },
    { key: 'num_ctx', label: 'Context Limit (num_ctx)', type: 'number' },
    { key: 'max_tokens', label: 'Max Output Tokens', type: 'number' },
    { key: 'keep_alive', label: 'Keep Alive (keep_alive)', type: 'text' },
    { key: 'system_prompt', label: 'System Instructions', type: 'textarea' },
  ];

  const isAiTab =
    activeTab?.kind === 'single-shot-ai' ||
    activeTab?.kind === 'interactive-notes-ai' ||
    activeTab?.kind === 'beat-prose';

  const keepAliveDirty =
    keepAliveDraft.trim() !== (backends?.defaultKeepAlive ?? '5m');

  return (
    <aside
      aria-label="Tab settings and context inspector"
      className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span>Tab Inspector</span>
        </div>
        <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
          {activeTab
            ? !currentStagePath
              ? `${activeTab.title} · Project Root`
              : activeTab.title.endsWith(`· ${currentStagePath}`)
                ? activeTab.title
                : `${activeTab.title} · ${currentStagePath}`
            : 'No active tab'}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Context window meter when AI tab is active */}
        {isAiTab && <ContextMeter breakdown={contextBreakdown} />}

        {/* Project Human vs AI Authorship Sidecar */}
        {authorship && (
          <section
            aria-label="Project authorship sidecar"
            data-testid="sidebar-authorship"
            className="space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Authorship
              </h3>
              {onRescanAuthorship && (
                <button
                  type="button"
                  disabled={rescanningAuthorship}
                  aria-label="Rescan authorship.yaml"
                  onClick={async () => {
                    setRescanningAuthorship(true);
                    try {
                      await onRescanAuthorship();
                    } finally {
                      setRescanningAuthorship(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${rescanningAuthorship ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Rescan
                </button>
              )}
            </div>
            <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 space-y-2">
              <AuthorshipMeter summary={authorship.summary} testId="sidebar-authorship-meter" />
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="font-mono">authorship.yaml</span>
                <span>
                  {authorship.summary.humanOnlyFiles}H · {authorship.summary.mixedFiles}M ·{' '}
                  {authorship.summary.aiOnlyFiles} AI files
                </span>
              </div>
              {authorship.summary.excludedRejectedAiWords > 0 && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {authorship.summary.excludedRejectedAiWords.toLocaleString()} rejected AI words excluded from totals
                </div>
              )}
            </div>
          </section>
        )}

        {/* Active Backend, Loaded GPU/VRAM Memory & Keep-Alive Controls */}
        {backends && (
          <section className="space-y-2.5" aria-label="Backend status and model memory">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Backend Status
              </h3>
              {onRefreshBackends && (
                <button
                  type="button"
                  disabled={refreshingBackends}
                  onClick={handleRefreshBackends}
                  aria-label="Refresh backend status"
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${refreshingBackends ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Refresh
                </button>
              )}
            </div>

            {backendError && (
              <div
                role="alert"
                className="rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-700 dark:text-red-300"
              >
                {backendError}
              </div>
            )}

            {backendNotice && !backendError && (
              <div
                role="status"
                className="rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-300"
              >
                {backendNotice}
              </div>
            )}

            {/* Global Default Keep-Alive Editor */}
            {onUpdateKeepAlive && (
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="default-keep-alive-input"
                    className="font-medium text-slate-800 dark:text-slate-200"
                  >
                    Default Keep-Alive
                  </label>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {backends.defaultKeepAlive}
                  </span>
                </div>

                <div className="grid grid-cols-6 gap-1">
                  {KEEP_ALIVE_PRESETS.map((preset) => {
                    const isSelected = keepAliveDraft.trim() === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={savingKeepAlive}
                        onClick={() => handleSaveKeepAlive(preset)}
                        className={`rounded border py-1 font-mono text-[10px] transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    id="default-keep-alive-input"
                    type="text"
                    value={keepAliveDraft}
                    onChange={(e) => setKeepAliveDraft(e.target.value)}
                    placeholder="e.g. 5m, 30m, 1h, 0, -1"
                    className="flex-1 min-w-0 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={savingKeepAlive || !keepAliveDraft.trim()}
                    onClick={() => handleSaveKeepAlive()}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                      keepAliveDirty
                        ? 'bg-blue-600 text-white hover:bg-blue-700'
                        : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {savingKeepAlive ? 'Saving' : 'Save'}
                  </button>
                </div>

                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                  Saved to <span className="font-mono">backends.yaml</span>. Use <span className="font-mono">0</span> to unload immediately or <span className="font-mono">-1</span> to stay loaded.
                </p>
              </div>
            )}

            <div className="space-y-2">
              {backends.backends.map((b) => {
                const isUnloadingAll = unloadingTarget === `${b.id}:__all__`;
                return (
                  <div
                    key={b.id}
                    className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 text-xs space-y-2"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {b.label}
                        </span>
                        {b.reachable ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            Ready
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 shrink-0">
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            Unreachable
                          </span>
                        )}
                      </div>
                      {b.endpoint && (
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {b.endpoint}
                        </div>
                      )}
                      {b.error && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
                          {b.error}
                        </div>
                      )}
                      {b.availableModels.length > 0 && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-400">
                          Models: {b.availableModels.map((m) => m.name).join(', ')}
                        </div>
                      )}
                    </div>

                    {/* Preload Model & GPU VRAM vs Total Size */}
                    {b.reachable && (
                      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                        {onLoadModel && (() => {
                          const preferredModel =
                            preloadModelByBackend[b.id] ??
                            (settings?.values.backend === b.id
                              ? String(settings.values.model ?? '')
                              : '');
                          const selectedPreloadModel = resolveSyncedModelDraft(b, preferredModel);
                          const isAlreadyLoaded = b.runningModels.some(
                            (m) =>
                              m.name === selectedPreloadModel ||
                              m.name === `${selectedPreloadModel}:latest`
                          );
                          const isLoadingThis =
                            loadingTarget === `${b.id}:${selectedPreloadModel}`;
                          const isBusy = loadingTarget !== null || unloadingTarget !== null;

                          return (
                            <div className="space-y-1">
                              <label
                                htmlFor={`preload-model-${b.id}`}
                                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                              >
                                Preload onto GPU
                              </label>
                              <div className="flex items-center gap-1.5">
                                {b.availableModels.length > 0 ? (
                                  <select
                                    id={`preload-model-${b.id}`}
                                    data-testid={`preload-model-select-${b.id}`}
                                    aria-label={`Select model to preload on ${b.label}`}
                                    value={selectedPreloadModel}
                                    disabled={isBusy}
                                    onChange={(e) =>
                                      setPreloadModelByBackend((prev) => ({
                                        ...prev,
                                        [b.id]: e.target.value,
                                      }))
                                    }
                                    className="flex-1 min-w-0 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
                                  >
                                    {b.availableModels.map((m) => (
                                      <option key={m.name} value={m.name}>
                                        {m.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    id={`preload-model-${b.id}`}
                                    data-testid={`preload-model-select-${b.id}`}
                                    type="text"
                                    value={selectedPreloadModel}
                                    disabled={isBusy}
                                    onChange={(e) =>
                                      setPreloadModelByBackend((prev) => ({
                                        ...prev,
                                        [b.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="e.g. llama3.1:8b"
                                    className="flex-1 min-w-0 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
                                  />
                                )}
                                <button
                                  type="button"
                                  data-testid={`preload-model-btn-${b.id}`}
                                  aria-label={
                                    isAlreadyLoaded
                                      ? `Keep ${selectedPreloadModel} loaded on ${b.label}`
                                      : `Load ${selectedPreloadModel} onto ${b.label}`
                                  }
                                  disabled={isBusy || !selectedPreloadModel}
                                  onClick={() => handleLoad(b, selectedPreloadModel)}
                                  className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50 shrink-0 cursor-pointer"
                                >
                                  {isLoadingThis ? (
                                    <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Zap className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  {isLoadingThis
                                    ? 'Loading...'
                                    : isAlreadyLoaded
                                      ? 'Warm'
                                      : 'Load'}
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                            <Cpu className="w-3 h-3 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                            Loaded in Memory ({b.runningModels.length})
                          </span>
                          {onUnloadModel && b.runningModels.length > 1 && (
                            <button
                              type="button"
                              disabled={unloadingTarget !== null}
                              onClick={() => handleUnload(b.id)}
                              className="text-[10px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50 cursor-pointer"
                            >
                              {isUnloadingAll ? 'Unloading...' : 'Unload All'}
                            </button>
                          )}
                        </div>

                        {b.runningModels.length === 0 ? (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            No models currently loaded.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {b.runningModels.map((m) => {
                              const isUnloadingOne = unloadingTarget === `${b.id}:${m.name}`;
                              const gpuWidth = Math.max(0, Math.min(100, m.gpuPercent));
                              return (
                                <div
                                  key={m.name}
                                  data-testid={`loaded-model-${m.name}`}
                                  className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {m.name}
                                    </span>
                                    {onUnloadModel && (
                                      <button
                                        type="button"
                                        aria-label={`Unload ${m.name}`}
                                        disabled={unloadingTarget !== null}
                                        onClick={() => handleUnload(b.id, m.name)}
                                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200 hover:border-red-400 hover:text-red-700 dark:hover:border-red-700 dark:hover:text-red-300 disabled:opacity-50 shrink-0 cursor-pointer"
                                      >
                                        <Power className="w-2.5 h-2.5" aria-hidden="true" />
                                        {isUnloadingOne ? 'Unloading' : 'Unload'}
                                      </button>
                                    )}
                                  </div>

                                  <div
                                    role="progressbar"
                                    aria-label={`${m.name} GPU memory share`}
                                    aria-valuenow={gpuWidth}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    className="h-2 w-full rounded bg-slate-200 dark:bg-slate-800 overflow-hidden"
                                  >
                                    <div
                                      className="h-full bg-emerald-500 dark:bg-emerald-500 transition-all"
                                      style={{ width: `${gpuWidth}%` }}
                                    />
                                  </div>

                                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
                                    <span>
                                      GPU {formatBytes(m.sizeVramBytes)} / {formatBytes(m.sizeBytes)}
                                    </span>
                                    <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
                                      {gpuWidth}% GPU
                                    </span>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    <span>{formatExpiry(m.expiresAt)}</span>
                                    {m.details && <span className="font-mono truncate">{m.details}</span>}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Effective Settings with Provenance and Ov_ Override Scope Picker */}
        {settings && (
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Effective Model Settings
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
              {settingDefs.map((def) => {
                const val = settings.values[def.key];
                const prov = settings.provenance[def.key];
                const isEditing = editingKey === def.key;

                return (
                  <div key={def.key} className="p-2.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {def.label}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {prov?.isOverride && (
                          <button
                            type="button"
                            disabled={isSavingOverride}
                            onClick={() =>
                              clearOverride(def.key, prov.sourcePath, prov.overrideTarget)
                            }
                            title={`Clear ${formatRuleTargetLabel(
                              prov.overrideTarget ?? { kind: 'all' },
                              registry
                            )} override at ${prov.sourcePath || 'Project Root'}`}
                            data-testid={`revert-override-${def.key}`}
                            className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            Revert
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            isEditing
                              ? setEditingKey(null)
                              : startEditing(def.key, val ?? '')
                          }
                          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {isEditing ? 'Cancel' : 'Override'}
                        </button>
                      </div>
                    </div>

                    {!isEditing ? (
                      <>
                        <div className="font-mono text-[11px] text-slate-900 dark:text-slate-100 break-words bg-slate-50 dark:bg-slate-950/50 rounded px-2 py-1">
                          {String(val ?? '')}
                        </div>
                        {def.key === 'model' && modelMismatch && activeBackendInfo && (
                          <div
                            data-testid="model-mismatch-warning"
                            className="flex items-center justify-between gap-2 rounded border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 px-2 py-1 text-[10px] text-amber-800 dark:text-amber-300"
                          >
                            <span className="truncate">
                              Not listed on <span className="font-mono">{activeBackendInfo.id}</span>
                            </span>
                            <button
                              type="button"
                              disabled={isSavingOverride}
                              onClick={handleQuickSyncModel}
                              className="font-semibold underline shrink-0 disabled:opacity-50 cursor-pointer"
                            >
                              Sync
                            </button>
                          </div>
                        )}
                        {prov && (
                          <div
                            data-testid={`setting-provenance-${def.key}`}
                            className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug"
                          >
                            <span
                              className={
                                prov.sourceLayer === 'override'
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : prov.sourceLayer === 'template'
                                    ? 'text-blue-700 dark:text-blue-400 font-medium'
                                    : ''
                              }
                            >
                              {prov.sourceLayer === 'override'
                                ? prov.overrideTarget?.kind === 'stage'
                                  ? 'Layer Override'
                                  : prov.overrideTarget?.kind === 'family'
                                    ? 'Family Override'
                                    : 'Folder Override'
                                : prov.sourceLayer === 'template'
                                  ? 'Like-With-Like Template'
                                  : prov.sourceLayer === 'global'
                                    ? 'Global'
                                    : 'System'}
                            </span>
                            {': '}
                            <span className="font-mono">
                              {prov.sourceLabel.replace(/^Global Default\s*\((.+)\)$/, '$1')}
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="space-y-2 pt-1">
                        {def.key === 'backend' ? (
                          <div className="space-y-2">
                            <select
                              aria-label="Override backend"
                              value={draftValue}
                              onChange={(e) => handleBackendDraftChange(e.target.value)}
                              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                            >
                              {(backends?.backends ?? []).map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.id} ({b.label})
                                </option>
                              ))}
                              {!(backends?.backends ?? []).some((b) => b.id === 'ollama') && (
                                <option value="ollama">ollama (requires backends.yaml)</option>
                              )}
                            </select>
                            <div>
                              <label
                                htmlFor="paired-backend-model"
                                className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                              >
                                Synced model for <span className="font-mono">{draftValue}</span>
                              </label>
                              {draftBackendInfo && draftBackendInfo.availableModels.length > 0 ? (
                                <select
                                  id="paired-backend-model"
                                  aria-label="Synced model for selected backend"
                                  value={resolveSyncedModelDraft(draftBackendInfo, pairedModelDraft)}
                                  onChange={(e) => setPairedModelDraft(e.target.value)}
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                                >
                                  {draftBackendInfo.availableModels.map((m) => (
                                    <option key={m.name} value={m.name}>
                                      {m.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  id="paired-backend-model"
                                  aria-label="Synced model for selected backend"
                                  type="text"
                                  value={pairedModelDraft}
                                  onChange={(e) => setPairedModelDraft(e.target.value)}
                                  placeholder="Default model for this backend"
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                                />
                              )}
                            </div>
                          </div>
                        ) : def.key === 'model' &&
                          activeBackendInfo &&
                          activeBackendInfo.availableModels.length > 0 ? (
                          <select
                            aria-label="Override model"
                            value={resolveSyncedModelDraft(activeBackendInfo, draftValue)}
                            onChange={(e) => setDraftValue(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                          >
                            {activeBackendInfo.availableModels.map((m) => (
                              <option key={m.name} value={m.name}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        ) : def.type === 'textarea' ? (
                          <textarea
                            aria-label={`Override ${def.label}`}
                            rows={3}
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        ) : (
                          <input
                            aria-label={`Override ${def.label}`}
                            type={def.type === 'number' ? 'number' : 'text'}
                            step={def.key === 'temperature' ? '0.05' : '1'}
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        )}

                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Apply Ov_ override at folder
                          </label>
                          <select
                            aria-label="Override scope folder"
                            value={scopePath}
                            onChange={(e) => setScopePath(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                          >
                            {settings.ancestorScopes.map((scope) => (
                              <option key={scope.stagePath || 'root'} value={scope.stagePath}>
                                {scope.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Target layer or family
                          </label>
                          <select
                            aria-label="Target layer or family"
                            data-testid={`override-target-select-${def.key}`}
                            value={targetScopeKey}
                            onChange={(e) => setTargetScopeKey(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="all">All layers under this folder</option>
                            {(registry?.families ?? []).filter((f) => f.id !== 'StageGeneral').length >
                              0 && (
                              <optgroup label="Stage Families">
                                {(registry?.families ?? [])
                                  .filter((f) => f.id !== 'StageGeneral')
                                  .map((fam) => (
                                    <option key={fam.id} value={`family:${fam.id}`}>
                                      {fam.label} ({fam.id})
                                    </option>
                                  ))}
                              </optgroup>
                            )}
                            {(registry?.stages ?? []).filter((s) => !s.hidden && s.id !== 'St_Gen')
                              .length > 0 && (
                              <optgroup label="Layer IDs">
                                {(registry?.stages ?? [])
                                  .filter((s) => !s.hidden && s.id !== 'St_Gen')
                                  .map((st) => (
                                    <option key={st.id} value={`stage:${st.id}`}>
                                      {st.id} — {st.label}
                                    </option>
                                  ))}
                              </optgroup>
                            )}
                          </select>
                        </div>

                        {(() => {
                          const rulesAtScope = settings.scopedRules?.[scopePath];
                          if (!rulesAtScope) return null;
                          const entries: Array<{
                            key: string;
                            target: OverrideTarget;
                            label: string;
                            value: string;
                          }> = [];
                          if (rulesAtScope.general[def.key] !== undefined) {
                            entries.push({
                              key: 'all',
                              target: { kind: 'all' },
                              label: 'All layers',
                              value: String(rulesAtScope.general[def.key]),
                            });
                          }
                          for (const [famId, map] of Object.entries(rulesAtScope.families)) {
                            if (map[def.key] !== undefined) {
                              entries.push({
                                key: `family:${famId}`,
                                target: { kind: 'family', id: famId },
                                label: formatRuleTargetLabel({ kind: 'family', id: famId }, registry),
                                value: String(map[def.key]),
                              });
                            }
                          }
                          for (const [stId, map] of Object.entries(rulesAtScope.stages)) {
                            if (map[def.key] !== undefined) {
                              entries.push({
                                key: `stage:${stId}`,
                                target: { kind: 'stage', id: stId },
                                label: stId,
                                value: String(map[def.key]),
                              });
                            }
                          }
                          if (entries.length === 0) return null;
                          return (
                            <div
                              data-testid={`existing-rules-${def.key}`}
                              className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-2 space-y-1"
                            >
                              <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                Saved in {scopePath || 'Project Root'}
                              </div>
                              {entries.map((rule) => (
                                <div
                                  key={rule.key}
                                  className="flex items-center justify-between gap-2 text-[10px]"
                                >
                                  <span className="truncate text-slate-700 dark:text-slate-300">
                                    <span className="font-medium text-amber-700 dark:text-amber-400">
                                      {rule.label}
                                    </span>
                                    {': '}
                                    <span className="font-mono">{rule.value}</span>
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isSavingOverride}
                                    onClick={() => clearOverride(def.key, scopePath, rule.target)}
                                    data-testid={`clear-rule-${def.key}-${rule.key}`}
                                    className="text-red-600 dark:text-red-400 hover:underline shrink-0 cursor-pointer disabled:opacity-50"
                                  >
                                    Clear
                                  </button>
                                </div>
                              ))}
                            </div>
                          );
                        })()}

                        <button
                          type="button"
                          disabled={isSavingOverride}
                          onClick={() => submitOverride(def.key)}
                          className="w-full rounded bg-blue-600 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        >
                          {isSavingOverride ? 'Saving Override...' : 'Save Ov_settings.yaml'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
};
