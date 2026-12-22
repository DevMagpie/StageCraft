import React, { useEffect, useState } from 'react';
import { GitCommitHorizontal, X } from 'lucide-react';
import type { GitCommitSuggestion } from '../shared/types';

interface GitCommitModalProps {
  suggestion: GitCommitSuggestion | null;
  isCommitting: boolean;
  error: string | null;
  onCommit: (message: string) => void;
  onSkip: () => void;
}

export const GitCommitModal: React.FC<GitCommitModalProps> = ({
  suggestion,
  isCommitting,
  error,
  onCommit,
  onSkip,
}) => {
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (suggestion) {
      setMessage(suggestion.recommendedMessage);
    }
  }, [suggestion]);

  if (!suggestion) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-commit-modal-title"
        className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <GitCommitHorizontal className="w-5 h-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2 id="git-commit-modal-title" className="text-base font-semibold">
              Commit Change to Git
            </h2>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Cancel Git commit"
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
          {suggestion.summary}
        </p>

        {suggestion.changedPaths.length > 0 && (
          <div className="mt-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Changed files
            </div>
            <ul className="space-y-0.5 text-xs font-mono text-slate-700 dark:text-slate-300">
              {suggestion.changedPaths.map((p) => (
                <li key={p} className="truncate">
                  {p}
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (message.trim()) {
              onCommit(message.trim());
            }
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label
              htmlFor="git-commit-message-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Commit message
            </label>
            <input
              id="git-commit-message-input"
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="Describe this change..."
              required
            />
          </div>

          {error && (
            <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onSkip}
              disabled={isCommitting}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Skip Commit
            </button>
            <button
              type="submit"
              disabled={isCommitting || !message.trim()}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isCommitting ? 'Committing...' : 'Commit Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
