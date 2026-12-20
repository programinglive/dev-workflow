import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { WorkflowState } from "../workflow-state.js";
import { handleStartTask } from "../tools/handler-modules/workflow-handlers.js";
import { handleToolCall } from "../tools/handlers.js";
import { normalizeRequestArgs } from "../utils.js";
import { getAllToolDefinitions } from "../tools/definitions.js";
import { createRequest, createGitMock, testUtils } from "./test-helpers.js";

const tempDirs = [];
function makeTempDir(prefix = "devwf-env-ver-") {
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

async function withEnvironmentTask(fn) {
  const dir = makeTempDir("devwf-env-ver-state-");
  const state = new WorkflowState(path.join(dir, "state.json"));
  await state.load();
  const workspaces = makeTempDir("devwf-env-ver-workspaces-");
  const scopeDir = makeTempDir("devwf-env-ver-scope-");
  writeFile(path.join(scopeDir, "app.conf"), "mode=before\n");
  const startResponse = await handleStartTask(
    {
      description: "Verify environment configuration change",
      type: "other",
      kind: "environment",
      scope: { paths: [scopeDir] },
      definitionOfDone: ["config reflects the expected value"],
      plan: ["update config", "verify config"],
      mermaidFlow: "flowchart TD\n  A[Start] --> B[Verify]",
    },
    state,
    null,
    envOptions(workspaces),
  );
  try {
    assert.match(startResponse.content[0].text, /Task Started/);
    await fn({ state, scopeDir, workspaces });
  } finally {
    try {
      state.db?.close?.();
      state.store?.db?.close?.();
    } catch {
      // ignore
    }
  }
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

test("run_tests schema requires only testCommand so environment tasks can omit passed", () => {
  const runTests = getAllToolDefinitions().find((tool) => tool.name === "run_tests");
  assert.ok(runTests);
  assert.deepEqual(runTests.inputSchema.required, ["testCommand"]);
  assert.ok(runTests.inputSchema.properties.cwd);
  assert.match(runTests.inputSchema.properties.passed.description, /derives pass\/fail from the real exit code/i);
});

test("environment run_tests executes the command server-side and records captured output", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    const calls = [];
    const response = await call(
      state,
      "run_tests",
      { testCommand: "echo verified", passed: false },
      async (command, options) => {
        calls.push({ command, options });
        return { stdout: "verified output\n", stderr: "" };
      },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "echo verified");
    assert.equal(calls[0].options.cwd, state.state.contract.scope.paths[0]);
    const text = response.content[0].text;
    assert.match(text, /Verification captured: ver-1 · exit code 0/);
    assert.match(text, /verified output/);

    assert.equal(state.state.currentPhase, "verify");
    assert.equal(state.state.verification.length, 1);
    const entry = state.state.verification[0];
    assert.equal(entry.kind, "command_output");
    assert.equal(entry.command, "echo verified");
    assert.equal(entry.exitCode, 0);
    assert.equal(entry.passed, true);
    assert.equal(entry.output.trim(), "verified output");
    assert.match(entry.outputSha256, /^[a-f0-9]{64}$/);
    assert.equal(entry.cwd, state.state.contract.scope.paths[0]);
    assert.equal(entry.outputTruncated, false);
    assert.ok(scopeDir);
  });
});

test("environment run_tests records a failed execution from the real exit code, not the passed argument", async () => {
  await withEnvironmentTask(async ({ state }) => {
    const response = await call(
      state,
      "run_tests",
      { testCommand: "bad-command", passed: true },
      async () => {
        const error = new Error("Command failed");
        error.code = 3;
        error.stdout = "partial out";
        error.stderr = "failure detail";
        throw error;
      },
    );
    const text = response.content[0].text;
    assert.match(text, /Verification failed: ver-1 exited with code 3/);
    assert.equal(state.state.currentPhase, "implement");
    const entry = state.state.verification[0];
    assert.equal(entry.passed, false);
    assert.equal(entry.exitCode, 3);
    assert.match(entry.output, /partial out/);
    assert.match(entry.output, /failure detail/);
  });
});

test("environment run_tests rejects a cwd outside the declared scope", async () => {
  await withEnvironmentTask(async ({ state }) => {
    const outside = makeTempDir("devwf-env-ver-outside-");
    let called = false;
    const response = await call(
      state,
      "run_tests",
      { testCommand: "echo nope", cwd: outside },
      async () => {
        called = true;
        return { stdout: "", stderr: "" };
      },
    );
    assert.match(response.content[0].text, /VERIFY_CWD_OUTSIDE_SCOPE/);
    assert.equal(called, false);
    assert.equal(state.state.verification, undefined);
  });
});

test("environment run_tests accepts an explicit cwd inside the declared scope", async () => {
  await withEnvironmentTask(async ({ state, scopeDir }) => {
    const nested = path.join(scopeDir, "nested");
    mkdirSync(nested);
    let seenCwd = "";
    const response = await call(
      state,
      "run_tests",
      { testCommand: "cat app.conf", cwd: nested },
      async (_command, options) => {
        seenCwd = options.cwd;
        return { stdout: "mode=before", stderr: "" };
      },
    );
    assert.match(response.content[0].text, /Verification captured/);
    assert.ok(seenCwd.endsWith("nested"));
  });
});

test("code-only lifecycle tools return not_applicable for environment tasks without mutating state", async () => {
  await withEnvironmentTask(async ({ state }) => {
    const before = JSON.stringify(state.state);
    const cases = [
      ["mark_bug_fixed", { summary: "implemented" }],
      ["create_tests", {}],
      ["create_documentation", { documentationType: "README", summary: "docs" }],
      ["check_ready_to_commit", {}],
      ["commit_and_push", { commitMessage: "chore: should not apply" }],
      ["perform_release", { releaseCommand: "npm run release" }],
      ["skip_tests", { reason: "not needed" }],
      ["skip_release", { reason: "not needed" }],
    ];
    for (const [toolName, args] of cases) {
      const response = await call(state, toolName, args);
      const text = response.content[0].text;
      assert.match(text, /not_applicable/, `${toolName} should reply not_applicable`);
      assert.match(text, /No state was changed/, `${toolName} should say state was unchanged`);
      assert.equal(response.isError, undefined, `${toolName} not_applicable is informational`);
    }
    assert.equal(JSON.stringify(state.state), before);
  });
});

test("environment status reports kind, scope, verification and not_applicable gates", async () => {
  await withEnvironmentTask(async ({ state }) => {
    await call(state, "run_tests", { testCommand: "verify-config" }, async () => ({
      stdout: "all good",
      stderr: "",
    }));
    const response = await call(state, "get_workflow_status", {});
    const text = response.content[0].text;
    assert.match(text, /Task kind: environment/);
    assert.match(text, /Scope paths: 1 · baseline 1 file\(s\)/);
    assert.match(text, /Verification: 1\/1 passed/);
    assert.match(text, /Commit, test, documentation and release gates: not_applicable/);
    assert.match(text, /Next step: Verification captured/);
    assert.match(text, /complete_task/);
  });
});
