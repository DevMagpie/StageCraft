import React from 'react';
import { ArrowLeftRight, Gauge, Loader2, Square } from 'lucide-react';
import type { GenerationStreamPhase, GenerationTelemetry } from '../shared/types';
import { MessageContent } from './MessageContent';

export interface LiveStreamState {
  phase: GenerationStreamPhase;
  message: string;
  model?: string;
  previousModel?: string;
  text: string;
  tokens: number;
  tokensPerSecond: number;
  elapsedMs: number;
  loadDurationMs?: number;
}

interface GenerationStatusBarProps {
  stream: LiveStreamState;
  onStop?: () => void;
  showPreview?: boolean;
  testId?: string;
}

export function formatTelemetrySummary(telemetry?: GenerationTelemetry): string | null {
  if (!telemetry) return null;
  const parts: string[] = [];
  if (typeof telemetry.tokensPerSecond === 'number' && telemetry.tokensPerSecond > 0) {
    parts.push(`${telemetry.tokensPerSecond.toFixed(1)} tok/s`);
  }
  if (typeof telemetry.loadDurationMs === 'number' && telemetry.loadDurationMs >= 100) {
    parts.push(`loaded in ${(telemetry.loadDurationMs / 1000).toFixed(1)}s`);
  } else if (typeof telemetry.loadDurationMs === 'number' && telemetry.loadDurationMs > 0) {
    parts.push(`loaded in ${Math.round(telemetry.loadDurationMs)}ms`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export const GenerationStatusBar: React.FC<GenerationStatusBarProps> = ({
  stream,
  onStop,
  showPreview = true,
  testId = 'generation-status',
}) => {
  const isSwap = stream.phase === 'swapping';
  const isLoading =
    stream.phase === 'checking' ||
    stream.phase === 'loading' ||
    stream.phase === 'swapping' ||
    stream.phase === 'prompt_eval';

  const containerTone = isSwap
    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40'
    : 'border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/35';

  const textTone = isSwap
    ? 'text-amber-900 dark:text-amber-200'
    : 'text-blue-900 dark:text-blue-200';

  const elapsedSec = (Math.max(0, stream.elapsedMs) / 1000).toFixed(1);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className={`rounded-md border p-3 space-y-2.5 ${containerTone}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex items-center gap-2 text-xs font-medium min-w-0 ${textTone}`}>
          {isSwap ? (
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : isLoading ? (
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Gauge className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{stream.message}</span>
        </div>

        <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
          {stream.tokensPerSecond > 0 && (
            <span
              data-testid="live-tok-per-sec"
              className="font-semibold text-emerald-700 dark:text-emerald-400"
            >
              {stream.tokensPerSecond.toFixed(1)} tok/s
            </span>
          )}
          {stream.tokens > 0 && <span>{stream.tokens} tok</span>}
          <span className="text-slate-500 dark:text-slate-400">{elapsedSec}s</span>
          {onStop && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-sans font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              Stop
            </button>
          )}
        </div>
      </div>

      {showPreview && stream.text && (
        <div
          data-testid={`${testId}-preview`}
          className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/80 p-3 font-serif text-[14px] text-slate-900 dark:text-slate-100 leading-relaxed max-h-56 overflow-y-auto"
        >
          <MessageContent content={stream.text} />
        </div>
      )}
    </div>
  );
};
