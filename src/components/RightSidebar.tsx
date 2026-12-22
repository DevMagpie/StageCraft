import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type {
  BackendStatusSummary,
  ContextBreakdown,
  EffectiveSettings,
  SettingValueMap,
  WorkspaceTab,
} from '../shared/types';
import { ContextMeter } from './ContextMeter';

interface RightSidebarProps {
  activeTab: WorkspaceTab | null;
  settings: EffectiveSettings | null;
  backends: BackendStatusSummary | null;
  contextBreakdown: ContextBreakdown | null;
  isSavingOverride: boolean;
  onSaveOverride: (scopePath: string, updates: SettingValueMap) => Promise<void>;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  activeTab,
  settings,
  backends,
  contextBreakdown,
  isSavingOverride,
  onSaveOverride,
}) => {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState<string>('');
  const [scopePath, setScopePath] = useState<string>('');

  useEffect(() => {
    setScopePath(activeTab?.stagePath ?? '');
    setEditingKey(null);
  }, [activeTab?.id, activeTab?.stagePath]);

  const activeBackendInfo = backends?.backends.find(
    (b) => b.id === (settings?.values.backend || backends.activeBackendId)
  );

  const startEditing = (key: string, currentVal: string | number | boolean) => {
    setEditingKey(key);
    setDraftValue(String(currentVal ?? ''));
    setScopePath(activeTab?.stagePath ?? '');
  };

  const submitOverride = async (key: string) => {
    let parsed: string | number = draftValue;
    if (key === 'temperature') {
      parsed = Math.max(0, Math.min(2, Number(draftValue) || 0.7));
    } else if (key === 'num_ctx' || key === 'max_tokens') {
      parsed = Math.max(128, Math.round(Number(draftValue) || 1024));
    }
    await onSaveOverride(scopePath, { [key]: parsed });
    setEditingKey(null);
  };

  const clearOverride = async (key: string, clearScopePath: string) => {
    await onSaveOverride(clearScopePath, { [key]: undefined });
    setEditingKey(null);
  };

  const settingDefs: Array<{ key: string; label: string; type: 'select' | 'number' | 'textarea' }> = [
    { key: 'backend', label: 'Backend', type: 'select' },
    { key: 'model', label: 'Model', type: 'select' },
    { key: 'temperature', label: 'Temperature', type: 'number' },
    { key: 'num_ctx', label: 'Context Limit (num_ctx)', type: 'number' },
    { key: 'max_tokens', label: 'Max Output Tokens', type: 'number' },
    { key: 'system_prompt', label: 'System Instructions', type: 'textarea' },
  ];

  const isAiTab =
    activeTab?.kind === 'single-shot-ai' ||
    activeTab?.kind === 'interactive-notes-ai' ||
    activeTab?.kind === 'beat-prose';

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
          {activeTab ? `${activeTab.title} · ${activeTab.stagePath || 'Project Root'}` : 'No active tab'}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Context window meter when AI tab is active */}
        {isAiTab && <ContextMeter breakdown={contextBreakdown} />}

        {/* Active Backend & Ollama Model Discovery */}
        {backends && (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Backend Status
            </h3>
            <div className="space-y-2">
              {backends.backends.map((b) => (
                <div
                  key={b.id}
                  className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 text-xs space-y-1"
                >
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
              ))}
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
                            onClick={() => clearOverride(def.key, prov.sourcePath)}
                            title={`Clear override at ${prov.sourcePath || 'Project Root'}`}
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
                        {prov && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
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
                                ? 'Folder Override'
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
                          <select
                            aria-label="Override backend"
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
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
                        ) : def.key === 'model' &&
                          activeBackendInfo &&
                          activeBackendInfo.availableModels.length > 0 ? (
                          <select
                            aria-label="Override model"
                            value={draftValue}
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
