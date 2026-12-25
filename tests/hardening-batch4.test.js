import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { WorkflowState, platformStateBaseDir } from "../workflow-state.js";
import { resolveStateRoot } from "../cli/runtime.js";
import { evaluateGovernanceGate, loadPolicies } from "../governance/engine.js";
import { handleStartTask } from "../tools/handler-modules/workflow-handlers.js";

/**
 * Batch 4 hardening regressions (ESM side): the documentation waiver versus the
 * governance gate, the CLI/MCP state-root unification, and the replaced-task
 * Zettly todo cancellation. All three frictions were observed on
 * 14 December 2026 during the closeout sweep.
 */

// ---------------------------------------------------------------------------
// Item 2: waive documentation vs the governance DOCUMENTATION_REQUIRED policy
// ---------------------------------------------------------------------------

function governanceState() {
  const policies = loadPolicies();
  return {
    taskType: "feature",
    taskDescription: "Implement new purchasing tax rule",
    governance: {
      effectiveMode: "enforce",
      repository: "programinglive/dev-workflow-mcp-server",
      policyDigest: policies.digest,
      policyVersions: {
        "architecture.cli_first": policies.policies["architecture.cli_first"].version,
        "engineering.documentation_required": policies.policies["engineering.documentation_required"].version,
      },
      cliFirstEvidence: {
        summary: "node --test tests/governance-policies.test.js -> headless service verified",
        headlessTestsPassed: true,
        repository: "programinglive/dev-workflow-mcp-server",
        revision: 0,
        policyVersion: policies.policies["architecture.cli_first"].version,
        policyDigest: policies.digest,
      },
      documentationEvidence: null,
    },
  };
}

function runDocGate(state) {
  return evaluateGovernanceGate({
    state,
    changedPaths: ["bin/cli.js"],
    docContents: {},
    currentRepo: "programinglive/dev-workflow-mcp-server",
    currentRevision: 0,
  });
}

test("a documentation waiver satisfies the governance documentation policy", () => {
  const state = governanceState();
  state.documentationWaived = true;
  state.documentationWaiverReason = "Docs ship in-repo with the change; no separate doc file applies.";
  const result = runDocGate(state);
  assert.equal(result.ok, true, JSON.stringify(result.violations));
  assert.ok(
    result.warnings.some((warning) => warning.includes("WAIVED")),
    "the waiver is recorded as a warning instead of a violation",
  );
});

test("without the waiver the same state is refused by the documentation policy", () => {
  const result = runDocGate(governanceState());
  assert.equal(result.ok, false);
  assert.ok(
    result.violations.some((violation) => violation.policyId === "engineering.documentation_required"),
    "the unwaived state still refuses",
  );
});

// ---------------------------------------------------------------------------
// Item 3: CLI/MCP state-root unification
// ---------------------------------------------------------------------------

test("platformStateBaseDir returns the platform root only when it exists", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "dwf-b4-root-"));
  const platformRoot = path.join(root, "ProgramingLive", "DevWorkflow");
  const prev = {
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
  };
  try {
    if (process.platform === "win32") {
      process.env.LOCALAPPDATA = root;
    } else {
      process.env.XDG_DATA_HOME = root;
    }
    assert.equal(platformStateBaseDir(), "", "a missing platform root is not invented");
    mkdirSync(platformRoot, { recursive: true });
    assert.equal(platformStateBaseDir(), platformRoot);
  } finally {
    process.env.LOCALAPPDATA = prev.LOCALAPPDATA;
    process.env.XDG_DATA_HOME = prev.XDG_DATA_HOME;
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveStateRoot prefers explicit env, then the state file, then a fallback", () => {
  const explicit = path.join(os.tmpdir(), "dwf-b4-explicit");
  assert.equal(resolveStateRoot({ DEVWF_STATE_ROOT: explicit }), path.resolve(explicit));

  const stateFile = path.join(os.tmpdir(), "dwf-b4-file", "workflow-state.json");
  assert.equal(
    resolveStateRoot({ DEV_WORKFLOW_STATE_FILE: stateFile }),
    path.resolve(path.join(os.tmpdir(), "dwf-b4-file")),
  );

  const fallback = resolveStateRoot({});
  assert.ok(
    fallback === path.join(process.cwd(), ".state") || /ProgramingLive[/\\]DevWorkflow$/.test(fallback),
    `unexpected fallback root: ${fallback}`,
  );
});

// ---------------------------------------------------------------------------
// Item 1: a replaced working task cancels its Zettly todo
// ---------------------------------------------------------------------------

function makeTempGitRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "b4-test-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/programinglive/dev-workflow-mcp-server.git"], { cwd: dir });
  writeFileSync(path.join(dir, "README.md"), "# Test Repo\n\nInitial documentation content for testing.\n");
  execFileSync("git", ["add", "README.md"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "chore: init"], { cwd: dir });
  return dir;
}

function recordingZettlyClient() {
  const calls = [];
  let seq = 1678;
  return {
    calls,
    async request(method, url, body) {
      calls.push({ method, url, body });
      if (method === "GET" && /^\/todos\/\d+$/.test(url)) {
        return { data: { id: Number(url.split("/").pop()), user_id: 1, title: "t", description: "", is_completed: false } };
      }
      if (method === "GET" && url === "/todos") return { data: [] };
      if (method === "GET" && url.startsWith("/todos?filter=")) return { data: [] };
      if (method === "GET" && url.startsWith("/journal/entries")) return { data: [] };
      if (method === "POST" && url === "/todos") {
        seq += 1;
        return { data: { id: seq, user_id: 1, title: String(body.title || ""), description: String(body.description || ""), is_completed: false } };
      }
      if (method === "PATCH") {
        return { data: { id: Number((/\/todos\/(\d+)/.exec(url) || [])[1] || 0) } };
      }
      if (method === "POST" && url === "/journal/entries") {
        return { data: { id: 500 + calls.length, todo_id: body.todo_id } };
      }
      return { data: [] };
    },
  };
}

