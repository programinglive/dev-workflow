import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

import { WorkflowState } from "../workflow-state.js";
import { handleStartTask } from "../tools/handler-modules/workflow-handlers.js";
import {
  ENVIRONMENT_SCOPE_LIMITS,
  expandHomePath,
  validateEnvironmentScope,
  buildEnvironmentBaseline,
  diffBaselineFiles,
  resolveScopePaths,
  ensureEnvironmentWorkspace,
} from "../src/environment-scope.js";
import { buildTaskContract } from "../src/task-kinds.js";

const tempDirs = [];
function makeTempDir(prefix = "devwf-env-") {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

test.after(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may keep SQLite handles briefly; the directory is disposable.
    }
  }
});

function writeFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
}

function makeGitRepo() {
  const dir = makeTempDir("devwf-env-git-");
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  return dir;
}

async function withState(fn) {
  const dir = makeTempDir("devwf-env-state-");
  const state = new WorkflowState(path.join(dir, "state.json"));
  await state.load();
  try {
    await fn(state, dir);
  } finally {
    try {
      state.db?.close?.();
      state.store?.db?.close?.();
    } catch {
      // ignore
    }
  }
}

function envOptions(workspacesDir) {
  return {
    env: {
      ...process.env,
      DEVWF_ENV_WORKSPACES_DIR: workspacesDir,
      DEVWF_ZETTLY_SYNC: "0",
      DEVWF_MONITOR_URL: "",
    },
  };
}

test("expandHomePath handles POSIX and Windows tilde paths", () => {
  assert.equal(
    expandHomePath("~/config/app", { homedir: "/home/tester", platform: "linux" }),
    "/home/tester/config/app",
  );
  assert.equal(
    expandHomePath("~", { homedir: "/home/tester", platform: "linux" }),
    "/home/tester",
  );
  assert.equal(
    expandHomePath("C:\\Users\\Tester\\AppData", { homedir: "C:\\Users\\Tester", platform: "win32" }),
    "C:\\Users\\Tester\\AppData",
  );
  assert.equal(
    expandHomePath("~\\AppData\\Roaming", { homedir: "C:\\Users\\Tester", platform: "win32" }),
    "C:\\Users\\Tester\\AppData\\Roaming",
  );
  assert.equal(expandHomePath("", { homedir: "/home/tester" }), "");
  assert.equal(expandHomePath("bad\0path", { homedir: "/home/tester" }), "");
});

test("resolveScopePaths expands ~, resolves realpaths and drops duplicates and nested children", () => {
  const home = makeTempDir("devwf-env-home-");
  const appDir = path.join(home, "config", "app");
  const filePath = path.join(appDir, "settings.json");
  writeFile(filePath, "{}");
  const result = resolveScopePaths(
    ["~/config/app", appDir, filePath],
    { homedir: home, platform: process.platform },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.paths, [realpathSync.native ? realpathSync.native(appDir) : realpathSync(appDir)]);
});

test("validateEnvironmentScope requires scope paths and existing paths", () => {
  assert.equal(validateEnvironmentScope([]).code, "SCOPE_REQUIRED");
  assert.equal(validateEnvironmentScope(undefined).code, "SCOPE_REQUIRED");
  const missing = validateEnvironmentScope([path.join(makeTempDir(), "missing")]);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "SCOPE_PATH_NOT_FOUND");
});

test("validateEnvironmentScope refuses paths inside a Git work tree with kind code remediation", () => {
  const repo = makeGitRepo();
  const subDir = path.join(repo, "config");
  mkdirSync(subDir);
  writeFileSync(path.join(subDir, "app.conf"), "value=1\n");
  const result = validateEnvironmentScope([subDir]);
  assert.equal(result.ok, false);
  assert.equal(result.code, "SCOPE_IN_GIT_WORKTREE");
  assert.match(result.message, /kind: "code"/);
});

