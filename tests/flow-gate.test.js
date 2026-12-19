import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

import { WorkflowState } from "../workflow-state.js";
import { handleToolCall } from "../tools/handlers.js";
import { normalizeRequestArgs } from "../utils.js";
import { testUtils } from "./test-helpers.js";
import { TOOL_PROFILE_ENV } from "../src/tool-profiles.js";

/**
 * A Mermaid string is not a visible flow.
 *
 * The status and reminders must distinguish a missing flow from a flow saved
 * locally whose Zettly drawing sync is still pending. Only the missing state
 * may instruct the agent to run create_feature_flow.
 */

async function withState(callback) {
  const dir = await mkdtemp(path.join(tmpdir(), "flow-gate-"));
  const state = new WorkflowState(path.join(dir, "state.json"));
  await state.load();
  try {
    const repo = path.join(dir, "repo");
    await mkdir(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, stdio: "ignore" });
    await callback(state, repo);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function call(name, args, workflowState) {
  return handleToolCall({
    request: { params: { name, arguments: args } },
    normalizeRequestArgs,
    workflowState,
    exec: async () => ({ stdout: "" }),
    git: {
      hasWorkingChanges: async () => false,
      hasStagedChanges: async () => false,
      getCurrentBranch: async () => "main",
      getPrimaryBranch: async () => "main",
      getHeadSha: async () => "a".repeat(40),
      getRemoteBranchSha: async () => "a".repeat(40),
      getLastCommitMessage: async () => "",
      getStatusOutput: async () => "",
    },
    utils: testUtils,
  });
}

async function withProfile(profile, callback) {
  const previous = process.env[TOOL_PROFILE_ENV];
  if (profile === null) delete process.env[TOOL_PROFILE_ENV];
  else process.env[TOOL_PROFILE_ENV] = profile;
  try {
    return await callback();
  } finally {
    if (previous === undefined) delete process.env[TOOL_PROFILE_ENV];
    else process.env[TOOL_PROFILE_ENV] = previous;
  }
}

test("start_task with mermaidFlow reports pending drawing sync, profile diagnostics, and no create_feature_flow run instruction", async () => {
  await withProfile("core", async () => {
    await withState(async (state, repo) => {
      const response = await call(
        "start_task",
        {
          description: "Flow gate probe",
          type: "bugfix",
          projectDir: repo,
          definitionOfDone: ["condition proven"],
          plan: ["one step"],
          mermaidFlow: "flowchart TD\n  A[Start] --> B[Done]",
        },
        state,
      );

      const text = response.content[0].text;
      assert.match(text, /Flow recorded locally \(Zettly sync disabled\)/i);
      assert.doesNotMatch(text, /FLOW SAVED LOCALLY/i);
      assert.doesNotMatch(text, /Run 'create_feature_flow' now/i);
      assert.doesNotMatch(text, /FLOW NOT YET VISIBLE IN THE MONITOR/i);
      assert.match(text, /Tool profile: core \(17 tools\)/);
      assert.match(text, /DEVWF_TOOL_PROFILE=full/);
    });
  });
});

test("start_task in full profile reports the profile without a mismatch warning", async () => {
  await withProfile("full", async () => {
    await withState(async (state, repo) => {
      const response = await call(
        "start_task",
        {
          description: "Full profile flow probe",
          type: "bugfix",
          projectDir: repo,
          definitionOfDone: ["condition proven"],
          plan: ["one step"],
          mermaidFlow: "flowchart TD\n  A[Start] --> B[Done]",
        },
        state,
      );

      const text = response.content[0].text;
      assert.match(text, /Tool profile: full \(\d+ tools\)/);
      assert.doesNotMatch(text, /PROFILE MISMATCH/);
      assert.match(text, /Flow recorded locally \(Zettly sync disabled\)/i);
    });
  });
});

test("replies remind the agent to create a flow only when the flow is missing", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate probe";
    state.state.projectDir = repo;
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const response = await call("mark_bug_fixed", { summary: "fixed" }, state);
    const text = response.content[0].text;

    assert.match(text, /FLOW NOT YET VISIBLE IN THE MONITOR/i);
    assert.match(text, /create_feature_flow/i);
  });
});

test("replies report pending drawing sync without a create_feature_flow instruction when the flow exists", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate probe";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = true;
    state.state.mermaidCode = "graph TD\n  A --> B";
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const response = await call("mark_bug_fixed", { summary: "fixed" }, state);
    const text = response.content[0].text;

    assert.match(text, /FLOW SAVED LOCALLY/i);
    assert.match(text, /Zettly drawing sync is pending or failed/i);
    assert.doesNotMatch(text, /create_feature_flow/i);
  });
});

test("get_workflow_status reports pending drawing sync without a create_feature_flow instruction", async () => {
  await withProfile("core", async () => {
    await withState(async (state, repo) => {
      state.state.currentPhase = "coding";
      state.state.taskDescription = "Flow gate probe";
      state.state.projectDir = repo;
      state.state.featureFlowCreated = true;
      state.state.mermaidCode = "graph TD\n  A --> B";
      state.state.zettly = { todoId: 900, externalLinks: {} };

      const response = await call("get_workflow_status", {}, state);
      const text = response.content[0].text;

      assert.match(text, /Feature flow: ✅ \(saved locally; Zettly drawing sync pending\)/);
      assert.doesNotMatch(text, /create_feature_flow/i);
      assert.match(text, /Tool profile: core \(17 tools\)/);
      assert.match(text, /PROFILE MISMATCH \(diagnostic only\)/);
      assert.match(text, /DEVWF_TOOL_PROFILE=full/);
    });
  });
});

