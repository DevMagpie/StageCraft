import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    cwd,
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
}

export async function hasGitRepo(projectDir: string): Promise<boolean> {
  try {
    const stat = await fs.stat(path.join(projectDir, '.git'));
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export async function initGitRepo(projectDir: string): Promise<void> {
  await runGit(projectDir, ['init']);
  await runGit(projectDir, ['config', 'user.name', 'Stagecraft Author']);
  await runGit(projectDir, ['config', 'user.email', 'author@stagecraft.local']);
}

export async function getUncommittedCount(projectDir: string): Promise<number> {
  if (!(await hasGitRepo(projectDir))) return 0;
  try {
    const { stdout } = await runGit(projectDir, ['status', '--porcelain']);
    const lines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.length;
  } catch {
    return 0;
  }
}

export async function getChangedFiles(projectDir: string): Promise<string[]> {
  if (!(await hasGitRepo(projectDir))) return [];
  try {
    const { stdout } = await runGit(projectDir, ['status', '--porcelain']);
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.slice(2).trim());
  } catch {
    return [];
  }
}

export async function commitProjectChanges(
  projectDir: string,
  message: string,
  relativePaths?: string[]
): Promise<{ committed: boolean; hash?: string; message: string }> {
  const cleanMsg = message.trim();
  if (!cleanMsg) {
    throw new Error('Commit message cannot be empty.');
  }

  if (!(await hasGitRepo(projectDir))) {
    await initGitRepo(projectDir);
  }

  if (relativePaths && relativePaths.length > 0) {
    for (const rel of relativePaths) {
      await runGit(projectDir, ['add', '--', rel]);
    }
  } else {
    await runGit(projectDir, ['add', '-A']);
  }

  const { stdout: statusOut } = await runGit(projectDir, ['status', '--porcelain']);
  if (!statusOut.trim()) {
    return { committed: false, message: 'No changes to commit.' };
  }

  await runGit(projectDir, ['commit', '-m', cleanMsg]);
  const { stdout: hashOut } = await runGit(projectDir, ['rev-parse', '--short', 'HEAD']);
  return {
    committed: true,
    hash: hashOut.trim(),
    message: cleanMsg,
  };
}
