import React, { useMemo } from 'react';
import { BookmarkCheck, Check, Plus } from 'lucide-react';
import type { ProjectContextFileEntry, RecommendedContextSpec } from '../shared/types';
import { normalizeContextPaths } from '../shared/contextPaths';
import { findRecommendedContextMatch } from '../shared/layerNotesContext';

export { findRecommendedContextMatch };

interface RecommendedContextPanelProps {
  stagePath: string;
  recommendations: RecommendedContextSpec[];
  availableFiles: ProjectContextFileEntry[];
  selectedPaths: string[];
  onChange: (paths: string[]) => void;
  testId?: string;
}

interface ResolvedRecommendation {
  spec: RecommendedContextSpec;
  match: ProjectContextFileEntry | null;
  attached: boolean;
}

function getBaseName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

export const RecommendedContextPanel: React.FC<RecommendedContextPanelProps> = ({
  stagePath,
  recommendations,
  availableFiles,
  selectedPaths,
  onChange,
  testId = 'step-recommended-context',
}) => {
  const resolved = useMemo<ResolvedRecommendation[]>(() => {
    const selectedSet = new Set(normalizeContextPaths(selectedPaths));
    return recommendations.map((spec) => {
      const match = findRecommendedContextMatch(spec, availableFiles, stagePath);
      const attached = match
        ? selectedSet.has(match.relativePath) ||
          selectedSet.has(getBaseName(match.relativePath)) && match.stagePath === stagePath ||
          selectedSet.has(getBaseName(match.relativePath)) && match.stagePath === ''
        : selectedSet.has(spec.fileName);
      return { spec, match, attached };
    });
  }, [recommendations, availableFiles, selectedPaths, stagePath]);

  const unattachedMatches = useMemo(
    () =>
      normalizeContextPaths(
        resolved
          .filter((item) => item.match && !item.attached)
          .map((item) => item.match!.relativePath)
      ),
    [resolved]
  );

  const attachedCount = useMemo(
    () => resolved.filter((item) => item.attached).length,
    [resolved]
  );

  if (recommendations.length === 0) {
    return null;
  }

  const handleAttachOne = (relativePath: string) => {
    onChange(normalizeContextPaths([...selectedPaths, relativePath]));
  };

  const handleAttachAvailable = () => {
    if (unattachedMatches.length === 0) return;
    onChange(normalizeContextPaths([...selectedPaths, ...unattachedMatches]));
  };

  return (
    <section
      data-testid={testId}
      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="flex items-center gap-2 text-xs">
          <BookmarkCheck
            className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">
            Recommended Context
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {attachedCount} of {recommendations.length} attached
          </span>
        </div>
        {unattachedMatches.length > 0 && (
          <button
            type="button"
            onClick={handleAttachAvailable}
            data-testid={`${testId}-attach-all`}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            Attach available ({unattachedMatches.length})
          </button>
        )}
      </div>

      <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
        {resolved.map(({ spec, match, attached }) => (
          <li
            key={`${spec.sourceLayer}:${spec.fileName}`}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2 text-xs"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {spec.fileName}
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {spec.sourceLayer}
                </span>
                {spec.optional && (
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    optional
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                {spec.reason}
              </p>
            </div>

            <div className="shrink-0 flex items-center">
              {attached ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Attached
                </span>
              ) : match ? (
                <button
                  type="button"
                  onClick={() => handleAttachOne(match.relativePath)}
                  title={`Attach ${match.relativePath}`}
                  aria-label={`Attach ${spec.fileName} (${match.relativePath})`}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  Attach
                </button>
              ) : (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Not created yet
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
