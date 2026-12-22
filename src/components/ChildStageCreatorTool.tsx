import React, { useEffect, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { api } from '../api/client';
import type { GitCommitSuggestion, RegistryConfig } from '../shared/types';

interface ChildStageCreatorToolProps {
  projectName: string;
  parentStagePath: string;
  registry: RegistryConfig;
  onCreated: (
    newStagePath: string,
    commitSuggestion: GitCommitSuggestion
  ) => Promise<void>;
}

function getParentStageId(parentStagePath: string): string | null {
  const segs = parentStagePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].startsWith('St_')) return segs[i];
  }
  return null;
}

export const ChildStageCreatorTool: React.FC<ChildStageCreatorToolProps> = ({
  projectName,
  parentStagePath,
  registry,
  onCreated,
}) => {
  const registeredStages = registry.stages.filter(
    (s) => !s.hidden && !s.disabled && s.id !== 'St_Gen'
  );
  const parentStageId = getParentStageId(parentStagePath);
  const parentDef = parentStageId
    ? registeredStages.find((s) => s.id === parentStageId)
    : undefined;
  const recommendedIds = parentStageId
    ? parentDef?.recommendedChildren ?? []
    : ['St_0'];
  const recommendedStages = recommendedIds
    .map((id) => registeredStages.find((s) => s.id === id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  const [mode, setMode] = useState<'preset' | 'manual'>(
    registeredStages.length > 0 ? 'preset' : 'manual'
  );
  const [selectedPreset, setSelectedPreset] = useState<string>(
    recommendedStages[0]?.id ?? registeredStages[0]?.id ?? 'St_0'
  );
  const [manualId, setManualId] = useState<string>('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPreset(recommendedStages[0]?.id ?? registeredStages[0]?.id ?? 'St_0');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentStagePath]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = mode === 'preset' ? selectedPreset : manualId.trim();
    if (!targetId) return;

    setCreating(true);
    setError(null);
    try {
      const res = await api.createChildStage(projectName, parentStagePath, targetId);
      setManualId('');
      await onCreated(res.created.stagePath, res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-xl mx-auto space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Child Stage Creator
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Parent folder:{' '}
            <span className="font-mono text-slate-800 dark:text-slate-200">
              {parentStagePath || '/ (Project Root)'}
            </span>
            . Data is nested directly under its parent inside iteration-numbered subfolders (e.g.{' '}
            <span className="font-mono">St_4/0/</span>, <span className="font-mono">St_4/1/</span>).
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-4 py-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 p-1 rounded-md bg-slate-100 dark:bg-slate-800 w-fit">
            <button
              type="button"
              onClick={() => setMode('preset')}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                mode === 'preset'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Registered Stage IDs
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                mode === 'manual'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Manual Stage ID
            </button>
          </div>

          {mode === 'preset' ? (
            <div className="space-y-3">
              {recommendedStages.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Recommended under {parentStageId ?? 'Project Root'}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {recommendedStages.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedPreset(s.id)}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                          selectedPreset === s.id
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {s.id} · {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="preset-stage-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Select configured Stage ID
                </label>
                <select
                  id="preset-stage-select"
                  value={selectedPreset}
                  onChange={(e) => setSelectedPreset(e.target.value)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                >
                  {recommendedStages.length > 0 && (
                    <optgroup label={`Recommended under ${parentStageId ?? 'Root'}`}>
                      {recommendedStages.map((s) => (
                        <option key={`rec-${s.id}`} value={s.id}>
                          {s.id} — {s.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="All Registered Stages">
                    {registeredStages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id} — {s.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="manual-stage-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Manual Stage ID (automatically prefixed with St_)
              </label>
              <input
                id="manual-stage-id"
                type="text"
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                placeholder="e.g. 3 or Subplot_A"
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
          )}

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={creating || (mode === 'manual' && !manualId.trim())}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              {creating ? 'Creating Stage...' : 'Create Child Stage'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
