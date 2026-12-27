import type { ContextBreakdown } from '../src/shared/types';

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  // Practical ~4 chars/token approximation plus word-boundary weighting for prose & YAML
  const charEstimate = Math.ceil(text.length / 4);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(charEstimate, Math.ceil(words * 1.25));
}

export function calculateContextBreakdown(params: {
  maxContextTokens: number;
  systemPrompt: string;
  overrideSummary?: string;
  selectedFiles: Array<{ name: string; content: string }>;
  prompt: string;
  historyMessages?: Array<{ role: string; content: string; excludedFromHistory?: boolean }>;
}): ContextBreakdown {
  const maxCtx = Math.max(256, Number(params.maxContextTokens) || 4096);

  const systemAndOverridesTokens =
    estimateTokenCount(params.systemPrompt) +
    estimateTokenCount(params.overrideSummary ?? '');

  const fileBreakdown = params.selectedFiles
    .filter((file) => file.content.trim().length > 0)
    .map((file) => ({
      name: file.name,
      tokens: estimateTokenCount(file.content) + 8, // file header framing overhead
    }));

  const stageFilesTokens = fileBreakdown.reduce((acc, item) => acc + item.tokens, 0);

  const historyText = (params.historyMessages ?? [])
    .filter((m) => !m.excludedFromHistory)
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n');
  const promptAndHistoryTokens =
    estimateTokenCount(historyText) + estimateTokenCount(params.prompt);

  const usedTokens = systemAndOverridesTokens + stageFilesTokens + promptAndHistoryTokens;
  const freeTokens = Math.max(0, maxCtx - usedTokens);
  const usagePercent = Math.min(100, Math.round((usedTokens / maxCtx) * 1000) / 10);

  return {
    maxContextTokens: maxCtx,
    systemAndOverridesTokens,
    stageFilesTokens,
    promptAndHistoryTokens,
    usedTokens,
    freeTokens,
    usagePercent,
    fileBreakdown,
  };
}
