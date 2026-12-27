import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  Folder,
  FolderOpen,
  Paperclip,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { normalizeContextPaths } from '../shared/contextPaths';
import type { ProjectContextFileEntry } from '../shared/types';

interface ContextFilesPickerProps {
  projectName: string;
  stagePath: string;
  availableFiles: ProjectContextFileEntry[];
  selectedPaths: string[];
  missingPaths?: string[];
  emptyPaths?: string[];
  onChange: (nextPaths: string[]) => void;
  onFilesUploaded?: () => Promise<void>;
  autoNote?: string;
  title?: string;
  testId?: string;
}

const ALLOWED_UPLOAD_EXT = new Set(['.md', '.txt', '.yaml', '.yml']);
const MAX_UPLOAD_BYTES = 512 * 1024;

function sanitizeUploadFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '');
  if (!cleaned) return 'context_note.md';
  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx === -1) return `${cleaned.slice(0, 56)}.md`;
  const base = cleaned.slice(0, Math.min(dotIdx, 56));
  const ext = cleaned.slice(dotIdx).toLowerCase();
  return `${base}${ALLOWED_UPLOAD_EXT.has(ext) ? ext : '.md'}`;
}

function isAncestorPath(candidateStagePath: string, currentStagePath: string): boolean {
  if (!currentStagePath) return false;
  if (!candidateStagePath) return true; // Project Root is an ancestor of every nested stage
  return (
    candidateStagePath !== currentStagePath &&
    currentStagePath.startsWith(`${candidateStagePath}/`)
  );
}

function formatFolderPathLabel(folderStagePath: string): string {
  return folderStagePath || '/ (Project Root)';
}

function getRelativeToFolder(relPath: string, folderStagePath: string): string {
  if (folderStagePath && relPath.startsWith(`${folderStagePath}/`)) {
    return relPath.slice(folderStagePath.length + 1);
  }
  return relPath;
}

function formatEntryKind(file: ProjectContextFileEntry): 'artifact' | 'output' | null {
  if (file.sourceType !== 'run-output') return null;
  return file.relativePath.includes('/artifacts/') ? 'artifact' : 'output';
}

function sortFolderPaths(a: string, b: string): number {
  const depthA = a ? a.split('/').length : 0;
  const depthB = b ? b.split('/').length : 0;
  if (depthA !== depthB) return depthA - depthB;
  return a.localeCompare(b);
}

