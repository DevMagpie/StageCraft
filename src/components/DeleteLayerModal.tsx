import React, { useEffect, useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { StageNode } from '../shared/types';

interface DeleteLayerModalProps {
  layer: StageNode | null;
  isDeleting: boolean;
  error: string | null;
  onConfirm: (layer: StageNode) => void;
  onCancel: () => void;
}

function countDescendants(node: StageNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendants(child);
  }
  return count;
}

export const DeleteLayerModal: React.FC<DeleteLayerModalProps> = ({
  layer,
  isDeleting,
  error,
  onConfirm,
  onCancel,
}) => {
  const descendantCount = useMemo(() => (layer ? countDescendants(layer) : 0), [layer]);

  useEffect(() => {
    if (!layer) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [layer, isDeleting, onCancel]);

  if (!layer) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-layer-title"
        data-testid="delete-layer-modal"
        className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl"
      >
        <h3
          id="delete-layer-title"
          className="text-base font-semibold text-slate-900 dark:text-slate-100"
        >
          Delete Layer &ldquo;{layer.label}&rdquo;?
        </h3>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          This permanently removes{' '}
          <span className="font-mono text-slate-900 dark:text-slate-200">{layer.stagePath}</span>,
          including all files, overrides, and saved AI runs inside it.
        </p>

        {descendantCount > 0 && (
          <div
            role="note"
            className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              This layer contains{' '}
              <strong>
                {descendantCount} nested {descendantCount === 1 ? 'child layer' : 'child layers'}
              </strong>{' '}
              that will also be permanently deleted.
            </span>
          </div>
        )}

        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Any open tabs for this layer will be closed. This action cannot be undone from the workspace (unless previously committed to Git).
        </p>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs text-red-700 dark:text-red-300 leading-relaxed"
          >
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="confirm-delete-layer-button"
            disabled={isDeleting}
            onClick={() => onConfirm(layer)}
            className="rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
          >
            {isDeleting ? 'Deleting...' : 'Confirm Delete'}
          </button>
        </div>
      </div>
    </div>
  );
};
