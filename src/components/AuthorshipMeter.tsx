import React from 'react';
import type { ProjectAuthorshipSummary } from '../shared/types';

interface AuthorshipMeterProps {
  summary: ProjectAuthorshipSummary;
  compact?: boolean;
  testId?: string;
}

export const AuthorshipMeter: React.FC<AuthorshipMeterProps> = ({
  summary,
  compact = false,
  testId = 'authorship-meter',
}) => {
  const humanWidth = summary.totalWords > 0 ? summary.humanPercent : 100;
  const aiWidth = summary.totalWords > 0 ? summary.aiPercent : 0;

  return (
    <div data-testid={testId} className="space-y-1.5">
      <div
        role="progressbar"
        aria-label="Human versus AI word share"
        aria-valuenow={humanWidth}
        aria-valuemin={0}
        aria-valuemax={100}
        className={`${compact ? 'h-1.5' : 'h-2'} w-full rounded bg-slate-200 dark:bg-slate-800 overflow-hidden flex`}
      >
        <div
          className="h-full bg-sky-600 dark:bg-sky-500 transition-all"
          style={{ width: `${humanWidth}%` }}
        />
        {aiWidth > 0 && (
          <div
            className="h-full bg-violet-500 dark:bg-violet-400 transition-all"
            style={{ width: `${aiWidth}%` }}
          />
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-sky-600 dark:bg-sky-500 shrink-0" aria-hidden="true" />
          <span>
            Human{' '}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {summary.humanPercent}%
            </strong>
            {!compact && ` (${summary.humanWords.toLocaleString()}w)`}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-violet-500 dark:bg-violet-400 shrink-0" aria-hidden="true" />
          <span>
            AI{' '}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {summary.aiPercent}%
            </strong>
            {!compact && ` (${summary.aiWords.toLocaleString()}w)`}
          </span>
        </span>
      </div>
    </div>
  );
};
