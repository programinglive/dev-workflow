import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

import { WorkflowState } from "../workflow-state.js";
import { handleToolCall } from "../tools/handlers.js";
import { normalizeRequestArgs } from "../utils.js";
import { parseStatusEntries } from "../git-helpers.js";
import { handleReadyCheck } from "../tools/handler-modules/status-handlers.js";
import {
  handleCommitAndPush,
  handleCompleteTask,
} from "../tools/handler-modules/commit-handlers.js";
import { handleRecordDeployment } from "../tools/handler-modules/release-handlers.js";
import { handleSetDefinitionOfDone } from "../tools/handler-modules/dod-handlers.js";
import {
  normalizeDodEntries,
  openItemsBeforeCommit,
  openDeferredItems,
  renderChecklist,
  mergeDefinitionOfDone,
} from "../tools/handler-modules/dod.js";
import { bindTaskToRepo, testUtils, withWorkflowState } from "./test-helpers.js";

const text = (response) => response.content[0].text;

/**
 * Release-deferred Definition of Done.
 *
 * A condition such as "the release tag is live in production" cannot be proven
 * before the commit that creates the tag. Requiring it in the commit gate makes
 * every shipped task deadlock: the agent must waive the item to commit, then the
 * evidence can never be attached to the item it belonged to.
 *
 * These tests pin the replacement contract: deferred items are visible, do not
 * block pre-commit gates, are proven by record_deployment, and still block
 * complete_task until that deployment exists.
 */

test("normalizeDodEntries keeps release deferrals and defaults other items to pre-commit", () => {
  const result = normalizeDodEntries([
    "build passes",
    { text: "  tag v1.2.3 is live  ", deferredUntil: "release" },
  ]);

  assert.equal(result.ok, true);
  assert.deepEqual(result.entries, [
    { text: "build passes", deferredUntil: null },
    { text: "tag v1.2.3 is live", deferredUntil: "release" },
  ]);
});

test("normalizeDodEntries rejects an unknown deferral target", () => {
  const result = normalizeDodEntries([{ text: "deploy later", deferredUntil: "someday" }]);

  assert.equal(result.ok, false);
  assert.match(result.error, /release/i);
});

test("normalizeDodEntries rejects duplicates across string and object forms", () => {
  const result = normalizeDodEntries(["build passes", { text: "Build Passes" }]);

  assert.equal(result.ok, false);
  assert.match(result.error, /duplikat/i);
});

test("openItemsBeforeCommit ignores deferred items while openDeferredItems isolates them", () => {
  const items = [
    { id: "dod-1", status: "open", revision: 0 },
    { id: "dod-2", status: "open", revision: 0, deferredUntil: "release" },
    { id: "dod-3", status: "done", revision: 0, deferredUntil: "release" },
  ];

  assert.deepEqual(openItemsBeforeCommit(items, 0).map((item) => item.id), ["dod-1"]);
  assert.deepEqual(openDeferredItems(items, 0).map((item) => item.id), ["dod-2"]);
});

test("renderChecklist marks an open deferred item as waiting for release", () => {
  const rendered = renderChecklist(
    [{ id: "dod-1", text: "tag v1.2.3 is live", status: "open", revision: 0, deferredUntil: "release" }],
    0,
  );

  assert.match(rendered, /tag v1\.2\.3 is live/);
  assert.match(rendered, /menunggu rilis/i);
});

test("set_definition_of_done stores the release deferral on new items", async () => {
  await withWorkflowState(async (state) => {
    state.state.currentPhase = "coding";

    const response = await handleSetDefinitionOfDone(
      {
        items: [
          "build passes",
          { text: "tag v1.2.3 is live", deferredUntil: "release" },
        ],
      },
      state,
    );

    assert.match(text(response), /Definition of Done/);
    assert.equal(state.state.definitionOfDone[0].deferredUntil, null);
    assert.equal(state.state.definitionOfDone[1].deferredUntil, "release");
  });
});