export const ContextFilesPicker: React.FC<ContextFilesPickerProps> = ({
  projectName,
  stagePath,
  availableFiles,
  selectedPaths,
  missingPaths = [],
  emptyPaths = [],
  onChange,
  onFilesUploaded,
  autoNote,
  title = 'Context Files',
  testId = 'context-files-picker',
}) => {
  const [browserOpen, setBrowserOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openAncestorFolders, setOpenAncestorFolders] = useState<Record<string, boolean>>({});
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const missingSet = useMemo(() => new Set(missingPaths), [missingPaths]);
  const emptySet = useMemo(() => new Set(emptyPaths), [emptyPaths]);
  const activeMissing = useMemo(
    () => selectedPaths.filter((p) => missingSet.has(p)),
    [selectedPaths, missingSet]
  );
  const activeEmpty = useMemo(
    () => selectedPaths.filter((p) => emptySet.has(p) && !missingSet.has(p)),
    [selectedPaths, emptySet, missingSet]
  );

  useEffect(() => {
    setOpenAncestorFolders({});
  }, [projectName, stagePath]);

  const toggleAncestorFolder = (folderPath: string) => {
    setOpenAncestorFolders((prev) => ({ ...prev, [folderPath]: !prev[folderPath] }));
  };

  const currentStageFiles = useMemo(
    () =>
      availableFiles.filter(
        (f) => f.sourceType === 'stage-file' && f.stagePath === stagePath
      ),
    [availableFiles, stagePath]
  );

  const togglePath = (relPath: string) => {
    onChange(
      selectedPaths.includes(relPath)
        ? selectedPaths.filter((p) => p !== relPath)
        : normalizeContextPaths([...selectedPaths, relPath])
    );
  };

  const removePath = (relPath: string) => {
    onChange(selectedPaths.filter((p) => p !== relPath));
  };

  const removeMissingPaths = () => {
    onChange(selectedPaths.filter((p) => !missingSet.has(p)));
  };

  const removeEmptyPaths = () => {
    onChange(selectedPaths.filter((p) => !emptySet.has(p)));
  };

  const { ancestorFolders, filteredGroups, totalMatches } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = availableFiles.filter((f) => {
      if (!q) return true;
      return (
        f.relativePath.toLowerCase().includes(q) ||
        f.name.toLowerCase().includes(q) ||
        f.stagePath.toLowerCase().includes(q)
      );
    });

    const current: ProjectContextFileEntry[] = [];
    const ancestorsByFolder = new Map<string, ProjectContextFileEntry[]>();
    const otherStage: ProjectContextFileEntry[] = [];
    const otherOutputs: ProjectContextFileEntry[] = [];

    for (const f of matches) {
      if (isAncestorPath(f.stagePath, stagePath)) {
        const list = ancestorsByFolder.get(f.stagePath) ?? [];
        list.push(f);
        ancestorsByFolder.set(f.stagePath, list);
      } else if (f.sourceType === 'run-output') {
        otherOutputs.push(f);
      } else if (f.stagePath === stagePath) {
        current.push(f);
      } else {
        otherStage.push(f);
      }
    }

    const sortedAncestorFolders = Array.from(ancestorsByFolder.entries())
      .sort(([pathA], [pathB]) => sortFolderPaths(pathA, pathB))
      .map(([folderPath, items]) => ({
        folderPath,
        label: formatFolderPathLabel(folderPath),
        items: [...items].sort((a, b) => {
          if (a.sourceType !== b.sourceType) return a.sourceType === 'stage-file' ? -1 : 1;
          return a.relativePath.localeCompare(b.relativePath);
        }),
      }));

    const groups = [
      { key: 'current', label: 'Current Stage', items: current },
      { key: 'other', label: 'Other Project Files', items: otherStage },
      { key: 'outputs', label: 'Other Saved AI Run Outputs', items: otherOutputs },
    ].filter((g) => g.items.length > 0);

    return {
      ancestorFolders: sortedAncestorFolders,
      filteredGroups: groups,
      totalMatches: matches.length,
    };
  }, [availableFiles, query, stagePath]);

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);

    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('File is too large. Keep context files under 512 KB.');
      return;
    }

    const dotIdx = file.name.lastIndexOf('.');
    const ext = dotIdx === -1 ? '' : file.name.slice(dotIdx).toLowerCase();
    if (ext && !ALLOWED_UPLOAD_EXT.has(ext)) {
      setUploadError('Only .md, .txt, .yaml, and .yml files are supported.');
      return;
    }

    setUploading(true);
    try {
      const content = await file.text();
      const safeName = sanitizeUploadFileName(file.name);
      await api.writeStageFile(projectName, stagePath, safeName, content);
      const relPath = stagePath ? `${stagePath}/${safeName}` : safeName;
      if (!selectedPaths.includes(relPath)) {
        onChange(normalizeContextPaths([...selectedPaths, relPath]));
      }
      if (onFilesUploaded) {
        await onFilesUploaded();
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  return (
    <section
      data-testid={testId}
      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Paperclip className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            {title}
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {selectedPaths.length} attached
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.txt,.yaml,.yml,text/plain,text/markdown"
            onChange={handleUploadChange}
            className="hidden"
            aria-label="Upload context file"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-3 h-3" aria-hidden="true" />
            {uploading ? 'Uploading...' : 'Upload'}
          </button>
          <button
            type="button"
            aria-expanded={browserOpen}
            onClick={() => setBrowserOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              browserOpen
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FolderOpen className="w-3 h-3" aria-hidden="true" />
            {browserOpen ? 'Close Browser' : 'Add from Project'}
          </button>
        </div>
      </div>

      {autoNote && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{autoNote}</p>
      )}

      {uploadError && (
        <div
          role="alert"
          className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-700 dark:text-red-300"
        >
          {uploadError}
        </div>
      )}

      {activeMissing.length > 0 && (
        <div
          role="alert"
          data-testid={`${testId}-missing-warning`}
          className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-700 dark:text-red-300"
        >
          <span className="min-w-0 break-words">
            {activeMissing.length === 1
              ? `Attached file could not be loaded: ${activeMissing[0]}`
              : `${activeMissing.length} attached files could not be loaded: ${activeMissing.join(', ')}`}
          </span>
          <button
            type="button"
            onClick={removeMissingPaths}
            className="shrink-0 rounded border border-red-300 dark:border-red-800 px-2 py-0.5 text-[11px] font-medium hover:bg-red-100 dark:hover:bg-red-900/50 cursor-pointer"
          >
            Remove missing
          </button>
        </div>
      )}

      {activeEmpty.length > 0 && (
        <div
          role="status"
          data-testid={`${testId}-empty-warning`}
          className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
        >
          <span className="min-w-0 break-words">
            {activeEmpty.length === 1
              ? `1 empty file will be skipped to save context space: ${activeEmpty[0]}`
              : `${activeEmpty.length} empty files will be skipped to save context space: ${activeEmpty.join(', ')}`}
          </span>
          <button
            type="button"
            onClick={removeEmptyPaths}
            className="shrink-0 rounded border border-amber-300 dark:border-amber-700 px-2 py-0.5 text-[11px] font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
          >
            Remove empty
          </button>
        </div>
      )}

      {/* Single unified list of attached context files (all sent identically to the model) */}
      {selectedPaths.length > 0 && (
        <div
          data-testid={`${testId}-attached`}
          className="flex flex-wrap gap-1.5"
        >
          {selectedPaths.map((relPath) => {
            const isMissing = missingSet.has(relPath);
            const isEmpty = !isMissing && emptySet.has(relPath);
            const label = relPath.split('/').pop() || relPath;
            const isLocal =
              (stagePath === '' && !relPath.includes('/')) ||
              (stagePath !== '' &&
                relPath.startsWith(`${stagePath}/`) &&
                !relPath.slice(stagePath.length + 1).includes('/'));
            const parts = relPath.split('/');
            const shortLabel = isLocal
              ? label
              : parts.length <= 3
              ? relPath
              : `…/${parts.slice(-3).join('/')}`;
            return (
              <span
                key={relPath}
                title={
                  isMissing
                    ? `${relPath} (missing or unreadable)`
                    : isEmpty
                    ? `${relPath} (empty — excluded from AI context)`
                    : relPath
                }
                data-missing={isMissing ? 'true' : undefined}
                data-empty={isEmpty ? 'true' : undefined}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-mono ${
                  isMissing
                    ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-200'
                    : isEmpty
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                    : 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200'
                }`}
              >
                <span className="truncate max-w-[260px]">{shortLabel}</span>
                <button
                  type="button"
                  aria-label={`Remove ${relPath} from context`}
                  onClick={() => removePath(relPath)}
                  className={
                    isMissing
                      ? 'text-red-600 dark:text-red-300 hover:text-red-900 dark:hover:text-white cursor-pointer'
                      : 'text-blue-600 dark:text-blue-300 hover:text-blue-900 dark:hover:text-white cursor-pointer'
                  }
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Quick-add buttons only for current-stage files not yet attached (never duplicates attached chips) */}
      {!browserOpen && (() => {
        const unselectedStageFiles = currentStageFiles.filter(
          (f) => !selectedPaths.includes(f.relativePath)
        );
        if (unselectedStageFiles.length === 0) return null;
        return (
          <div
            data-testid={`${testId}-available`}
            className="flex flex-wrap items-center gap-1.5 pt-0.5"
          >
            <span className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 mr-0.5">
              In stage:
            </span>
            {unselectedStageFiles.map((f) => (
              <button
                key={f.relativePath}
                type="button"
                title={`Attach ${f.relativePath}`}
                aria-label={`Add ${f.relativePath} to context`}
                onClick={() => togglePath(f.relativePath)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer transition-colors"
              >
                <span aria-hidden="true">+</span>
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        );
      })()}

      {!browserOpen && currentStageFiles.length === 0 && selectedPaths.length === 0 && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          No files directly in this stage folder. Use <strong className="font-medium text-slate-700 dark:text-slate-300">Add from Project</strong> to attach files from parent stages or previous AI outputs, or <strong className="font-medium text-slate-700 dark:text-slate-300">Upload</strong> a local <span className="font-mono">.md</span>/<span className="font-mono">.txt</span> file.
        </p>
      )}

      {/* Expandable cross-project file browser */}
      {browserOpen && (
        <div
          data-testid={`${testId}-browser`}
          className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 space-y-2.5"
        >
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Filter project context files"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter files by name or stage path..."
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {totalMatches === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center gap-1">
              <FilePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <span>No matching attachable files found in this project.</span>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-2.5 pr-1">
              {/* Current Stage first for quick access */}
              {filteredGroups
                .filter((g) => g.key === 'current')
                .map((group) => (
                  <div key={group.key} className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {group.label} ({group.items.length})
                    </div>
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      {group.items.map((f) => {
                        const checked = selectedPaths.includes(f.relativePath);
                        return (
                          <label
                            key={f.relativePath}
                            className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                              checked ? 'bg-blue-50/50 dark:bg-blue-950/30' : ''
                            }`}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Attach ${f.relativePath}`}
                              checked={checked}
                              onChange={() => togglePath(f.relativePath)}
                              className="rounded border-slate-300 dark:border-slate-700 shrink-0"
                            />
                            <span
                              title={f.relativePath}
                              className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate flex-1 min-w-0"
                            >
                              {getRelativeToFolder(f.relativePath, stagePath)}
                            </span>
                            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                              {f.sizeBytes < 1024
                                ? `${f.sizeBytes}B`
                                : `${(f.sizeBytes / 1024).toFixed(1)}KB`}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}

              {/* Files & artifacts above the current layer, grouped by folder-path (folded closed by default) */}
              {ancestorFolders.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Above Current Layer ({ancestorFolders.reduce((sum, g) => sum + g.items.length, 0)})
                  </div>
                  <div className="space-y-1">
                    {ancestorFolders.map((folder) => {
                      const isExpanded =
                        query.trim().length > 0 || Boolean(openAncestorFolders[folder.folderPath]);
                      const selectedInFolder = folder.items.filter((f) =>
                        selectedPaths.includes(f.relativePath)
                      ).length;

                      return (
                        <div
                          key={folder.folderPath || '__root__'}
                          data-testid={`ancestor-folder-${folder.folderPath || 'root'}`}
                          className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleAncestorFolder(folder.folderPath)}
                            className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronDown
                                className="w-3.5 h-3.5 text-slate-400 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <ChevronRight
                                className="w-3.5 h-3.5 text-slate-400 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <Folder
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span
                              title={folder.label}
                              className="font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate flex-1 min-w-0"
                            >
                              {folder.label}
                            </span>
                            {selectedInFolder > 0 && (
                              <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                                {selectedInFolder} selected
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                              {folder.items.length}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="border-t border-slate-200/70 dark:border-slate-800/80 divide-y divide-slate-200/70 dark:divide-slate-800/80">
                              {folder.items.map((f) => {
                                const checked = selectedPaths.includes(f.relativePath);
                                const kind = formatEntryKind(f);
                                return (
                                  <label
                                    key={f.relativePath}
                                    className={`flex items-center gap-2 pl-7 pr-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                                      checked ? 'bg-blue-50/50 dark:bg-blue-950/30' : ''
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      aria-label={`Attach ${f.relativePath}`}
                                      checked={checked}
                                      onChange={() => togglePath(f.relativePath)}
                                      className="rounded border-slate-300 dark:border-slate-700 shrink-0"
                                    />
                                    <span
                                      title={f.relativePath}
                                      className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate flex-1 min-w-0"
                                    >
                                      {getRelativeToFolder(f.relativePath, folder.folderPath)}
                                    </span>
                                    {kind && (
                                      <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                        {kind}
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                                      {f.sizeBytes < 1024
                                        ? `${f.sizeBytes}B`
                                        : `${(f.sizeBytes / 1024).toFixed(1)}KB`}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Remaining groups (Other Project Files, Other Saved AI Run Outputs) */}
              {filteredGroups
                .filter((g) => g.key !== 'current')
                .map((group) => (
                  <div key={group.key} className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {group.label} ({group.items.length})
                    </div>
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      {group.items.map((f) => {
                        const checked = selectedPaths.includes(f.relativePath);
                        const kind = formatEntryKind(f);
                        return (
                          <label
                            key={f.relativePath}
                            className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                              checked ? 'bg-blue-50/50 dark:bg-blue-950/30' : ''
                            }`}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Attach ${f.relativePath}`}
                              checked={checked}
                              onChange={() => togglePath(f.relativePath)}
                              className="rounded border-slate-300 dark:border-slate-700 shrink-0"
                            />
                            <span
                              title={f.relativePath}
                              className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate flex-1 min-w-0"
                            >
                              {f.relativePath}
                            </span>
                            {kind && (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                {kind}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                              {f.sizeBytes < 1024
                                ? `${f.sizeBytes}B`
                                : `${(f.sizeBytes / 1024).toFixed(1)}KB`}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
