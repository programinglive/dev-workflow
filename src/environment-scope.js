import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

export const ENVIRONMENT_SCOPE_LIMITS = Object.freeze({
  maxPaths: 20,
  maxFiles: 500,
  maxFileSizeBytes: 5 * 1024 * 1024,
});

/**
 * @zettly-code DWF-ENV-SCOPE-001
 * @purpose Expand a leading tilde in a scope path for the requested platform without consulting the shell.
 */
export function expandHomePath(input, { homedir = os.homedir(), platform = process.platform } = {}) {
  if (typeof input !== "string") return "";
  const raw = input.trim();
  if (!raw || raw.includes("\0")) return "";
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  if (raw === "~") return pathModule.resolve(homedir);
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return pathModule.resolve(pathModule.join(homedir, raw.slice(2)));
  }
  return pathModule.resolve(raw);
}

function normalizeForCompare(target, platform = process.platform) {
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathModule.resolve(target).replace(/[\\/]+$/, "");
  return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
}

/**
 * @zettly-code DWF-ENV-SCOPE-002
 * @purpose Report whether target is equal to or nested inside root using platform-aware comparison.
 */
export function isPathWithin(target, root, platform = process.platform) {
  if (!target || !root) return false;
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  const normalizedTarget = normalizeForCompare(target, platform);
  const normalizedRoot = normalizeForCompare(root, platform);
  if (normalizedTarget === normalizedRoot) return true;
  const relative = pathModule.relative(normalizedRoot, normalizedTarget);
  return Boolean(relative) && !relative.startsWith("..") && !pathModule.isAbsolute(relative);
}

/**
 * @zettly-code DWF-ENV-SCOPE-003
 * @purpose Resolve the state base directory that must stay outside a declared environment scope.
 */
export function resolveProtectedStateBase(stateFile, platform = process.platform) {
  if (typeof stateFile !== "string" || !stateFile.trim()) return "";
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathModule.resolve(stateFile);
  const parts = resolved.split(/[\\/]+/);
  const projectsIndex = parts.lastIndexOf("projects");
  if (projectsIndex > 0) {
    return parts.slice(0, projectsIndex).join(pathModule.sep) || pathModule.parse(resolved).root;
  }
  return pathModule.dirname(resolved);
}