test("start_task cancels the replaced task's Zettly todo instead of orphaning it", async () => {
  const textOf = (response) =>
    typeof response === "string" ? response : response?.content?.[0]?.text || JSON.stringify(response);

  const repo = makeTempGitRepo();
  const ws = new WorkflowState(path.join(repo, ".dev-workflow", "state.json"));
  ws.requireKernelMutex = false;
  await ws.load({ skipWrites: true });

  const client = recordingZettlyClient();
  const prevSync = process.env.DEVWF_ZETTLY_SYNC;
  process.env.DEVWF_ZETTLY_SYNC = "1";
  try {
    const firstArgs = {
      description: "Ship the duplicate-task regression fix",
      type: "feature",
      projectDir: repo,
      definitionOfDone: ["Done"],
      plan: ["Step 1"],
      mermaidFlow: "flowchart TD\nA-->B",
      governanceMode: "enforce",
    };
    const first = await handleStartTask(firstArgs, ws, null, { client });
    assert.match(textOf(first), /Task Started/i, textOf(first).slice(0, 250));
    assert.ok(String(ws.state.workflowTaskId || "").length > 0, "the first start_task assigned a task identity");
    // The tool layer (prepareTaskSource) owns todo creation; simulate its
    // outcome so the replacement-cancel path has a linked todo to cancel.
    ws.state.zettly = {
      ...(ws.state.zettly || {}),
      todoId: 1679,
      createAttempted: false,
      pending: false,
      lastError: "",
      lastPayloadHash: "",
    };
    const todoId1 = 1679;

    const mark = client.calls.length;
    // A DIFFERENT description while the first task is still working: this is
    // exactly the 14 December duplicate-registration shape that orphaned todo
    // #1679 and blocked the focus closure.
    const second = await handleStartTask(
      { ...firstArgs, description: "A different follow-up task" },
      ws,
      null,
      { client },
    );
    assert.match(textOf(second), /Task Started/i, textOf(second).slice(0, 250));

    const after = client.calls.slice(mark);
    const cancelReads = after.filter((c) => c.method === "GET" && c.url === `/todos/${todoId1}`);
    assert.ok(cancelReads.length >= 1, "the replaced task's todo was read for cancellation");
    const cancelPatch = after.find((c) => c.method === "PATCH" && c.url === `/todos/${todoId1}`);
    assert.ok(cancelPatch, "the replaced todo received its cancellation PATCH");
    const outcome = after.find((c) => c.method === "POST" && c.url === "/journal/entries");
    assert.ok(outcome, "the cancellation recorded an outcome journal entry");
    const archive = after.find((c) => c.method === "POST" && c.url === `/todos/${todoId1}/archive`);
    assert.ok(archive, "the replaced todo was archived so it leaves open queues");
    assert.ok(String(archive.body?.reason || "").length >= 5, "archive sends a non-empty reason");
  } finally {
    if (prevSync === undefined) delete process.env.DEVWF_ZETTLY_SYNC;
    else process.env.DEVWF_ZETTLY_SYNC = prevSync;
  }
});

test("start_task also cancels and archives a replaced task in documentation phase", async () => {
  const textOf = (response) =>
    typeof response === "string" ? response : response?.content?.[0]?.text || JSON.stringify(response);

  const repo = makeTempGitRepo();
  const ws = new WorkflowState(path.join(repo, ".dev-workflow", "state.json"));
  ws.requireKernelMutex = false;
  await ws.load({ skipWrites: true });

  const client = recordingZettlyClient();
  const prevSync = process.env.DEVWF_ZETTLY_SYNC;
  process.env.DEVWF_ZETTLY_SYNC = "1";
  try {
    const firstArgs = {
      description: "First task paused in documentation",
      type: "bugfix",
      projectDir: repo,
      definitionOfDone: ["Done"],
      plan: ["Step 1"],
      mermaidFlow: "flowchart TD\nA-->B",
      governanceMode: "enforce",
    };
    const first = await handleStartTask(firstArgs, ws, null, { client });
    assert.match(textOf(first), /Task Started/i, textOf(first).slice(0, 250));
    ws.state.currentPhase = "documentation";
    ws.state.zettly = {
      ...(ws.state.zettly || {}),
      todoId: 2147,
      createAttempted: false,
      pending: false,
      lastError: "",
      lastPayloadHash: "",
    };

    const mark = client.calls.length;
    const second = await handleStartTask(
      { ...firstArgs, description: "Next unrelated task" },
      ws,
      null,
      { client },
    );
    assert.match(textOf(second), /Task Started/i, textOf(second).slice(0, 250));

    const after = client.calls.slice(mark);
    const cancelPatch = after.find((c) => c.method === "PATCH" && c.url === "/todos/2147");
    assert.ok(cancelPatch, "documentation-phase todo received its cancellation PATCH");
    const archive = after.find((c) => c.method === "POST" && c.url === "/todos/2147/archive");
    assert.ok(archive, "documentation-phase todo was archived on replacement");
  } finally {
    if (prevSync === undefined) delete process.env.DEVWF_ZETTLY_SYNC;
    else process.env.DEVWF_ZETTLY_SYNC = prevSync;
  }
});