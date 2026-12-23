import React from 'react';
import type { ContextBreakdown } from '../shared/types';

interface ContextMeterProps {
  breakdown: ContextBreakdown | null;
  compact?: boolean;
}

export const ContextMeter: React.FC<ContextMeterProps> = ({ breakdown, compact = false }) => {
  if (!breakdown) {
    return (
      <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 text-xs text-slate-500 dark:text-slate-400">
        Calculating context window usage...
      </div>
    );
  }

  const max = Math.max(1, breakdown.maxContextTokens);
  const sysPct = Math.min(100, (breakdown.systemAndOverridesTokens / max) * 100);
  const filesPct = Math.min(100 - sysPct, (breakdown.stageFilesTokens / max) * 100);
  const promptPct = Math.min(
    100 - sysPct - filesPct,
    (breakdown.promptAndHistoryTokens / max) * 100
  );
  const overBudget = breakdown.usedTokens > breakdown.maxContextTokens;

  return (
    <div
      data-testid="context-meter"
      className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-800 dark:text-slate-200">
          Context Window
        </span>
        <span
          className={`font-mono tabular-nums ${
            overBudget
              ? 'text-red-600 dark:text-red-400 font-semibold'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {breakdown.usedTokens.toLocaleString()} / {breakdown.maxContextTokens.toLocaleString()} tokens
        </span>
      </div>

      {/* Segmented bar */}
      <div
        className="h-2.5 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800 flex"
        role="progressbar"
        aria-valuenow={breakdown.usedTokens}
        aria-valuemin={0}
        aria-valuemax={breakdown.maxContextTokens}
        aria-label="Context window usage"
      >
        <div
          style={{ width: `${sysPct}%` }}
          className="bg-slate-600 dark:bg-slate-400 h-full"
          title={`System & Overrides: ${breakdown.systemAndOverridesTokens} tokens`}
        />
        <div
          style={{ width: `${filesPct}%` }}
          className="bg-blue-600 dark:bg-blue-500 h-full"
          title={`Stage Context Files: ${breakdown.stageFilesTokens} tokens`}
        />
        <div
          style={{ width: `${promptPct}%` }}
          className="bg-amber-500 dark:bg-amber-400 h-full"
          title={`Prompt & History: ${breakdown.promptAndHistoryTokens} tokens`}
        />
      </div>

      {/* Breakdown rows */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 truncate">
            <span className="inline-block w-2 h-2 rounded-xs bg-slate-600 dark:bg-slate-400 shrink-0" />
            System &amp; Ov_
          </span>
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 shrink-0">
            {breakdown.systemAndOverridesTokens}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 truncate">
            <span className="inline-block w-2 h-2 rounded-xs bg-blue-600 dark:bg-blue-500 shrink-0" />
            Stage Files
          </span>
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 shrink-0">
            {breakdown.stageFilesTokens}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 truncate">
            <span className="inline-block w-2 h-2 rounded-xs bg-amber-500 dark:bg-amber-400 shrink-0" />
            Prompt &amp; Chat
          </span>
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 shrink-0">
            {breakdown.promptAndHistoryTokens}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 truncate">
            <span className="inline-block w-2 h-2 rounded-xs bg-emerald-600 dark:bg-emerald-500 shrink-0" />
            Free Space
          </span>
          <span className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
            {breakdown.freeTokens.toLocaleString()}
          </span>
        </div>
      </div>

      {!compact && breakdown.fileBreakdown.length > 0 && (
        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            Attached context files
          </div>
          <ul className="space-y-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
            {breakdown.fileBreakdown.map((f) => {
              const parts = f.name.split('/');
              const display =
                parts.length <= 2 ? f.name : `…/${parts.slice(-2).join('/')}`;
              return (
                <li key={f.name} className="flex items-center justify-between gap-2">
                  <span title={f.name} className="truncate min-w-0">
                    {display}
                  </span>
                  <span className="tabular-nums shrink-0">{f.tokens} tok</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
