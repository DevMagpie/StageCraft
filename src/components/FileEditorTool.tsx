import React, { useEffect, useState } from 'react';
import { FilePlus, FileText, Save } from 'lucide-react';
import { api } from '../api/client';
import type { GitCommitSuggestion, StageFileEntry } from '../shared/types';

interface FileEditorToolProps {
  projectName: string;
  stagePath: string;
  initialFile?: string;
  onSaved: (commitSuggestion: GitCommitSuggestion) => Promise<void>;
}

export const FileEditorTool: React.FC<FileEditorToolProps> = ({
  projectName,
  stagePath,
  initialFile,
  onSaved,
}) => {
  const [files, setFiles] = useState<StageFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [content, setContent] = useState<string>('');
  const [savedContent, setSavedContent] = useState<string>('');
  const [newFileName, setNewFileName] = useState<string>('');
  const [showNewForm, setShowNewForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFiles = async (selectTarget?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listStageFiles(projectName, stagePath);
      setFiles(res.files);
      const target =
        selectTarget ||
        (res.files.some((f) => f.name === selectedFile) ? selectedFile : res.files[0]?.name || '');
      if (target) {
        setSelectedFile(target);
        const fileRes = await api.readStageFile(projectName, stagePath, target);
        setContent(fileRes.content);
        setSavedContent(fileRes.content);
      } else {
        setSelectedFile('');
        setContent('');
        setSavedContent('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiles(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectName, stagePath, initialFile]);

  const openFile = async (fileName: string) => {
    setLoading(true);
    setError(null);
    try {
      const fileRes = await api.readStageFile(projectName, stagePath, fileName);
      setSelectedFile(fileName);
      setContent(fileRes.content);
      setSavedContent(fileRes.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!selectedFile) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.writeStageFile(projectName, stagePath, selectedFile, content);
      setSavedContent(content);
      await loadFiles(selectedFile);
      await onSaved(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newFileName.trim();
    if (!raw) return;
    const withExt = raw.includes('.') ? raw : `${raw}.md`;
    setSaving(true);
    setError(null);
    try {
      const initialBody = withExt.endsWith('.yaml') || withExt.endsWith('.yml')
        ? '# Stage configuration\n'
        : `# ${withExt.replace(/\.md$/i, '')}\n\n`;
      const res = await api.writeStageFile(projectName, stagePath, withExt, initialBody);
      setShowNewForm(false);
      setNewFileName('');
      await loadFiles(withExt);
      await onSaved(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const isDirty = content !== savedContent;
  const activeEntry = files.find((f) => f.name === selectedFile);
  const isYaml = activeEntry?.kind === 'yaml';

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Header bar */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Basic File Editor
          </h2>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Scope: {stagePath || '/ (Project Root)'} — child St_* folders excluded
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5" aria-hidden="true" />
            New File
          </button>
          <button
            type="button"
            disabled={!selectedFile || saving || !isDirty}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            {saving ? 'Saving...' : isDirty ? 'Save Changes' : 'Saved'}
          </button>
        </div>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreateFile}
          className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/80 flex flex-wrap items-center gap-2"
        >
          <label htmlFor="new-stage-filename" className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Filename (.md or .yaml):
          </label>
          <input
            id="new-stage-filename"
            type="text"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            placeholder="scene_notes.md"
            className="flex-1 min-w-[180px] max-w-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
            required
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setShowNewForm(false)}
            className="rounded-md px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {error && (
        <div className="mx-5 mt-3 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        {/* Stage-local file list */}
        <div className="w-56 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-y-auto p-2 space-y-0.5">
          <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Files in Stage ({files.length})
          </div>
          {files.length === 0 && !loading && (
            <div className="px-2 py-4 text-xs text-slate-500 dark:text-slate-400">
              No files in this stage folder yet.
            </div>
          )}
          {files.map((file) => {
            const active = file.name === selectedFile;
            return (
              <button
                key={file.name}
                type="button"
                onClick={() => openFile(file.name)}
                className={`w-full flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="truncate font-mono text-[11px]">{file.name}</span>
              </button>
            );
          })}
        </div>

        {/* Editor pane */}
        <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-slate-950">
          {selectedFile ? (
            <>
              <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono">{selectedFile}</span>
                <span>{isDirty ? 'Unsaved edits' : 'Synced with disk'}</span>
              </div>
              <textarea
                aria-label={`Edit ${selectedFile}`}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                spellCheck={!isYaml}
                className={`flex-1 w-full resize-none p-5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none leading-relaxed ${
                  isYaml ? 'font-mono text-xs' : 'font-serif text-[15px]'
                }`}
              />
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500 dark:text-slate-400">
              Select a file on the left or create a new Markdown or YAML file.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