function canonicalizeExistingPath(target, pathModule) {
  const resolved = pathModule.resolve(target);
  try {
    return typeof realpathSync.native === "function" ? realpathSync.native(resolved) : realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * @zettly-code DWF-ENV-SCOPE-004
 * @purpose Build the protected path roots that an environment scope may never include.
 */
export function getProtectedScopeRoots({
  homedir = os.homedir(),
  env = process.env,
  stateFile = "",
  platform = process.platform,
} = {}) {
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  const roots = new Set();
  const homeInput = pathModule.resolve(homedir);
  const home = platform === process.platform ? canonicalizeExistingPath(homeInput, pathModule) : homeInput;
  const parsedHome = pathModule.parse(home);

  const sensitiveHomeDirs = [
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".docker",
    ".password-store",
    ".1password",
    ".dev-workflow",
    ".devworkflow",
    pathModule.join(".config", "gh"),
    pathModule.join(".config", "gcloud"),
  ];
  for (const relative of sensitiveHomeDirs) {
    const candidate = pathModule.join(home, relative);
    const parent = pathModule.dirname(candidate);
    let existingParent = parent;
    if (platform === process.platform) existingParent = canonicalizeExistingPath(parent, pathModule);
    roots.add(pathModule.join(existingParent, pathModule.basename(candidate)));
  }

  if (platform === "win32") {
    const systemRoot = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
    roots.add(systemRoot);
    roots.add(pathModule.join(parsedHome.root || "C:\\", "Program Files"));
    roots.add(pathModule.join(parsedHome.root || "C:\\", "Program Files (x86)"));
    roots.add(pathModule.join(parsedHome.root || "C:\\", "ProgramData"));
    if (env.APPDATA) {
      roots.add(pathModule.join(env.APPDATA, "Microsoft", "Credentials"));
      roots.add(pathModule.join(env.APPDATA, "gcloud"));
    }
    if (env.LOCALAPPDATA) {
      roots.add(pathModule.join(env.LOCALAPPDATA, "Microsoft", "Credentials"));
    }
  } else {
    for (const systemDir of ["/etc", "/usr", "/bin", "/sbin", "/lib", "/boot", "/dev", "/proc", "/sys", "/System", "/Library", "/private/etc"]) {
      roots.add(systemDir);
    }
  }

  const stateBaseRaw = resolveProtectedStateBase(stateFile, platform);
  if (stateBaseRaw) {
    roots.add(platform === process.platform ? canonicalizeExistingPath(stateBaseRaw, pathModule) : stateBaseRaw);
  }
  return Array.from(roots).filter(Boolean);
}

/**
 * @zettly-code DWF-ENV-SCOPE-005
 * @purpose Return the protected root that contains a resolved scope path, or an empty string.
 */
export function findProtectedScopeRoot(targetPath, options = {}) {
  const platform = options.platform || process.platform;
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  const homeInput = pathModule.resolve(options.homedir || os.homedir());
  const home = platform === process.platform ? canonicalizeExistingPath(homeInput, pathModule) : homeInput;
  if (isPathWithin(home, targetPath, platform)) {
    // The home directory itself, its ancestors, and the filesystem root are too broad.
    return pathModule.resolve(targetPath);
  }
  const roots = getProtectedScopeRoots({ ...options, platform });
  for (const root of roots) {
    if (isPathWithin(targetPath, root, platform)) return root;
  }
  return "";
}

/**
 * @zettly-code DWF-ENV-SCOPE-006
 * @purpose Find the nearest Git work tree root containing a path, walking upward to the filesystem root.
 */
export function findGitWorktreeRoot(targetPath, platform = process.platform) {
  if (!targetPath) return "";
  const pathModule = platform === "win32" ? path.win32 : path.posix;
  let current = pathModule.resolve(targetPath);
  try {
    if (!statSync(current).isDirectory()) current = pathModule.dirname(current);
  } catch {
    return "";
  }
  while (true) {
    try {
      lstatSync(pathModule.join(current, ".git"));
      return current;
    } catch {
      // Continue upward until the filesystem root.
    }
    const parent = pathModule.dirname(current);
    if (parent === current) return "";
    current = parent;
  }
}

/**
 * @zettly-code DWF-ENV-SCOPE-007
 * @purpose Normalize and realpath every declared scope path, dropping duplicates and nested children.
 */
export function resolveScopePaths(inputPaths, { homedir = os.homedir(), platform = process.platform } = {}) {
  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    return {
      ok: false,
      code: "SCOPE_REQUIRED",
      message:
        "kind 'environment' requires scope.paths to be a non-empty array of files or directories.",
    };
  }
  if (inputPaths.length > ENVIRONMENT_SCOPE_LIMITS.maxPaths) {
    return {
      ok: false,
      code: "SCOPE_TOO_MANY_PATHS",
      message: `scope.paths accepts at most ${ENVIRONMENT_SCOPE_LIMITS.maxPaths} paths.`,
    };
  }
  const resolved = [];
  for (const input of inputPaths) {
    if (typeof input !== "string" || input.trim() === "") {
      return {
        ok: false,
        code: "SCOPE_INVALID_PATH",
        message: "Every entry in scope.paths must be a non-empty string.",
      };
    }
    const expanded = expandHomePath(input, { homedir, platform });
    if (!expanded) {
      return {
        ok: false,
        code: "SCOPE_INVALID_PATH",
        message: `Invalid scope path: ${input}`,
      };
    }
    let real;
    try {
      real = typeof realpathSync.native === "function" ? realpathSync.native(expanded) : realpathSync(expanded);
    } catch {
      return {
        ok: false,
        code: "SCOPE_PATH_NOT_FOUND",
        message: `Scope path does not exist: ${expanded}`,
      };
    }
    let stats;
    try {
      stats = statSync(real);
    } catch {
      return {
        ok: false,
        code: "SCOPE_PATH_NOT_FOUND",
        message: `Scope path cannot be inspected: ${real}`,
      };
    }
    if (!stats.isFile() && !stats.isDirectory()) {
      return {
        ok: false,
        code: "SCOPE_UNSUPPORTED_PATH",
        message: `Scope path must be a regular file or directory: ${real}`,
      };
    }
    resolved.push({ path: real, isDirectory: stats.isDirectory() });
  }

  const unique = [];
  const seen = new Set();
  for (const item of resolved) {
    const key = normalizeForCompare(item.path, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  const ordered = [...unique].sort((left, right) => left.path.length - right.path.length);
  const filtered = [];
  for (const item of ordered) {
    const nested = filtered.some((parent) => isPathWithin(item.path, parent.path, platform));
    if (nested) continue;
    filtered.push(item);
  }
  filtered.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return { ok: true, paths: filtered.map((item) => item.path), items: filtered };
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * @zettly-code DWF-ENV-SCOPE-008
 * @purpose Hash raw file bytes and size for every regular file under the scope roots, honoring fail-closed caps.
 */
export function scanScopeFiles(scopePaths, options = {}) {
  const maxFiles = Number(options.maxFiles) > 0 ? Number(options.maxFiles) : ENVIRONMENT_SCOPE_LIMITS.maxFiles;
  const maxFileSizeBytes =
    Number(options.maxFileSizeBytes) > 0
      ? Number(options.maxFileSizeBytes)
      : ENVIRONMENT_SCOPE_LIMITS.maxFileSizeBytes;
  const files = [];
  let totalBytes = 0;
  let truncated = false;
  let truncatedReason = "";
  let truncatedAt = "";
  let excludedSymlinks = 0;
  let nestedGitRoot = "";

  const considerFile = (filePath) => {
    if (truncated) return;
    if (files.length >= maxFiles) {
      truncated = true;
      truncatedReason = `file count exceeds ${maxFiles}`;
      truncatedAt = filePath;
      return;
    }
    let stats;
    try {
      stats = lstatSync(filePath);
    } catch {
      return;
    }
    if (stats.size > maxFileSizeBytes) {
      truncated = true;
      truncatedReason = `file exceeds ${maxFileSizeBytes} bytes`;
      truncatedAt = filePath;
      return;
    }
    let bytes;
    try {
      bytes = readFileSync(filePath);
    } catch {
      truncated = true;
      truncatedReason = "file could not be read";
      truncatedAt = filePath;
      return;
    }
    files.push({ path: filePath, sha256: sha256Hex(bytes), size: bytes.length });
    totalBytes += bytes.length;
  };

  const walkDirectory = (directory) => {
    if (truncated || nestedGitRoot) return;
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      truncated = true;
      truncatedReason = "directory could not be read";
      truncatedAt = directory;
      return;
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      if (truncated || nestedGitRoot) return;
      const fullPath = path.join(directory, entry.name);
      if (entry.name === ".git") {
        nestedGitRoot = directory;
        return;
      }
      if (entry.isSymbolicLink()) {
        excludedSymlinks += 1;
        continue;
      }
      if (entry.isDirectory()) {
        walkDirectory(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      considerFile(fullPath);
    }
  };

  const sortedRoots = [...scopePaths].sort();
  for (const root of sortedRoots) {
    if (truncated || nestedGitRoot) break;
    let stats;
    try {
      stats = statSync(root);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      walkDirectory(root);
    } else if (stats.isFile()) {
      considerFile(root);
    }
  }

  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return {
    ok: !nestedGitRoot,
    code: nestedGitRoot ? "SCOPE_IN_GIT_WORKTREE" : "",
    message: nestedGitRoot
      ? `Scope contains a nested Git work tree (${nestedGitRoot}). Use kind: "code" with projectDir for repository work, or narrow scope.paths.`
      : "",
    files,
    totalBytes,
    fileCount: files.length,
    truncated,
    truncatedReason,
    truncatedAt,
    excludedSymlinks,
    limits: { maxFiles, maxFileSizeBytes },
  };
}

/**
 * @zettly-code DWF-ENV-SCOPE-009
 * @purpose Build the server-computed baseline manifest (file list, hashes, truncation flag, id) for a scope.
 */
export function buildEnvironmentBaseline(scopePaths, options = {}) {
  const scan = scanScopeFiles(scopePaths, options);
  if (!scan.ok) {
    return { ok: false, code: scan.code, message: scan.message };
  }
  const identityPayload = JSON.stringify({
    truncated: scan.truncated,
    files: scan.files.map((file) => [file.path, file.sha256, file.size]),
  });
  const baseline = {
    id: sha256Hex(identityPayload).slice(0, 16),
    takenAt: new Date().toISOString(),
    truncated: scan.truncated,
    files: scan.files,
    fileCount: scan.fileCount,
    totalBytes: scan.totalBytes,
    excludedSymlinks: scan.excludedSymlinks,
    limits: scan.limits,
  };
  if (scan.truncated) {
    baseline.truncatedReason = scan.truncatedReason;
    baseline.truncatedAt = scan.truncatedAt;
  }
  return { ok: true, baseline };
}

/**
 * @zettly-code DWF-ENV-SCOPE-010
 * @purpose Validate scope paths fail-closed and return normalized paths plus the baseline manifest.
 */
export function validateEnvironmentScope(inputPaths, {
  homedir = os.homedir(),
  env = process.env,
  platform = process.platform,
  stateFile = "",
  protectedPaths = [],
  limits = {},
} = {}) {
  const resolution = resolveScopePaths(inputPaths, { homedir, platform });
  if (!resolution.ok) return resolution;

  for (const item of resolution.items) {
    const gitRoot = findGitWorktreeRoot(item.path, platform);
    if (gitRoot) {
      return {
        ok: false,
        code: "SCOPE_IN_GIT_WORKTREE",
        message:
          `Scope path "${item.path}" is inside a Git working tree (${gitRoot}). ` +
          `Use kind: "code" with projectDir for repository work instead of kind: "environment".`,
      };
    }
    const protectedRoot = findProtectedScopeRoot(item.path, {
      homedir,
      env,
      platform,
      stateFile,
    });
    if (protectedRoot) {
      return {
        ok: false,
        code: "SCOPE_PROTECTED_PATH",
        message: `Scope path "${item.path}" is protected (${protectedRoot}) and cannot be included in an environment task.`,
      };
    }
    for (const extra of Array.isArray(protectedPaths) ? protectedPaths : []) {
      if (isPathWithin(item.path, extra, platform)) {
        return {
          ok: false,
          code: "SCOPE_PROTECTED_PATH",
          message: `Scope path "${item.path}" is protected (${extra}) and cannot be included in an environment task.`,
        };
      }
    }
  }

  const baselineResult = buildEnvironmentBaseline(resolution.paths, limits);
  if (!baselineResult.ok) return baselineResult;
  return {
    ok: true,
    paths: resolution.paths,
    baseline: baselineResult.baseline,
  };
}

/**
 * @zettly-code DWF-ENV-SCOPE-011
 * @purpose Compute added, modified and removed files between two baseline snapshots.
 */
export function diffBaselineFiles(beforeFiles = [], afterFiles = []) {
  const before = new Map();
  const after = new Map();
  for (const file of Array.isArray(beforeFiles) ? beforeFiles : []) {
    if (file?.path) before.set(file.path, file);
  }
  for (const file of Array.isArray(afterFiles) ? afterFiles : []) {
    if (file?.path) after.set(file.path, file);
  }
  const added = [];
  const modified = [];
  const removed = [];
  let unchanged = 0;
  for (const [filePath, afterFile] of after) {
    if (!before.has(filePath)) {
      added.push(filePath);
      continue;
    }
    const beforeFile = before.get(filePath);
    if (beforeFile.sha256 !== afterFile.sha256 || beforeFile.size !== afterFile.size) {
      modified.push(filePath);
    } else {
      unchanged += 1;
    }
  }
  for (const filePath of before.keys()) {
    if (!after.has(filePath)) removed.push(filePath);
  }
  added.sort();
  modified.sort();
  removed.sort();
  return {
    added,
    modified,
    removed,
    unchanged,
    changedCount: added.length + modified.length + removed.length,
    hasChanges: added.length + modified.length + removed.length > 0,
  };
}

/**
 * @zettly-code DWF-ENV-SCOPE-012
 * @purpose Resolve the directory that stores pseudo workspaces for environment tasks.
 */
export function resolveEnvironmentWorkspaceRoot({ env = process.env, homedir = os.homedir() } = {}) {
  const override = typeof env.DEVWF_ENV_WORKSPACES_DIR === "string" ? env.DEVWF_ENV_WORKSPACES_DIR.trim() : "";
  if (override) return path.resolve(override);
  return path.join(homedir, ".dev-workflow", "env-workspaces");
}

/**
 * @zettly-code DWF-ENV-SCOPE-013
 * @purpose Locate or create the pseudo-project workspace that anchors an environment task by device and scope hash.
 */
export function ensureEnvironmentWorkspace(scopePaths, {
  device = "unknown",
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  const sorted = [...scopePaths].sort();
  const key = sha256Hex(`${device || "unknown"}\n${sorted.join("\n")}`).slice(0, 16);
  const root = resolveEnvironmentWorkspaceRoot({ env, homedir });
  const workspaceDir = path.join(root, `env-${key}`);
  mkdirSync(workspaceDir, { recursive: true });
  if (!existsSync(path.join(workspaceDir, ".git"))) {
    execFileSync("git", ["init", "-q"], { cwd: workspaceDir, stdio: "ignore" });
  }
  return workspaceDir;
}

/**
 * @zettly-code DWF-ENV-SCOPE-015
 * @purpose Resolve and validate the working directory used to execute an environment verification command.
 */
export function resolveVerificationCwd(scopePaths, requestedCwd = "", {
  homedir = os.homedir(),
  platform = process.platform,
} = {}) {
  const roots = Array.isArray(scopePaths) ? scopePaths : [];
  if (roots.length === 0) {
    return { ok: false, code: "SCOPE_REQUIRED", message: "Environment task has no declared scope paths." };
  }
  const requested = typeof requestedCwd === "string" ? requestedCwd.trim() : "";
  if (requested) {
    const expanded = expandHomePath(requested, { homedir, platform });
    if (!expanded) {
      return { ok: false, code: "VERIFY_CWD_INVALID", message: `Invalid verification cwd: ${requested}` };
    }
    let real;
    try {
      real = typeof realpathSync.native === "function" ? realpathSync.native(expanded) : realpathSync(expanded);
    } catch {
      return { ok: false, code: "VERIFY_CWD_NOT_FOUND", message: `Verification cwd does not exist: ${expanded}` };
    }
    let stats;
    try {
      stats = statSync(real);
    } catch {
      return { ok: false, code: "VERIFY_CWD_NOT_FOUND", message: `Verification cwd cannot be inspected: ${real}` };
    }
    if (!stats.isDirectory()) {
      return { ok: false, code: "VERIFY_CWD_NOT_DIRECTORY", message: `Verification cwd must be a directory: ${real}` };
    }
    const allowed = roots.some((root) => isPathWithin(real, root, platform));
    if (!allowed) {
      return {
        ok: false,
        code: "VERIFY_CWD_OUTSIDE_SCOPE",
        message: `Verification cwd "${real}" is outside the declared environment scope.`,
      };
    }
    return { ok: true, cwd: real };
  }
  for (const root of roots) {
    try {
      if (statSync(root).isDirectory()) return { ok: true, cwd: root };
    } catch {
      // Try the next scope root.
    }
  }
  const first = roots[0];
  try {
    return { ok: true, cwd: path.dirname(first) };
  } catch {
    return { ok: false, code: "VERIFY_CWD_INVALID", message: "Could not derive a verification working directory." };
  }
}

/**
 * @zettly-code DWF-ENV-SCOPE-014
 * @purpose Report whether a path belongs to the internal environment workspace root.
 */
export function isEnvironmentWorkspacePath(targetPath, { env = process.env, homedir = os.homedir(), platform = process.platform } = {}) {
  if (!targetPath) return false;
  const root = resolveEnvironmentWorkspaceRoot({ env, homedir });
  return isPathWithin(targetPath, root, platform);
}
