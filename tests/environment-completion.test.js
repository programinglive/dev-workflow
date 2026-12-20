import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { WorkflowState } from "../workflow-state.js";
import { handleStartTask } from "../tools/handler-modules/workflow-handlers.js";
import { handleToolCall } from "../tools/handlers.js";
import { normalizeRequestArgs } from "../utils.js";
import { buildSnapshot } from "../monitor.js";
import { buildAiChatPackMarkdown } from "../src/ai-chat-pack.js";
import { evaluateEnvironmentCompletion } from "../src/environment-completion.js";
import { createRequest, createGitMock, testUtils } from "./test-helpers.js";

const tempDirs = [];
function makeTempDir(prefix = "devwf-env-complete-") {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

test.after(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may briefly hold SQLite handles; temp dirs are disposable.
    }
  }
});

function writeFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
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

function call(state, name, args, execImpl) {
  return handleToolCall({
    request: createRequest(name, args),
    normalizeRequestArgs,
    workflowState: state,
    exec: execImpl || (async () => ({ stdout: "", stderr: "" })),
    git: createGitMock(),
    utils: testUtils,
  });
}

async function withEnvironmentTask(fn, { extraFiles = 0 } = {}) {
  const dir = makeTempDir("devwf-env-complete-state-");
  const state = new WorkflowState(path.join(dir, "state.json"));
  await state.load();
  const workspaces = makeTempDir("devwf-env-complete-workspaces-");
  const scopeDir = makeTempDir("devwf-env-complete-scope-");
  writeFile(path.join(scopeDir, "app.conf"), "mode=before\n");
  for (let index = 0; index < extraFiles; index += 1) {
    writeFile(path.join(scopeDir, `extra-${String(index).padStart(4, "0")}.txt`), "x");
  }
  const startResponse = await handleStartTask(
    {
      description: "Apply and verify environment config change",
      type: "other",
      kind: "environment",
      scope: { paths: [scopeDir] },
      definitionOfDone: ["config reflects the verified value"],
      plan: ["update config", "verify config"],
      mermaidFlow: "flowchart TD\n  A[Start] --> B[Complete]",
    },
    state,
    null,
    envOptions(workspaces),
  );
  try {
    assert.match(startResponse.content[0].text, /Task Started/);
    await fn({ state, scopeDir, workspaces, stateDir: dir });
  } finally {
    try {
      state.db?.close?.();
      state.store?.db?.close?.();
    } catch {
      // ignore
    }
  }
}

test("complete_task for environment tasks diffs the manifest, scans secrets, stores no file contents, and sets release not_applicable", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    writeFile(path.join(scopeDir, "app.conf"), "mode=CONTENT_MARKER_SHOULD_NOT_BE_STORED\n");
    writeFile(path.join(scopeDir, "new.conf"), "added=true\n");
    const verify = await call(state, "run_tests", { testCommand: "verify" }, async () => ({
      stdout: "ok",
      stderr: "",
    }));
    assert.match(verify.content[0].text, /Verification captured: ver-1/);
    await call(state, "mark_dod_item", { id: "dod-1", evidence: "ver-1: config value verified" });
    const response = await call(state, "complete_task", {
      commitMessage: "chore(env): refresh configuration files",
    });
    const text = response.content[0].text;
    assert.match(text, /Task completed!/);
    assert.match(text, /Environment task completed \(release gate: not_applicable\)/);
    assert.match(text, /Scope manifest diff: 1 added · 1 modified · 0 removed/);
    assert.match(text, /Verification: ver-1/);
    assert.match(text, /Secret scan: clean/);

    assert.equal(state.state.currentPhase, "idle");
    const historyEntry = state.state.history[state.state.history.length - 1];
    assert.equal(historyEntry.kind, "environment");
    assert.equal(historyEntry.releaseGate, "not_applicable");
    assert.equal(historyEntry.environment.baselineId.length > 0, true);
    assert.equal(historyEntry.environment.diff.added.length, 1);
    assert.match(historyEntry.environment.diff.added[0], /new\.conf$/);
    assert.equal(historyEntry.environment.diff.modified.length, 1);
    assert.match(historyEntry.environment.diff.modified[0], /app\.conf$/);
    assert.deepEqual(historyEntry.environment.verificationIds, ["ver-1"]);
    assert.equal(historyEntry.environment.sensitiveScan.ok, true);
    const historyText = JSON.stringify(state.state.history);
    assert.equal(historyText.includes("CONTENT_MARKER_SHOULD_NOT_BE_STORED"), false);
  });
});

test("complete_task refuses environment tasks without a passing server-captured verification", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    writeFile(path.join(scopeDir, "app.conf"), "mode=after\n");
    await call(state, "mark_dod_item", { id: "dod-1", evidence: "config changed and checked" });
    const noVerification = await call(state, "complete_task", {
      commitMessage: "chore(env): refresh configuration",
    });
    assert.match(noVerification.content[0].text, /ENV_VERIFICATION_REQUIRED/);
    assert.notEqual(state.state.currentPhase, "idle");

    await call(state, "run_tests", { testCommand: "failing-command" }, async () => {
      const error = new Error("failed");
      error.code = 1;
      error.stdout = "";
      error.stderr = "boom";
      throw error;
    });
    const failedOnly = await call(state, "complete_task", {
      commitMessage: "chore(env): refresh configuration",
    });
    assert.match(failedOnly.content[0].text, /ENV_VERIFICATION_REQUIRED/);
    assert.notEqual(state.state.currentPhase, "idle");
  });
});