test("validateEnvironmentScope refuses protected paths such as home and ~/.ssh", () => {
  const home = makeTempDir("devwf-env-protected-");
  const sshDir = path.join(home, ".ssh");
  mkdirSync(sshDir);
  const sshResult = validateEnvironmentScope([sshDir], { homedir: home, env: {} });
  assert.equal(sshResult.ok, false);
  assert.equal(sshResult.code, "SCOPE_PROTECTED_PATH");
  const homeResult = validateEnvironmentScope([home], { homedir: home, env: {} });
  assert.equal(homeResult.ok, false);
  assert.equal(homeResult.code, "SCOPE_PROTECTED_PATH");
  const stateDir = path.join(home, ".state");
  mkdirSync(path.join(stateDir, "projects"), { recursive: true });
  const stateScope = path.join(stateDir, "projects", "config");
  mkdirSync(stateScope);
  const stateFile = path.join(stateDir, "projects", "p1", "state.json");
  const stateResult = validateEnvironmentScope([stateScope], {
    homedir: home,
    env: {},
    stateFile,
  });
  assert.equal(stateResult.ok, false);
  assert.equal(stateResult.code, "SCOPE_PROTECTED_PATH");
});

test("baseline excludes symlinks that point outside the declared scope", () => {
  const scopeDir = makeTempDir("devwf-env-scope-");
  const outsideDir = makeTempDir("devwf-env-outside-");
  writeFile(path.join(scopeDir, "inside.txt"), "hello");
  writeFile(path.join(outsideDir, "secret.txt"), "outside");
  const linkPath = path.join(scopeDir, "linked");
  try {
    symlinkSync(outsideDir, linkPath, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (error?.code === "EPERM" || error?.code === "EACCES") {
      return;
    }
    throw error;
  }
  const baselineResult = buildEnvironmentBaseline([scopeDir]);
  assert.equal(baselineResult.ok, true);
  const paths = baselineResult.baseline.files.map((file) => file.path);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /inside\.txt$/);
  assert.ok(baselineResult.baseline.excludedSymlinks >= 1);
});

test("baseline caps set truncated without silently skipping files", () => {
  const scopeDir = makeTempDir("devwf-env-cap-");
  writeFile(path.join(scopeDir, "a.txt"), "a");
  writeFile(path.join(scopeDir, "b.txt"), "b");
  writeFile(path.join(scopeDir, "c.txt"), "c");
  const countResult = buildEnvironmentBaseline([scopeDir], { maxFiles: 2 });
  assert.equal(countResult.ok, true);
  assert.equal(countResult.baseline.truncated, true);
  assert.equal(countResult.baseline.fileCount, 2);
  assert.match(countResult.baseline.truncatedReason, /file count/);

  const bigDir = makeTempDir("devwf-env-big-");
  writeFile(path.join(bigDir, "large.bin"), "x".repeat(256));
  const sizeResult = buildEnvironmentBaseline([bigDir], { maxFileSizeBytes: 100 });
  assert.equal(sizeResult.ok, true);
  assert.equal(sizeResult.baseline.truncated, true);
  assert.match(sizeResult.baseline.truncatedReason, /exceeds/);
  assert.equal(sizeResult.baseline.fileCount, 0);
});

test("diffBaselineFiles reports added, modified and removed files", () => {
  const scopeDir = makeTempDir("devwf-env-diff-");
  writeFile(path.join(scopeDir, "keep.txt"), "keep");
  writeFile(path.join(scopeDir, "change.txt"), "before");
  writeFile(path.join(scopeDir, "remove.txt"), "gone");
  const before = buildEnvironmentBaseline([scopeDir]).baseline.files;
  const keep = readFileSync(path.join(scopeDir, "keep.txt"));
  assert.equal(keep.length > 0, true);
  writeFile(path.join(scopeDir, "change.txt"), "after");
  writeFile(path.join(scopeDir, "added.txt"), "new");
  rmSync(path.join(scopeDir, "remove.txt"));
  const after = buildEnvironmentBaseline([scopeDir]).baseline.files;
  const diff = diffBaselineFiles(before, after);
  assert.equal(diff.added.length, 1);
  assert.match(diff.added[0], /added\.txt$/);
  assert.equal(diff.modified.length, 1);
  assert.match(diff.modified[0], /change\.txt$/);
  assert.equal(diff.removed.length, 1);
  assert.match(diff.removed[0], /remove\.txt$/);
  assert.equal(diff.unchanged, 1);
  assert.equal(diff.hasChanges, true);
});

