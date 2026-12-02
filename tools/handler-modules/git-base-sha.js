import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Resolves the commit a task started from.
 *
 * Runs git through execFile with an argv array: the project directory is data,
 * never a shell fragment. The previous version interpolated it into a shell
 * command, so a crafted path could execute a second command.
 *
 * @param {string} projectDir
 * @param {{ exec?: Function }} [options]
 * @returns {Promise<string|null>}
 */
export async function resolveBaseSha(projectDir, { exec = execFileAsync } = {}) {
  if (!projectDir) return null;
  try {
    const { stdout } = await exec('git', ['-C', projectDir, 'rev-parse', 'HEAD']);
    const sha = String(stdout || '').trim();
    return /^[a-f0-9]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}
