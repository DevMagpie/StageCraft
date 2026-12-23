import React, { useMemo, useState } from 'react';
import { FolderGit2, FolderPlus, RefreshCw, Trash2, Check } from 'lucide-react';
import type {
  AuthorshipOrigin,
  ProjectAuthorshipManifest,
  ProjectSummary,
} from '../shared/types';
import { AuthorshipMeter } from './AuthorshipMeter';

interface ProjectsToolProps {
  projects: ProjectSummary[];
  activeProjectName: string;
  activeAuthorship?: ProjectAuthorshipManifest | null;
  onSwitchProject: (name: string) => Promise<void>;
  onCreateProject: (name: string, seedStarterFiles: boolean) => Promise<void>;
  onDeleteProject: (name: string) => Promise<void>;
  onRescanAuthorship?: () => Promise<void>;
  onOverrideFileAuthorship?: (
    relativePath: string,
    origin: 'human' | 'ai'
  ) => Promise<void>;
}

export const ProjectsTool: React.FC<ProjectsToolProps> = ({
  projects,
  activeProjectName,
  activeAuthorship,
  onSwitchProject,
  onCreateProject,
  onDeleteProject,
  onRescanAuthorship,
  onOverrideFileAuthorship,
}) => {
  const [newName, setNewName] = useState('');
  const [seedStarter, setSeedStarter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [originFilter, setOriginFilter] = useState<'all' | AuthorshipOrigin>('all');
  const [fileQuery, setFileQuery] = useState('');
  const [rescanning, setRescanning] = useState(false);

  const filteredAuthorshipRows = useMemo(() => {
    if (!activeAuthorship) return [];
    const q = fileQuery.trim().toLowerCase();
    return Object.entries(activeAuthorship.files)
      .filter(([relPath, rec]) => {
        if (originFilter !== 'all' && rec.origin !== originFilter) return false;
        if (q && !relPath.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort(([a], [b]) => a.localeCompare(b));
  }, [activeAuthorship, fileQuery, originFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreateProject(newName.trim(), seedStarter);
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteName) return;
    setBusy(true);
    setError(null);
    try {
      await onDeleteProject(confirmDeleteName);
      setConfirmDeleteName(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Projects Manager
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Switch active writing projects, initialize new Git-backed project folders, or delete projects. Switching resets open tabs and re-pins the Project Graph.
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-4 py-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Create Project Form */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Create New Project
          </h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <label htmlFor="new-project-name" className="sr-only">
                New project name
              </label>
              <input
                id="new-project-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Meridian_Draft"
                className="flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
              <button
                type="submit"
                disabled={busy || !newName.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                Create Project
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={seedStarter}
                onChange={(e) => setSeedStarter(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              Include starter outline, world-building notes, and initial St_Outline/0 stage
            </label>
          </form>
        </section>

        {/* Project List */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          <div className="px-5 py-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Available Projects
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {projects.length} total
            </span>
          </div>

          {projects.map((proj) => {
            const isActive = proj.name === activeProjectName;
            return (
              <div
                key={proj.name}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <FolderGit2
                      className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100 truncate">
                      {proj.name}
                    </span>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Active
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{proj.stageCount} stage nodes</span>
                    <span aria-hidden="true">·</span>
                    <span>{proj.hasGit ? 'Git initialized' : 'No Git'}</span>
                    {proj.authorship && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {proj.authorship.humanPercent}% human / {proj.authorship.aiPercent}% AI (
                          {proj.authorship.totalWords.toLocaleString()}w)
                        </span>
                      </>
                    )}
                    {proj.uncommittedCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400">
                          {proj.uncommittedCount} uncommitted
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSwitchProject(proj.name)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Switch to {proj.name}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || projects.length <= 1}
                    title={
                      projects.length <= 1
                        ? 'At least one project must remain in the workspace'
                        : `Delete ${proj.name}`
                    }
                    aria-label={`Delete project ${proj.name}`}
                    onClick={() => setConfirmDeleteName(proj.name)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 dark:border-red-900/70 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </section>

        {/* Active Project Authorship Sidecar Breakdown */}
        {activeAuthorship && (
          <section
            data-testid="project-authorship-panel"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Authorship Breakdown — <span className="font-mono">{activeProjectName}</span>
                  </h2>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    Sidecar: projects/{activeProjectName}/authorship.yaml
                  </p>
                </div>
                {onRescanAuthorship && (
                  <button
                    type="button"
                    disabled={rescanning}
                    onClick={async () => {
                      setRescanning(true);
                      try {
                        await onRescanAuthorship();
                      } finally {
                        setRescanning(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${rescanning ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {rescanning ? 'Rescanning...' : 'Rescan Files'}
                  </button>
                )}
              </div>

              <AuthorshipMeter
                summary={activeAuthorship.summary}
                testId="projects-authorship-meter"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="inline-flex items-center gap-1">
                  {([
                    { key: 'all', label: 'All' },
                    { key: 'human', label: 'Human' },
                    { key: 'mixed', label: 'Mixed' },
                    { key: 'ai', label: 'AI' },
                  ] as const).map(({ key: filterKey, label }) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setOriginFilter(filterKey)}
                      className={`rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                        originFilter === filterKey
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  aria-label="Filter tracked files"
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder="Filter file path..."
                  className="w-56 max-w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 sticky top-0 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-4 font-medium">File</th>
                    <th className="w-16 py-2 px-2 font-medium">Origin</th>
                    <th className="w-24 py-2 px-2 font-medium text-right">Human</th>
                    <th className="w-24 py-2 px-2 font-medium text-right">AI</th>
                    <th className="w-28 py-2 px-4 font-medium text-right">Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAuthorshipRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 px-4 text-center text-slate-500 dark:text-slate-400">
                        No tracked files match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredAuthorshipRows.map(([relPath, rec]) => (
                      <tr key={relPath} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-mono text-[11px] text-slate-900 dark:text-slate-100 break-all">
                          <div title={relPath}>{relPath}</div>
                          {(rec.excludedFromTotals || rec.derived) && (
                            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400 break-normal">
                              {rec.excludedFromTotals
                                ? 'Rejected draft (excluded from totals)'
                                : 'Derived assembly (excluded from double-counting)'}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              rec.origin === 'ai'
                                ? 'text-violet-700 dark:text-violet-400'
                                : rec.origin === 'mixed'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-sky-700 dark:text-sky-400'
                            }`}
                          >
                            {rec.origin === 'ai'
                              ? 'AI'
                              : rec.origin === 'mixed'
                                ? 'Mixed'
                                : 'Human'}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rec.humanWords}w ({rec.humanPercent}%)
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rec.aiWords}w ({rec.aiPercent}%)
                        </td>
                        <td className="py-2 px-4 text-right whitespace-nowrap">
                          {onOverrideFileAuthorship && !rec.derived && (
                            <div className="inline-flex items-center gap-1 text-[11px]">
                              <button
                                type="button"
                                disabled={busy || rec.origin === 'human'}
                                onClick={() => onOverrideFileAuthorship(relPath, 'human')}
                                className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50 disabled:opacity-40 cursor-pointer"
                              >
                                Human
                              </button>
                              <button
                                type="button"
                                disabled={busy || rec.origin === 'ai'}
                                onClick={() => onOverrideFileAuthorship(relPath, 'ai')}
                                className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-violet-700 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/50 disabled:opacity-40 cursor-pointer"
                              >
                                AI
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeleteName && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-project-title"
            className="w-full max-w-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl"
          >
            <h3
              id="delete-project-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Delete Project &ldquo;{confirmDeleteName}&rdquo;?
            </h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This permanently removes the project directory, its stages, saved outputs, and local Git history from the server. This action cannot be undone.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDeleteName(null)}
                className="rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDelete}
                className="rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