test("start_task stores the release deferral from an object entry", async () => {
  await withWorkflowState(async (state) => {
    const repo = path.join(path.dirname(state.stateFile), "repo");
    await mkdir(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, stdio: "ignore" });

    const response = await handleToolCall({
      request: {
        params: {
          name: "start_task",
          arguments: {
            description: "Store a release-deferred DoD entry",
            type: "feature",
            projectDir: repo,
            definitionOfDone: [
              "build passes",
              { text: "tag v1.2.3 is live", deferredUntil: "release" },
            ],
            plan: ["Write the flow", "Implement the gate"],
          },
        },
      },
      normalizeRequestArgs,
      workflowState: state,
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

    assert.match(text(response), /Task Started/);
    assert.equal(state.state.definitionOfDone[0].deferredUntil, null);
    assert.equal(state.state.definitionOfDone[1].deferredUntil, "release");
  });
});

test("mergeDefinitionOfDone keeps a release deferral recorded by either process", () => {
  const memory = [{ id: "dod-1", text: "tag is live", status: "open", revision: 0 }];
  const disk = [{ id: "dod-1", text: "tag is live", status: "open", revision: 0, deferredUntil: "release" }];

  const merged = mergeDefinitionOfDone(memory, disk);

  assert.equal(merged[0].deferredUntil, "release");
});

async function readyState() {
  const dir = await mkdtemp(path.join(tmpdir(), "dwf-deferred-ready-"));
  await writeFile(path.join(dir, "README.md"), "# project\n", "utf8");
  const state = new WorkflowState(path.join(dir, "state.json"));
  state.state.currentPhase = "ready";
  state.state.taskDescription = "release-deferred gate";
  state.state.featureFlowCreated = true;
  state.state.zettly = {
    todoId: 1,
    externalLinks: { drawing: { id: 1, url: "https://zettly.programinglive.com/draw/1" } },
  };
  state.state.bugFixed = true;
  state.state.testsCreated = true;
  state.state.testsPassed = true;
  state.state.documentationCreated = true;
  state.state.documentationType = "README";
  state.state.dodRevision = 0;
  return { state, dir };
}

function readyContext({ dir, status = " M src/a.js\n M README.md" }) {
  return {
    git: {
      getStatusOutput: async () => status,
      parseStatusEntries,
      getToplevel: async () => dir,
      getLastCommitForPath: async () => "2026-10-18T00:00:00Z",
    },
  };
}

test("ready check allows an open release-deferred item and names it in the result", async () => {
  const { state, dir } = await readyState();
  state.state.definitionOfDone = [
    { id: "dod-1", text: "tests pass", status: "done", evidence: "npm test", revision: 0 },
    {
      id: "dod-2",
      text: "tag v1.2.3 is live",
      status: "open",
      evidence: "",
      revision: 0,
      deferredUntil: "release",
    },
  ];

  const response = await handleReadyCheck(state, readyContext({ dir }));

  assert.match(text(response), /ALL CHECKS PASSED/);
  assert.match(text(response), /Deferred to release/i);
  assert.match(text(response), /dod-2/);
  assert.equal(state.state.readyCheckCompleted, true);
});

test("ready check still refuses an open pre-commit item when a deferred item is also open", async () => {
  const { state, dir } = await readyState();
  state.state.definitionOfDone = [
    {
      id: "dod-1",
      text: "tag v1.2.3 is live",
      status: "open",
      evidence: "",
      revision: 0,
      deferredUntil: "release",
    },
    { id: "dod-2", text: "build passes", status: "open", evidence: "", revision: 0 },
  ];

  const response = await handleReadyCheck(state, readyContext({ dir }));

  assert.match(text(response), /NOT READY/);
  assert.match(text(response), /dod-2/);
  assert.equal(state.state.readyCheckCompleted, false);
});

test("commit_and_push does not refuse an open release-deferred item", async () => {
  await withWorkflowState(async (state) => {
    await bindTaskToRepo(state);
    state.state.currentPhase = "coding";
    state.state.taskDescription = "release-deferred commit gate";
    state.state.definitionOfDone = [
      {
        id: "dod-1",
        text: "tag v1.2.3 is live",
        status: "open",
        evidence: "",
        revision: 0,
        deferredUntil: "release",
      },
    ];
    state.state.dodRevision = 0;

    const response = await handleCommitAndPush(
      { commitMessage: "feat: deferred gate" },
      {
        workflowState: state,
        exec: async () => ({ stdout: "" }),
        git: {
          getPrimaryBranch: async () => "main",
          getCurrentBranch: async () => "main",
          hasWorkingChanges: async () => true,
          getStatusOutput: async () => "",
          getToplevel: async () => state.state.projectDir,
        },
        utils: testUtils,
      },
    );

    assert.doesNotMatch(text(response), /Definition of Done item\(s\) are still open/);
  });
});

test("commit_and_push still refuses an open pre-commit item", async () => {
  await withWorkflowState(async (state) => {
    await bindTaskToRepo(state);
    state.state.currentPhase = "coding";
    state.state.taskDescription = "pre-commit gate";
    state.state.definitionOfDone = [
      { id: "dod-1", text: "build passes", status: "open", evidence: "", revision: 0 },
    ];
    state.state.dodRevision = 0;

    const response = await handleCommitAndPush(
      { commitMessage: "feat: blocked gate" },
      {
        workflowState: state,
        exec: async () => ({ stdout: "" }),
        git: {
          getPrimaryBranch: async () => "main",
          getCurrentBranch: async () => "main",
          hasWorkingChanges: async () => true,
          getStatusOutput: async () => "",
          getToplevel: async () => state.state.projectDir,
        },
        utils: testUtils,
      },
    );

    assert.match(text(response), /Definition of Done item\(s\) are still open/);
    assert.match(text(response), /dod-1/);
  });
});

function deploymentContext(state) {
  return {
    workflowState: state,
    exec: async (command, options = {}) => {
      const joined = [command, ...(options.arguments || [])].join(" ");
      if (joined.includes("rev-parse")) return { stdout: "b".repeat(40) };
      if (joined.includes("merge-base")) return { stdout: "" };
      return { stdout: "" };
    },
    git: {
      getHeadSha: async () => "a".repeat(40),
      getStatusOutput: async () => "",
    },
    utils: testUtils,
  };
}

test("record_deployment proves every open release-deferred item with deployment evidence", async () => {
  await withWorkflowState(async (state) => {
    await bindTaskToRepo(state);
    state.state.currentPhase = "release";
    state.state.dodRevision = 1;
    state.state.definitionOfDone = [
      { id: "dod-1", text: "tests pass", status: "done", evidence: "npm test", revision: 1 },
      {
        id: "dod-2",
        text: "tag v9.9.9 is live",
        status: "open",
        evidence: "",
        revision: 1,
        deferredUntil: "release",
      },
    ];

    const response = await handleRecordDeployment(
      {
        tag: "v9.9.9",
        pipelineId: "pipeline-999",
        sites: ["erp.example.id"],
        evidence: "login page reports v9.9.9",
      },
      deploymentContext(state),
    );

    assert.match(text(response), /Deployment recorded: v9\.9\.9/);
    assert.match(text(response), /dod-2/);
    const proven = state.state.definitionOfDone.find((item) => item.id === "dod-2");
    assert.equal(proven.status, "done");
    assert.match(proven.evidence, /v9\.9\.9/);
    assert.match(proven.evidence, /pipeline-999/);
    assert.match(proven.evidence, /erp\.example\.id/);
    assert.equal(state.state.definitionOfDone.find((item) => item.id === "dod-1").status, "done");
  });
});

test("run_full_workflow does not demand evidence for release-deferred items before commit", async () => {
  await withWorkflowState(async (state) => {
    await bindTaskToRepo(state);
    state.state.currentPhase = "coding";
    state.state.taskDescription = "release-deferred full workflow";
    state.state.taskType = "feature";
    state.state.featureFlowCreated = true;
    state.state.dodRevision = 0;
    state.state.plan = [{ id: "plan-1", text: "Implement the change", status: "open" }];
    state.state.definitionOfDone = [
      {
        id: "dod-1",
        text: "tag v1.2.3 is live",
        status: "open",
        evidence: "",
        revision: 0,
        deferredUntil: "release",
      },
    ];

    const working = { value: true };
    const response = await handleToolCall({
      request: {
        params: {
          name: "run_full_workflow",
          arguments: {
            summary: "release-deferred change",
            testCommand: "npm test",
            documentationType: "README",
            documentationSummary: "docs",
            commitMessage: "feat: release-deferred",
            releaseCommand: "npm run release",
            mermaidCode: "graph TD; A-->B;",
            featureFlowDescription: "flow",
            dodEvidence: {},
          },
        },
      },
      normalizeRequestArgs,
      workflowState: state,
      exec: async (command) => {
        if (typeof command === "string" && (command.startsWith("git commit") || command.startsWith("git push"))) {
          working.value = false;
        }
        return { stdout: "" };
      },
      git: {
        hasWorkingChanges: async () => working.value,
        hasStagedChanges: async () => false,
        hasTestChanges: async () => true,
        getStagedChanges: async () => [{ status: "M", path: "src/app.js" }],
        getCurrentBranch: async () => "main",
        getPrimaryBranch: async () => "main",
        getHeadSha: async () => "a".repeat(40),
        getRemoteBranchSha: async () => "a".repeat(40),
        getLastCommitMessage: async () => "",
        getStatusOutput: async () => "M src/app.js\nM tests/app.test.js",
        containsTestFilesInStatus: (statusOutput) => statusOutput.includes("tests/"),
        workingTreeSummary: () => ({ hasChanges: working.value, lines: [] }),
      },
      utils: testUtils,
    });

    assert.doesNotMatch(text(response), /Dibatalkan sebelum satu langkah pun berjalan/);
    assert.doesNotMatch(text(response), /dod-1: tag v1\.2\.3 is live/);
  });
});

test("complete_task refuses an unproven release-deferred item and succeeds after deployment", async () => {
  await withWorkflowState(async (state) => {
    await bindTaskToRepo(state);
    state.state.currentPhase = "ready_to_complete";
    state.state.dodRevision = 1;
    state.state.definitionOfDone = [
      {
        id: "dod-1",
        text: "tag v9.9.9 is live",
        status: "open",
        evidence: "",
        revision: 1,
        deferredUntil: "release",
      },
    ];

    const blocked = await handleCompleteTask(
      { commitMessage: "feat: release-deferred" },
      state,
      {},
    );
    assert.match(text(blocked), /Definition of Done/);
    assert.match(text(blocked), /dod-1/);

    const recorded = await handleRecordDeployment(
      {
        tag: "v9.9.9",
        pipelineId: "pipeline-999",
        sites: ["erp.example.id"],
        evidence: "login page reports v9.9.9",
      },
      deploymentContext(state),
    );
    assert.match(text(recorded), /Deployment recorded/);

    const completed = await handleCompleteTask(
      { commitMessage: "feat: release-deferred" },
      state,
      {},
    );
    assert.match(text(completed), /Task completed/);
  });
});
