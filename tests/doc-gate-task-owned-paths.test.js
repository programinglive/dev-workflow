/**
 * Guard: the documentation gate must reason about task-owned paths, not every
 * commit that happened after the task started.
 *
 * Regression for 2026-12-11: a clean task reported nine unrelated HR source
 * files because loadDocGateInputs called getCommittedFilesSince(taskStartedAt)
 * and merged every commit on the shared branch into changedPaths.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { loadDocGateInputs, taskOwnedGovernanceInput } from "../tools/handler-modules/shared.js";
import { evaluateDocGate } from "../tools/handler-modules/docs.js";
import { parseStatusEntries } from "../git-helpers.js";

async function makeRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), "dwf-doc-gate-"));
  await writeFile(path.join(dir, "README.md"), "# project\n", "utf8");
  return dir;
}

function state(overrides = {}) {
  return {
    state: {
      taskStartedAt: "2026-12-11T00:00:00.000Z",
      taskCommittedPaths: [],
      dirtyAtStart: [],
      documentationFiles: [],
      ...overrides,
    },
  };
}

function git({ dir, status = "", committed = [], head = [], headSha = "a".repeat(40) }) {
  return {
    getStatusOutput: async () => status,
    parseStatusEntries,
    getCommittedFilesSince: async () => committed,
    getHeadChangedFiles: async () => head,
    getHeadSha: async () => headSha,
    getToplevel: async () => dir,
    getLastCommitForPath: async () => "2026-12-11T00:00:00.000Z",
  };
}

async function gateFor(workflowState, gitMock) {
  const inputs = await loadDocGateInputs({ workflowState, git: gitMock });
  return {
    inputs,
    gate: evaluateDocGate({
      changedPaths: inputs.changedPaths,
      dirtyAtStart: inputs.dirtyAtStart,
      declaredFiles: inputs.declaredFiles,
      hasDocumentation: inputs.hasDocumentation,
    }),
  };
}

test("unrelated commits and head files are ignored when the task committed nothing", async () => {
  const dir = await makeRepo();
  try {
    const unrelated = "src/app/hr/employee/requests/page.tsx";
    const { inputs, gate } = await gateFor(
      state(),
      git({ dir, committed: [unrelated], head: [unrelated], headSha: "b".repeat(40) }),
    );

    assert.deepEqual(inputs.changedPaths, []);
    assert.equal(gate.status, "ok");
    assert.deepEqual(gate.sourceChanged, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("task-owned source without documentation still fails", async () => {
  const dir = await makeRepo();
  try {
    const { gate } = await gateFor(
      state({ taskCommittedPaths: ["src/app/login/page.tsx"] }),
      git({ dir }),
    );

    assert.equal(gate.status, "needs-docs");
    assert.deepEqual(gate.sourceChanged, ["src/app/login/page.tsx"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("task-owned source with a task-owned README passes", async () => {
  const dir = await makeRepo();
  try {
    const { gate } = await gateFor(
      state({ taskCommittedPaths: ["src/app/login/page.tsx", "README.md"] }),
      git({ dir }),
    );

    assert.equal(gate.status, "ok");
    assert.deepEqual(gate.sourceChanged, ["src/app/login/page.tsx"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("dirty files present before the task are ignored", async () => {
  const dir = await makeRepo();
  try {
    const { gate } = await gateFor(
      state({ dirtyAtStart: [{ path: "src/app/hr/employee/requests/page.tsx" }] }),
      git({ dir, status: " M src/app/hr/employee/requests/page.tsx" }),
    );

    assert.equal(gate.status, "ok");
    assert.deepEqual(gate.sourceChanged, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("governance input excludes foreign dirty paths and keeps task-owned paths", () => {
  const gov = taskOwnedGovernanceInput(
    {
      dirtyAtStart: [{ path: "src/app/hr/employee/requests/page.tsx" }],
      taskCommittedPaths: ["src/app/login/page.tsx"],
      documentationFiles: ["README.md"],
    },
    {
      changedPaths: [
        "src/app/hr/employee/requests/page.tsx",
        "src/app/login/page.tsx",
        "README.md",
      ],
      docContents: {},
    },
  );

  assert.deepEqual(gov.changedPaths.sort(), ["README.md", "src/app/login/page.tsx"].sort());
});

test("governance input keeps committed docs but drops unrelated committed source", () => {
  const gov = taskOwnedGovernanceInput(
    {
      dirtyAtStart: [],
      taskCommittedPaths: ["src/app/login/page.tsx"],
      documentationFiles: [],
    },
    { changedPaths: ["src/app/login/page.tsx"], docContents: {} },
    {
      changedPaths: ["src/app/hr/employee/requests/page.tsx", "README.md"],
      docContents: { "README.md": "# docs\n" },
    },
  );

  assert.deepEqual(gov.changedPaths.sort(), ["README.md", "src/app/login/page.tsx"].sort());
  assert.equal(gov.docContents["README.md"], "# docs\n");
});

test("head fallback is used only when HEAD is the task's last commit", async () => {
  const dir = await makeRepo();
  const headSha = "a".repeat(40);
  try {
    const matching = await gateFor(
      state({ lastCommitSha: headSha }),
      git({ dir, head: ["README.md"], headSha }),
    );
    assert.ok(matching.inputs.changedPaths.includes("README.md"));

    const moved = await gateFor(
      state({ lastCommitSha: headSha }),
      git({ dir, head: ["src/unrelated.js"], headSha: "b".repeat(40) }),
    );
    assert.deepEqual(moved.inputs.changedPaths, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