test("get_workflow_status tells the agent to create a flow only when the flow is missing", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate probe";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = false;
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const response = await call("get_workflow_status", {}, state);
    const text = response.content[0].text;

    assert.match(text, /Feature flow: ❌ \(run 'create_feature_flow'\)/);
  });
});

test("get_workflow_status in full profile shows no mismatch warning", async () => {
  await withProfile("full", async () => {
    await withState(async (state, repo) => {
      state.state.currentPhase = "coding";
      state.state.taskDescription = "Flow gate probe";
      state.state.projectDir = repo;
      state.state.featureFlowCreated = true;
      state.state.mermaidCode = "graph TD\n  A --> B";
      state.state.zettly = { todoId: 900, externalLinks: {} };

      const response = await call("get_workflow_status", {}, state);
      const text = response.content[0].text;

      assert.match(text, /Tool profile: full \(\d+ tools\)/);
      assert.doesNotMatch(text, /PROFILE MISMATCH/);
    });
  });
});

test("no flow reminder is appended when the drawing is already synced", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate probe";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = true;
    state.state.zettly = {
      todoId: 900,
      externalLinks: { drawing: { id: 901, url: "https://zettly.programinglive.com/draw/901" } },
    };

    const response = await call("mark_bug_fixed", { summary: "fixed" }, state);
    const text = response.content[0].text;

    assert.doesNotMatch(text, /FLOW SAVED LOCALLY/i);
    assert.doesNotMatch(text, /FLOW NOT YET VISIBLE IN THE MONITOR/i);
  });
});

test("recorded flow without a linked drawing switches to pending-sync wording without create_feature_flow", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate probe";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = true;
    state.state.mermaidCode = "graph TD\n  A --> B";
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const response = await call("mark_bug_fixed", { summary: "fixed" }, state);
    const text = response.content[0].text;

    assert.doesNotMatch(text, /FLOW BELUM ADA DI MONITOR/i);
    assert.doesNotMatch(text, /FLOW NOT YET VISIBLE IN THE MONITOR/i);
    assert.doesNotMatch(text, /create_feature_flow/i);
    assert.match(text, /FLOW SAVED LOCALLY/i);
  });
});

test("pending-sync reminder is shown once then status keeps the pending note", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate one-shot";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = true;
    state.state.mermaidCode = "graph TD\n  A --> B";
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const first = await call("mark_bug_fixed", { summary: "fixed" }, state);
    assert.match(first.content[0].text, /FLOW SAVED LOCALLY/i);
    assert.equal(state.state.flowPendingNoticeShown, true);

    const second = await call("mark_bug_fixed", { summary: "fixed" }, state);
    assert.doesNotMatch(second.content[0].text, /FLOW SAVED LOCALLY/i);

    const status = await call("get_workflow_status", {}, state);
    assert.match(status.content[0].text, /Feature flow: ✅ \(saved locally; Zettly drawing sync pending\)/);
  });
});

test("pending-sync notice resets after the flow syncs and can show again later", async () => {
  await withState(async (state, repo) => {
    state.state.currentPhase = "coding";
    state.state.taskDescription = "Flow gate notice reset";
    state.state.projectDir = repo;
    state.state.featureFlowCreated = true;
    state.state.mermaidCode = "graph TD\n  A --> B";
    state.state.zettly = { todoId: 900, externalLinks: {} };

    const first = await call("mark_bug_fixed", { summary: "fixed" }, state);
    assert.match(first.content[0].text, /FLOW SAVED LOCALLY/i);
    assert.equal(state.state.flowPendingNoticeShown, true);

    state.state.zettly.externalLinks = { drawing: { id: 901 } };
    await call("mark_bug_fixed", { summary: "fixed" }, state);
    assert.equal(state.state.flowPendingNoticeShown, false);

    state.state.zettly.externalLinks = {};
    const third = await call("mark_bug_fixed", { summary: "fixed" }, state);
    assert.match(third.content[0].text, /FLOW SAVED LOCALLY/i);
  });
});

test("local-only flow state with Zettly disabled produces no pending warning", async () => {
  const previous = process.env.DEVWF_ZETTLY_SYNC;
  process.env.DEVWF_ZETTLY_SYNC = "0";
  try {
    await withState(async (state, repo) => {
      state.state.currentPhase = "coding";
      state.state.taskDescription = "Flow gate local only";
      state.state.projectDir = repo;
      state.state.featureFlowCreated = true;
      state.state.mermaidCode = "graph TD\n  A --> B";
      state.state.zettly = { externalLinks: {} };

      const response = await call("mark_bug_fixed", { summary: "fixed" }, state);
      const text = response.content[0].text;
      assert.doesNotMatch(text, /FLOW SAVED LOCALLY/i);
      assert.doesNotMatch(text, /create_feature_flow/i);

      const status = await call("get_workflow_status", {}, state);
      assert.match(status.content[0].text, /Feature flow: ✅ \(saved locally; Zettly sync disabled\)/);
    });
  } finally {
    process.env.DEVWF_ZETTLY_SYNC = previous;
  }
});
