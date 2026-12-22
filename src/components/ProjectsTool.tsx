import React, { useState } from 'react';
import { FolderGit2, FolderPlus, Trash2, Check } from 'lucide-react';
import type { ProjectSummary } from '../shared/types';

interface ProjectsToolProps {
  projects: ProjectSummary[];
  activeProjectName: string;
  onSwitchProject: (name: string) => Promise<void>;
  onCreateProject: (name: string, seedStarterFiles: boolean) => Promise<void>;
  onDeleteProject: (name: string) => Promise<void>;
}

export const ProjectsTool: React.FC<ProjectsToolProps> = ({
  projects,
  activeProjectName,
  onSwitchProject,
  onCreateProject,
  onDeleteProject,
}) => {
  const [newName, setNewName] = useState('');
  const [seedStarter, setSeedStarter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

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
      <div className="max-w-3xl mx-auto space-y-6">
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
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{proj.stageCount} stage nodes</span>
                    <span aria-hidden="true">·</span>
                    <span>{proj.hasGit ? 'Git initialized' : 'No Git'}</span>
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
