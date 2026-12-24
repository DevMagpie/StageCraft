import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { parseThinkSegments } from '../shared/thinkTags';

interface MessageContentProps {
  content: string;
  className?: string;
  defaultExpandThink?: boolean;
  testId?: string;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Safely renders AI/human message text as React nodes while folding any
 * <think>...</think> reasoning segments into collapsed-by-default disclosures.
 */
export const MessageContent: React.FC<MessageContentProps> = ({
  content,
  className = '',
  defaultExpandThink = false,
  testId,
}) => {
  const segments = parseThinkSegments(content);
  const [openIndices, setOpenIndices] = useState<Record<number, boolean>>({});

  if (segments.length === 0) {
    return null;
  }

  const toggleThink = (idx: number) => {
    setOpenIndices((prev) => ({
      ...prev,
      [idx]: !(prev[idx] ?? defaultExpandThink),
    }));
  };

  return (
    <div data-testid={testId} className={`space-y-2.5 ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.type === 'think') {
          const isOpen = openIndices[idx] ?? defaultExpandThink;
          const words = countWords(seg.content);
          const label = seg.unclosed
            ? `Thinking… (${words}w)`
            : `Thought process (${words}w)`;

          return (
            <div
              key={`think-${idx}`}
              data-testid="think-block"
              className="rounded-md border border-slate-200 dark:border-slate-700/80 bg-slate-100/70 dark:bg-slate-900/80 overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleThink(idx);
                }}
                className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-left font-sans text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{label}</span>
                {!isOpen && (
                  <span className="ml-auto text-[10px] font-normal text-slate-400 dark:text-slate-500">
                    Hidden from artifacts
                  </span>
                )}
              </button>
              {isOpen && (
                <div
                  data-testid="think-block-content"
                  className="px-3 py-2 border-t border-slate-200 dark:border-slate-700/80 font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto"
                >
                  {seg.content || '(empty thought block)'}
                </div>
              )}
            </div>
          );
        }

        const trimmed = seg.content.trim();
        if (!trimmed) return null;
        return (
          <div key={`text-${idx}`} className="whitespace-pre-wrap leading-relaxed">
            {trimmed}
          </div>
        );
      })}
    </div>
  );
};
