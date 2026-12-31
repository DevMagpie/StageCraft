import type {
  CharacterIntegrationReviewEntry,
  CoreCharacterEntry,
} from './types.ts';

export const CORE_CHARACTERS_FILE = 'core_characters.md';
export const CHARACTER_REVIEW_MARKDOWN_FILE = 'character_integration_review.md';
export const CHARACTER_REVIEW_SIDECAR_FILE = 'character_integration_reviews.yaml';

const CHARACTER_FILE_RE = /^char_[a-z0-9_]+\.md$/i;

export function slugifyCharacterName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'character';
}

export function getCharacterFileName(name: string): string {
  return `char_${slugifyCharacterName(name)}.md`;
}

export function isCharacterDossierFile(fileName: string): boolean {
  return CHARACTER_FILE_RE.test(fileName.trim());
}

export function getPairKey(fileA: string, fileB: string): string {
  const [a, b] = [fileA, fileB].sort((x, y) => x.localeCompare(y));
  return `${a}__vs__${b}`;
}

export function formatCharacterNameFromFile(fileName: string, content?: string): string {
  if (content) {
    const headingMatch = content.match(/^\s*#\s+(.+)$/m);
    if (headingMatch?.[1]?.trim()) {
      return headingMatch[1].trim();
    }
  }
  const stem = fileName
    .replace(/^char_/i, '')
    .replace(/\.md$/i, '')
    .replace(/_/g, ' ')
    .trim();
  if (!stem) return fileName;
  return stem.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Parses concise character entries from core_characters.md.
 * Supports both:
 *   ## Tracy Davis
 *   Protagonist, harbour inspector, girlfriend of Mara Vance.
 * and bullet entries:
 *   - **Tracy Davis**: Protagonist, harbour inspector.
 */
export function parseCoreCharactersMarkdown(markdown: string): CoreCharacterEntry[] {
  const entries: CoreCharacterEntry[] = [];
  const seen = new Set<string>();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  let currentName: string | null = null;
  let currentBlurbLines: string[] = [];

  const flushHeadingEntry = () => {
    if (!currentName) return;
    const cleanName = currentName.trim();
    const slug = slugifyCharacterName(cleanName);
    if (!seen.has(slug)) {
      seen.add(slug);
      entries.push({
        name: cleanName,
        slug,
        fileName: getCharacterFileName(cleanName),
        blurb: currentBlurbLines.join(' ').replace(/\s+/g, ' ').trim(),
      });
    }
    currentName = null;
    currentBlurbLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const headingMatch = line.match(/^#{2,3}\s+(.+)$/);
    if (headingMatch) {
      flushHeadingEntry();
      const candidate = headingMatch[1].replace(/\*+/g, '').trim();
      // Skip meta headings
      if (candidate && !/^core character/i.test(candidate) && !/^character list/i.test(candidate)) {
        currentName = candidate;
      }
      continue;
    }

    if (currentName) {
      if (line.startsWith('# ')) {
        flushHeadingEntry();
      } else if (line) {
        currentBlurbLines.push(line.replace(/^[-*]\s+/, ''));
      }
      continue;
    }

    // Bullet fallback when no ## headings are active
    const bulletMatch = line.match(
      /^[-*]\s+(?:\*\*([^*]+)\*\*|([A-Z][A-Za-z0-9'’. -]{1,50}))\s*(?::|—|–|-)\s*(.+)$/
    );
    if (bulletMatch) {
      const cleanName = (bulletMatch[1] ?? bulletMatch[2] ?? '').trim();
      const blurb = (bulletMatch[3] ?? '').trim();
      if (cleanName) {
        const slug = slugifyCharacterName(cleanName);
        if (!seen.has(slug)) {
          seen.add(slug);
          entries.push({
            name: cleanName,
            slug,
            fileName: getCharacterFileName(cleanName),
            blurb,
          });
        }
      }
    }
  }

  flushHeadingEntry();
  return entries;
}

export function appendCoreCharacterMarkdown(
  existingMarkdown: string,
  entry: { name: string; blurb: string }
): string {
  const cleanName = entry.name.trim();
  const cleanBlurb = entry.blurb.trim();
  const block = `## ${cleanName}\n${cleanBlurb || 'Role and core relationships to be defined.'}`;
  const trimmed = existingMarkdown.trim();
  if (!trimmed) {
    return `# Core Character List\n\n${block}\n`;
  }
  return `${trimmed}\n\n${block}\n`;
}

export function buildCharacterPairs(
  fileNames: string[],
  focusFileName?: string
): Array<{ fileA: string; fileB: string; pairKey: string }> {
  const unique = Array.from(new Set(fileNames)).sort((a, b) => a.localeCompare(b));
  const pairs: Array<{ fileA: string; fileB: string; pairKey: string }> = [];

  if (focusFileName && unique.includes(focusFileName)) {
    for (const other of unique) {
      if (other === focusFileName) continue;
      const [fileA, fileB] = [focusFileName, other].sort((a, b) => a.localeCompare(b));
      pairs.push({ fileA, fileB, pairKey: getPairKey(fileA, fileB) });
    }
    return pairs;
  }

  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      const fileA = unique[i];
      const fileB = unique[j];
      pairs.push({ fileA, fileB, pairKey: getPairKey(fileA, fileB) });
    }
  }
  return pairs;
}

export function parseIntegrationReviewSentence(rawOutput: string): {
  status: 'conflict' | 'clear';
  note: string;
} {
  // Strip any <think>...</think> reasoning block
  const withoutThink = rawOutput.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // Strip markdown artifact fences if model emitted one
  const unfenced = withoutThink
    .replace(/```[a-zA-Z0-9._:-]*\n?([\s\S]*?)```/g, '$1')
    .trim();
  const collapsed = unfenced
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!collapsed) {
    return { status: 'clear', note: 'No discrepancies found.' };
  }

  const isClear =
    /^(no discrepancies|no conflicts|no inconsistencies|consistent|clear|none)\b/i.test(collapsed);

  // Keep it crisp — a short sentence (up to ~240 chars)
  const firstSentenceMatch = collapsed.match(/^.+?[.!?](?=\s|$)/);
  const short = (firstSentenceMatch ? firstSentenceMatch[0] : collapsed).slice(0, 260).trim();

  return {
    status: isClear ? 'clear' : 'conflict',
    note: short,
  };
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function renderIntegrationReviewMarkdown(
  records: CharacterIntegrationReviewEntry[]
): string {
  const lines = [
    '# Character Integration Review',
    '',
    'One-to-one pairwise discrepancy notes across expanded character files.',
    '',
    '| Character A | Character B | Status | Conflict Note | Checked |',
    '| --- | --- | --- | --- | --- |',
  ];

  const sorted = [...records].sort((a, b) => {
    const cmpA = a.nameA.localeCompare(b.nameA);
    return cmpA !== 0 ? cmpA : a.nameB.localeCompare(b.nameB);
  });

  for (const r of sorted) {
    const checkedDate = r.checkedAt.slice(0, 10);
    lines.push(
      `| ${escapeTableCell(r.nameA)} (\`${r.fileA}\`) | ${escapeTableCell(r.nameB)} (\`${r.fileB}\`) | ${r.status} | ${escapeTableCell(r.note)} | ${checkedDate} |`
    );
  }

  if (sorted.length === 0) {
    lines.push('| _None yet_ | — | — | Run Integration Review to compare character pairs 1-to-1. | — |');
  }

  return lines.join('\n') + '\n';
}
