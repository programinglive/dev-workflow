import path from 'node:path';

const GLOB = /[*?[\]]/;

function reject(error) {
  return { ok: false, error };
}

/**
 * Normalises the explicit `paths` argument of commit_and_push.
 *
 * The old guard only asked whether `paths` was non-empty, so `paths: ["."]`,
 * `paths: [":/"]` or a wide glob staged the whole working tree - including
 * another session's work - and the commit claimed it. This function refuses
 * anything that can escape the repository or expand beyond a single file.
 *
 * @param {unknown[]} paths
 * @param {{ repoRoot: string }} options
 * @returns {{ ok: boolean, paths?: string[], error?: string }}
 */
export function normalizeCommitPaths(paths, { repoRoot } = {}) {
  const root = path.resolve(repoRoot || process.cwd());
  const list = Array.isArray(paths) ? paths : [];
  const out = [];

  for (const raw of list) {
    const entry = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!entry) continue;

    if (entry === '.' || entry === './') {
      return reject("refusing the whole-tree path '.', pass the files this task changed");
    }
    if (entry === ':/') {
      return reject("refusing the git pathspec ':/', it selects the whole tree");
    }
    if (entry.startsWith(':')) {
      return reject(`refusing the magic pathspec '${entry}'`);
    }
    if (GLOB.test(entry)) {
      return reject(`refusing the glob '${entry}', pass explicit file paths`);
    }

    let relative = entry.replace(/\\/g, '/');
    if (path.isAbsolute(entry) || /^[A-Za-z]:\//.test(relative)) {
      const resolved = path.resolve(entry);
      const fromRoot = path.relative(root, resolved).replace(/\\/g, '/');
      if (fromRoot === '' || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
        return reject(`refusing the absolute path '${entry}', it is outside the repository`);
      }
      relative = fromRoot;
    }

    relative = relative.replace(/^\.\//, '');
    const normalized = path.posix.normalize(relative);
    if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
      return reject(`refusing the path '${entry}', it leaves the repository root`);
    }

    out.push(normalized);
  }

  if (out.length === 0) {
    return reject('no usable paths were provided');
  }
  return { ok: true, paths: out };
}
