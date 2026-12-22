import path from 'node:path';

export const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SAFE_STAGE_ID_RE = /^St_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
export const ITERATION_DIR_RE = /^\d+$/;

export function assertPathInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes allowed directory: ${targetPath}`);
  }
  return resolvedTarget;
}

export function validateProjectName(name: string): string {
  const trimmed = name.trim();
  if (!SAFE_NAME_RE.test(trimmed) || trimmed.includes('..') || trimmed.startsWith('.')) {
    throw new Error(
      'Invalid project name. Use 1-64 alphanumeric characters, dots, underscores, or hyphens.'
    );
  }
  return trimmed;
}

export function normalizeStageId(rawId: string): string {
  const trimmed = rawId.trim().replace(/\s+/g, '_');
  const prefixed = trimmed.startsWith('St_') ? trimmed : `St_${trimmed}`;
  if (!SAFE_STAGE_ID_RE.test(prefixed)) {
    throw new Error(
      'Invalid Stage ID. Use letters, numbers, underscores, or hyphens (automatically prefixed with St_).'
    );
  }
  return prefixed;
}

export function validateFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (
    !trimmed ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    !SAFE_NAME_RE.test(trimmed)
  ) {
    throw new Error('Invalid file name. Only flat filenames inside the stage folder are allowed.');
  }
  return trimmed;
}

export function resolveStageDirectory(projectDir: string, stagePath: string): string {
  const cleanRel = stagePath.replace(/^\/+|\/+$/g, '');
  if (!cleanRel) {
    return assertPathInside(projectDir, projectDir);
  }
  const segments = cleanRel.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\\')) {
      throw new Error(`Invalid stage path segment: ${seg}`);
    }
  }
  return assertPathInside(projectDir, path.join(projectDir, ...segments));
}

export function validateToolOrStepFolderName(rawId: string, prefix: 'To_' | 'Sp_'): string {
  const cleaned = rawId.trim().replace(/[^A-Za-z0-9_-]/g, '_');
  if (!cleaned) {
    throw new Error('Tool or step identifier cannot be empty.');
  }
  return cleaned.startsWith(prefix) ? cleaned : `${prefix}${cleaned}`;
}

export function classifyPrefix(name: string): 'Ov_' | 'To_' | 'Sp_' | 'plain' {
  if (name.startsWith('Ov_')) return 'Ov_';
  if (name.startsWith('To_')) return 'To_';
  if (name.startsWith('Sp_')) return 'Sp_';
  return 'plain';
}