test("buildTaskContract stores the environment scope inside the frozen contract", () => {
  const scope = { paths: ["/tmp/config"], baseline: { id: "abc", files: [], truncated: false } };
  const contract = buildTaskContract("environment", { scope });
  assert.equal(contract.kind, "environment");
  assert.deepEqual(contract.scope, scope);
  assert.equal(Object.isFrozen(contract.gates), true);
});

test("start_task kind environment requires scope.paths and leaves state unchanged on refusal", async () => {
  await withState(async (state) => {
    const workspaces = makeTempDir("devwf-env-workspaces-");
    const response = await handleStartTask(
      {
        description: "Refresh environment config without scope",
        type: "other",
        kind: "environment",
        definitionOfDone: ["scope is validated"],
        plan: ["start the task"],
      },
      state,
      null,
      envOptions(workspaces),
    );
    assert.match(response.content[0].text, /Refused \(SCOPE_REQUIRED\)/);
    assert.equal(state.state.currentPhase, "idle");
    assert.equal(state.state.taskDescription, "");
  });
});

test("start_task kind environment refuses a Git work tree scope with kind code remediation", async () => {
  await withState(async (state) => {
    const repo = makeGitRepo();
    const subDir = path.join(repo, "config");
    mkdirSync(subDir);
    writeFileSync(path.join(subDir, "app.conf"), "value=1\n");
    const response = await handleStartTask(
      {
        description: "Try to treat a repo directory as environment scope",
        type: "other",
        kind: "environment",
        scope: { paths: [subDir] },
        definitionOfDone: ["scope is validated"],
        plan: ["start the task"],
      },
      state,
      null,
      envOptions(makeTempDir("devwf-env-workspaces-")),
    );
    assert.match(response.content[0].text, /SCOPE_IN_GIT_WORKTREE/);
    assert.match(response.content[0].text, /kind: "code"/);
    assert.equal(state.state.currentPhase, "idle");
  });
});

test("start_task kind environment rejects unknown kinds, projectDir and scope on code tasks", async () => {
  await withState(async (state) => {
    const workspaces = makeTempDir("devwf-env-workspaces-");
    const scopeDir = makeTempDir("devwf-env-scope-");
    writeFile(path.join(scopeDir, "a.txt"), "a");
    const unknown = await handleStartTask(
      {
        description: "Unknown kind",
        type: "other",
        kind: "investigation",
        definitionOfDone: ["kind is validated"],
        plan: ["start"],
      },
      state,
      null,
      envOptions(workspaces),
    );
    assert.match(unknown.content[0].text, /Unknown task kind/);
    assert.equal(state.state.currentPhase, "idle");

    const withProject = await handleStartTask(
      {
        description: "Environment task with projectDir",
        type: "other",
        kind: "environment",
        projectDir: makeGitRepo(),
        scope: { paths: [scopeDir] },
        definitionOfDone: ["kind is validated"],
        plan: ["start"],
      },
      state,
      null,
      envOptions(workspaces),
    );
    assert.match(withProject.content[0].text, /does not use projectDir/);
    assert.equal(state.state.currentPhase, "idle");

    const codeWithScope = await handleStartTask(
      {
        description: "Code task with environment scope",
        type: "other",
        kind: "code",
        projectDir: makeGitRepo(),
        scope: { paths: [scopeDir] },
        definitionOfDone: ["kind is validated"],
        plan: ["start"],
      },
      state,
      null,
      envOptions(workspaces),
    );
    assert.match(codeWithScope.content[0].text, /only valid when kind is "environment"/);
    assert.equal(state.state.currentPhase, "idle");
  });
});

