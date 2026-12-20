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
import {
  TASK_KINDS,
  buildTaskContract,
  deriveGates,
  gateApplies,
  getTaskKind,
  normalizeTaskKind,
} from "../src/task-kinds.js";

test("task kinds expose code and environment", () => {
  assert.deepEqual([...TASK_KINDS], ["code", "environment"]);
});

test("deriveGates code preserves the current gate set", () => {
  assert.deepEqual(deriveGates("code"), {
    gateSetVersion: 1,
    git: true,
    tests: "required",
    docs: "required",
    release: "required",
    annotations: "required",
    bugFix: "required",
    verification: "not_applicable",
    manifest: "not_applicable",
    sensitiveScan: "not_applicable",
  });
});

test("deriveGates environment marks code-only gates not_applicable and requires verification", () => {
  assert.deepEqual(deriveGates("environment"), {
    gateSetVersion: 1,
    git: false,
    tests: "not_applicable",
    docs: "not_applicable",
    release: "not_applicable",
    annotations: "not_applicable",
    bugFix: "not_applicable",
    verification: "required",
    manifest: "required",
    sensitiveScan: "required",
  });
});

test("normalizeTaskKind defaults missing values to code and rejects unknown kinds", () => {
  assert.equal(normalizeTaskKind(undefined), "code");
  assert.equal(normalizeTaskKind(""), "code");
  assert.equal(normalizeTaskKind(" Environment "), "environment");
  assert.throws(() => normalizeTaskKind("investigation"), /Unknown task kind/);
  assert.throws(() => deriveGates("investigation"), /Unknown task kind/);
});

test("getTaskKind defaults legacy tasks without a contract to code", () => {
  assert.equal(getTaskKind({}), "code");
  assert.equal(getTaskKind({ contract: null }), "code");
  assert.equal(getTaskKind({ contract: { kind: "code" } }), "code");
  assert.equal(getTaskKind({ contract: { kind: "environment" } }), "environment");
});

test("gateApplies derives gate applicability from the kind contract", () => {
  assert.equal(gateApplies("code", "git"), true);
  assert.equal(gateApplies("code", "verification"), false);
  assert.equal(gateApplies("environment", "git"), false);
  assert.equal(gateApplies("environment", "tests"), false);
  assert.equal(gateApplies("environment", "verification"), true);
  assert.equal(gateApplies("environment", "manifest"), true);
  assert.equal(gateApplies({ contract: { kind: "environment" } }, "sensitiveScan"), true);
  assert.equal(gateApplies({}, "docs"), true);
});

test("buildTaskContract stores the kind and a copy of its derived gates", () => {
  const code = buildTaskContract();
  assert.equal(code.kind, "code");
  assert.deepEqual(code.gates, deriveGates("code"));
  const environment = buildTaskContract("environment");
  assert.equal(environment.kind, "environment");
  assert.deepEqual(environment.gates, deriveGates("environment"));
  assert.notEqual(environment.gates, deriveGates("environment"));
});

test("start_task persists a code task contract", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "task-kinds-"));
  const state = new WorkflowState(path.join(dir, "state.json"));
  await state.load();
  try {
    const repo = path.join(dir, "repo");
    await mkdir(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, stdio: "ignore" });
    const response = await handleToolCall({
      request: {
        params: {
          name: "start_task",
          arguments: {
            description: "Task kinds contract probe",
            type: "feature",
            projectDir: repo,
            definitionOfDone: ["contract is persisted"],
            plan: ["start the task"],
            mermaidFlow: "flowchart TD\n  A[Start] --> B[Done]",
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
    assert.match(response.content[0].text, /Task Started/);
    assert.equal(state.state.contract.kind, "code");
    assert.deepEqual(state.state.contract.gates, deriveGates("code"));
    assert.equal(getTaskKind(state.state), "code");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
