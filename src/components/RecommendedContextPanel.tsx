import React, { useMemo } from 'react';
import { BookmarkCheck, Check, Plus } from 'lucide-react';
import type { ProjectContextFileEntry, RecommendedContextSpec } from '../shared/types';
import { normalizeContextPaths } from '../shared/contextPaths';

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

function isSameOrAncestorStage(candidateStagePath: string, currentStagePath: string): boolean {
  if (!candidateStagePath) return true;
  if (!currentStagePath) return false;
  return candidateStagePath === currentStagePath || currentStagePath.startsWith(`${candidateStagePath}/`);
}

function matchesSourceLayer(candidateStagePath: string, sourceLayer: string, currentStagePath: string): boolean {
  if (sourceLayer === 'Root') return candidateStagePath === '';
  if (sourceLayer === 'Current Stage') return candidateStagePath === currentStagePath;
  if (!sourceLayer.startsWith('St_')) return false;
  if (!candidateStagePath) return false;
  const segments = candidateStagePath.split('/');
  for (let i = 0; i < segments.length - 1; i += 2) {
    if (segments[i] === sourceLayer) {
      return i === segments.length - 2;
    }
  }
  return false;
}

function scoreCandidate(
  file: ProjectContextFileEntry,
  spec: RecommendedContextSpec,
  currentStagePath: string,
  exactCase: boolean
): number {
  const inSourceLayer = matchesSourceLayer(file.stagePath, spec.sourceLayer, currentStagePath);
  const inCurrentStage = file.stagePath === currentStagePath;
  const isAncestor = isSameOrAncestorStage(file.stagePath, currentStagePath);

  // Strict scoping for layer-local recommendations
  if (spec.sourceLayer === 'Current Stage' && !inCurrentStage) return -1;
  if (spec.sourceLayer === 'Root' && file.stagePath !== '') return -1;

  // For specific upstream/sibling stage layers (e.g. St_0, St_11), require matching that layer
  if (spec.sourceLayer.startsWith('St_') && !inSourceLayer) return -1;

  let score = exactCase ? 1000 : 0;
  if (file.sourceType === 'stage-file') score += 200;
  const depth = file.stagePath ? file.stagePath.split('/').length : 0;

  if (inSourceLayer && isAncestor) {
    score += 500 + depth;
  } else if (inSourceLayer) {
    // Prefer closest sibling branch (sharing longest stage-path prefix)
    const curParts = currentStagePath ? currentStagePath.split('/') : [];
    const candParts = file.stagePath ? file.stagePath.split('/') : [];
    let shared = 0;
    while (shared < curParts.length && shared < candParts.length && curParts[shared] === candParts[shared]) {
      shared += 1;
    }
    score += 300 + shared * 10;
  } else if (inCurrentStage) {
    score += 300;
  } else if (file.stagePath === '') {
    score += 150;
  } else {
    score += 50;
  }

  return score;
}

export function findRecommendedContextMatch(
  spec: RecommendedContextSpec,
  availableFiles: ProjectContextFileEntry[],
  currentStagePath: string
): ProjectContextFileEntry | null {
  const targetExact = spec.fileName;
  const targetLower = spec.fileName.toLowerCase();

  let best: ProjectContextFileEntry | null = null;
  let bestScore = -1;

  for (const file of availableFiles) {
    const base = getBaseName(file.relativePath);
    const exactCase = base === targetExact;
    if (!exactCase && base.toLowerCase() !== targetLower) {
      continue;
    }
    const score = scoreCandidate(file, spec, currentStagePath, exactCase);
    if (score >= 0 && score > bestScore) {
      bestScore = score;
      best = file;
    }
  }

  return best;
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