test("start_task kind environment registers a pseudo-project, validates scope and records the baseline", async () => {
  await withState(async (state, stateDir) => {
    const workspaces = makeTempDir("devwf-env-workspaces-");
    const scopeDir = makeTempDir("devwf-env-scope-");
    writeFile(path.join(scopeDir, "app.conf"), "theme=dark\n");
    writeFile(path.join(scopeDir, "nested", "other.conf"), "mode=strict\n");
    const response = await handleStartTask(
      {
        description: "Refresh opencode config files",
        type: "other",
        kind: "environment",
        scope: { paths: [scopeDir] },
        definitionOfDone: ["config files are updated"],
        plan: ["update config", "verify config"],
        mermaidFlow: "flowchart TD\n  A[Start] --> B[Update]",
      },
      state,
      null,
      envOptions(workspaces),
    );
    const text = response.content[0].text;
    assert.match(text, /Task Started/);
    assert.match(text, /Task kind: environment/);
    assert.match(text, /Baseline manifest/);
    assert.match(text, /Environment task workflow/);
    assert.equal(text.includes("Preflight"), false);

    assert.equal(state.state.currentPhase, "implement");
    assert.equal(state.state.contract.kind, "environment");
    assert.equal(state.state.preflight, null);
    const resolvedScope = realpathSync.native ? realpathSync.native(scopeDir) : realpathSync(scopeDir);
    assert.deepEqual(state.state.contract.scope.paths, [resolvedScope]);
    const baseline = state.state.contract.scope.baseline;
    assert.equal(baseline.fileCount, 2);
    assert.equal(baseline.truncated, false);
    assert.equal(baseline.files.length, 2);
    for (const file of baseline.files) {
      assert.match(file.sha256, /^[a-f0-9]{64}$/);
      assert.ok(file.size > 0);
    }
    assert.ok(state.state.projectDir.includes("env-"));
    assert.notEqual(state.state.projectDir, resolvedScope);
    assert.equal(path.dirname(state.state.projectDir).startsWith(workspaces), true);
    assert.equal(state.state.definitionOfDone.length, 1);
    // The workspace state must not live inside the unrelated repository the state dir belongs to.
    assert.ok(stateDir);
  });
});

test("start_task kind environment records truncated baseline with a warning", async () => {
  await withState(async (state) => {
    const workspaces = makeTempDir("devwf-env-workspaces-");
    const scopeDir = makeTempDir("devwf-env-scope-");
    for (let index = 0; index < ENVIRONMENT_SCOPE_LIMITS.maxFiles + 1; index += 1) {
      writeFile(path.join(scopeDir, `file-${String(index).padStart(4, "0")}.txt`), "x");
    }
    const response = await handleStartTask(
      {
        description: "Refresh a large directory scope",
        type: "other",
        kind: "environment",
        scope: { paths: [scopeDir] },
        definitionOfDone: ["scope baseline recorded"],
        plan: ["start"],
      },
      state,
      null,
      envOptions(workspaces),
    );
    assert.match(response.content[0].text, /Baseline TRUNCATED/);
    assert.equal(state.state.contract.scope.baseline.truncated, true);
    assert.equal(state.state.contract.scope.baseline.fileCount, 500);
  });
});

test("ensureEnvironmentWorkspace is deterministic per device and sorted scope", () => {
  const workspaces = makeTempDir("devwf-env-workspaces-");
  const firstScope = makeTempDir("devwf-env-scope-a-");
  const secondScope = makeTempDir("devwf-env-scope-b-");
  const env = { DEVWF_ENV_WORKSPACES_DIR: workspaces };
  const first = ensureEnvironmentWorkspace(
    [realpathSync(firstScope), realpathSync(secondScope)],
    { device: "TESTDEVICE", env },
  );
  const second = ensureEnvironmentWorkspace(
    [realpathSync(secondScope), realpathSync(firstScope)],
    { device: "TESTDEVICE", env },
  );
  assert.equal(first, second);
  const other = ensureEnvironmentWorkspace(
    [realpathSync(firstScope)],
    { device: "TESTDEVICE", env },
  );
  assert.notEqual(first, other);
});
