export interface ThinkSegment {
  type: 'text' | 'think';
  content: string;
  /** True while streaming or if the model ended before closing </think>. */
  unclosed?: boolean;
}

const THINK_TAG_RE = /<think>([\s\S]*?)(<\/think>|$)/gi;

/**
 * Splits a message into ordered visible text and <think>...</think> reasoning segments.
 * Handles multiple blocks, case-insensitive tags, and unclosed trailing <think> blocks.
 */
export function parseThinkSegments(input: string): ThinkSegment[] {
  if (!input) return [];

  const segments: ThinkSegment[] = [];
  THINK_TAG_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = THINK_TAG_RE.exec(input)) !== null) {
    const start = match.index;
    const end = THINK_TAG_RE.lastIndex;

    if (start > lastIndex) {
      const before = input.slice(lastIndex, start);
      if (before.length > 0) {
        segments.push({ type: 'text', content: before });
      }
    }

    const inner = match[1] ?? '';
    const unclosed = !match[2];
    segments.push({
      type: 'think',
      content: inner.trim(),
      ...(unclosed ? { unclosed: true } : {}),
    });

    lastIndex = end;
  }

  if (lastIndex < input.length) {
    const tail = input.slice(lastIndex);
    if (tail.length > 0) {
      segments.push({ type: 'text', content: tail });
    }
  }

  return segments;
}

/**
 * Returns true if the text contains any <think> tag block.
 */
export function hasThinkTags(input: string): boolean {
  if (!input) return false;
  return /<think>/i.test(input);
}

/**
 * Strips all <think>...</think> blocks (and any unclosed trailing <think> block)
 * so reasoning traces never leak into generated artifacts or assembled prose.
 */
export function stripThinkTags(input: string): string {
  if (!input) return '';
  if (!hasThinkTags(input)) return input;
  const cleaned = input.replace(THINK_TAG_RE, '');
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}