test("complete_task refuses environment tasks with a truncated baseline until the scope is narrowed", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    writeFile(path.join(scopeDir, "app.conf"), "mode=after\n");
    state.state.contract.scope.baseline.truncated = true;
    state.state.contract.scope.baseline.truncatedReason = "file count exceeds 500";
    await state.save();
    await call(state, "run_tests", { testCommand: "verify" }, async () => ({ stdout: "ok", stderr: "" }));
    await call(state, "mark_dod_item", { id: "dod-1", evidence: "ver-1: config verified" });
    const response = await call(state, "complete_task", {
      commitMessage: "chore(env): refresh configuration",
    });
    assert.match(response.content[0].text, /ENV_SCOPE_TRUNCATED/);
    assert.match(response.content[0].text, /narrow/i);
    assert.notEqual(state.state.currentPhase, "idle");
  });
});

test("complete_task refuses an unchanged scope without noChangeReason and accepts an explicit reason", async () => {
  await withEnvironmentTask(async ({ state }) => {
    await call(state, "run_tests", { testCommand: "inspect-only" }, async () => ({
      stdout: "inspected",
      stderr: "",
    }));
    await call(state, "mark_dod_item", { id: "dod-1", evidence: "ver-1: inspected config state" });
    const refused = await call(state, "complete_task", {
      commitMessage: "chore(env): inspect configuration only",
    });
    assert.match(refused.content[0].text, /ENV_NO_CHANGE_REASON_REQUIRED/);
    assert.notEqual(state.state.currentPhase, "idle");

    const accepted = await call(state, "complete_task", {
      commitMessage: "chore(env): inspect configuration only",
      noChangeReason: "Inspection confirmed no configuration file needed changes.",
    });
    const text = accepted.content[0].text;
    assert.match(text, /Task completed!/);
    assert.match(text, /No-change reason: Inspection confirmed no configuration file needed changes\./);
    const historyEntry = state.state.history[state.state.history.length - 1];
    assert.equal(historyEntry.environment.diff.changedCount, 0);
    assert.match(historyEntry.environment.noChangeReason, /Inspection confirmed/);
  });
});

test("complete_task blocks sensitive content in changed files without echoing the secret", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    const fakeToken = `ghp_${"A".repeat(36)}`;
    writeFile(path.join(scopeDir, "app.conf"), `token=${fakeToken}\n`);
    await call(state, "run_tests", { testCommand: "verify" }, async () => ({ stdout: "ok", stderr: "" }));
    await call(state, "mark_dod_item", { id: "dod-1", evidence: "ver-1: config verified" });
    const response = await call(state, "complete_task", {
      commitMessage: "chore(env): refresh configuration",
    });
    const text = response.content[0].text;
    assert.match(text, /ENV_SENSITIVE_CONTENT/);
    assert.match(text, /app\.conf/);
    assert.equal(text.includes(fakeToken), false);
    assert.notEqual(state.state.currentPhase, "idle");
  });
});

test("evaluateEnvironmentCompletion reports the environment summary once the change and verification are present", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    writeFile(path.join(scopeDir, "app.conf"), "mode=updated\n");
    await call(state, "run_tests", { testCommand: "verify" }, async () => ({
      stdout: "verified",
      stderr: "",
    }));
    const result = evaluateEnvironmentCompletion(state.state, {});
    assert.equal(result.ok, true);
    assert.equal(result.releaseGate, "not_applicable");
    assert.equal(result.diff.modified.length, 1);
    assert.equal(result.diff.added.length, 0);
    assert.equal(result.diff.removed.length, 0);
    assert.deepEqual(result.verificationIds, ["ver-1"]);
  });
});

test("monitor snapshot and chat pack include task kind and the environment scope summary", async () => {
  await withEnvironmentTask(async ({ state }) => {
    const snapshot = buildSnapshot({ state: state.state, sessionKey: "ses_env" });
    assert.equal(snapshot.taskKind, "environment");
    const markdown = buildAiChatPackMarkdown({
      taskState: state.state,
      entry: {
        taskDescription: "Apply and verify environment config change",
        taskType: "other",
        kind: "environment",
        commitMessage: "chore(env): refresh config",
        environment: {
          releaseGate: "not_applicable",
          scopePaths: state.state.contract.scope.paths,
          baselineId: state.state.contract.scope.baseline.id,
          baselineFileCount: 1,
          diff: { added: [], modified: [path.join(state.state.contract.scope.paths[0], "app.conf")], removed: [], unchanged: 0 },
          verificationIds: ["ver-1"],
          sensitiveScan: { ok: true, scannedFiles: 1, findings: 0 },
        },
      },
      changedFiles: [path.join(state.state.contract.scope.paths[0], "app.conf")],
    });
    assert.match(markdown, /- \*\*Kind:\*\* `environment`/);
    assert.match(markdown, /Environment Scope Summary/);
    assert.match(markdown, /Release gate:\*\* not_applicable/);
    assert.match(markdown, /Verification:\*\* ver-1/);
  });
});
