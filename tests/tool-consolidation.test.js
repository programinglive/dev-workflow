import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleToolCall } from "../tools/handlers.js";
import { getAllToolDefinitions, getToolList } from "../tools/definitions.js";
import { DEPRECATED_TOOL_ALIASES, REMOVED_TOOL_NAMES } from "../src/tool-consolidation.js";
import {
  createGitMock,
  createRequest,
  testUtils,
  withWorkflowState,
} from "./test-helpers.js";

function call(name, args, workflowState) {
  return handleToolCall({
    request: createRequest(name, args),
    normalizeRequestArgs: (value) => ({ args: value, error: null }),
    workflowState,
    git: createGitMock(),
    utils: testUtils,
    // No live integration: every focus or Sentry call must fail locally, so the
    // suite never writes to a real planning service.
    zettlyOptions: {
      enabled: false,
      client: {
        request: async () => {
          throw new Error("zettly disabled in tests");
        },
      },
    },
    integrationOptions: {
      zettly: {
        request: async () => {
          throw new Error("zettly disabled in tests");
        },
      },
      env: {},
    },
  });
}

function withoutDeprecationNote(text) {
  return String(text)
    .split("\n")
    .filter((line) => !/is deprecated and will be removed/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Run one tool on a fresh state and capture the reply plus the state fields the
 * caller cares about. Two runs against separate temporary states are directly
 * comparable, which is how a deprecated name is proven to behave like its
 * replacement.
 */
async function capture(name, args, setup, pick) {
  let captured;
  await withWorkflowState(async (workflowState) => {
    if (setup) setup(workflowState);
    await workflowState.save();
    const response = await call(name, args, workflowState);
    captured = {
      text: withoutDeprecationNote(response.content[0].text),
      state: pick ? pick(workflowState.state) : null,
    };
  });
  return captured;
}

const CANDIDATES = [
  {
    label: "waive tests",
    oldName: "skip_tests",
    newArgs: { gate: "tests", reason: "manual QA covers the change" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "coding";
      workflowState.state.bugFixed = true;
    },
    pick: (state) => ({
      phase: state.currentPhase,
      skipped: state.testsSkipped,
      reason: state.testsSkippedReason,
    }),
  },
  {
    label: "waive release",
    oldName: "skip_release",
    newArgs: { gate: "release", reason: "no release is required for a docs-only task" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "release";
      workflowState.state.readyCheckCompleted = true;
      workflowState.state.commitAndPushCompleted = true;
    },
    pick: (state) => ({
      skipped: state.releaseSkipped,
      reason: state.releaseSkippedReason,
      phase: state.currentPhase,
    }),
  },
  {
    label: "waive documentation",
    oldName: "waive_documentation",
    newArgs: { gate: "documentation", reason: "the change alters no documented behaviour" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "documentation";
      workflowState.state.testsPassed = true;
    },
    pick: (state) => ({ waived: state.documentationWaived, reason: state.documentationWaiverReason }),
  },
  {
    label: "waive dod item",
    oldName: "waive_dod_item",
    newArgs: { gate: "dod", id: "dod-1", reason: "the condition does not apply to this task at all" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "coding";
      workflowState.state.definitionOfDone = [{ id: "dod-1", text: "condition", status: "open" }];
      workflowState.state.dodRevision = 0;
    },
    pick: (state) => ({ status: state.definitionOfDone[0].status, reason: state.definitionOfDone[0].waivedReason }),
  },
  {
    label: "plan set",
    oldName: "set_plan",
    newArgs: { action: "set", steps: ["one", "two"] },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "coding";
    },
    pick: (state) => (state.plan || []).map((step) => step.text),
  },
  {
    label: "plan mark",
    oldName: "mark_plan_step",
    newArgs: { action: "mark", id: "plan-1" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "coding";
      workflowState.state.plan = [{ id: "plan-1", text: "one", status: "open" }];
    },
    pick: (state) => state.plan[0].status,
  },
  {
    label: "history view",
    oldName: "view_history",
    newArgs: { view: "history", limit: 5 },
    setup: (workflowState) => {
      workflowState.state.history = [{ taskDescription: "first", completedAt: "2026-01-01T00:00:00.000Z" }];
    },
  },
  {
    label: "history next steps",
    oldName: "next_steps",
    newArgs: { view: "next_steps" },
    setup: (workflowState) => {
      workflowState.state.history = [
        { taskDescription: "first", nextSteps: ["follow up"], completedAt: "2026-01-01T00:00:00.000Z" },
      ];
    },
  },
  {
    label: "history summary",
    oldName: "project_summary",
    newArgs: { view: "summary" },
    setup: (workflowState) => {
      workflowState.state.history = [{ taskDescription: "first", completedAt: "2026-01-01T00:00:00.000Z" }];
    },
  },
  {
    label: "build status",
    oldName: "report_build_status",
    newArgs: { action: "status", status: "building", target: "npm run build" },
    setup: (workflowState) => {
      workflowState.state.currentPhase = "coding";
    },
    pick: (state) => ({ target: state.activeBuild?.target, status: state.activeBuild?.status }),
  },
  {
    label: "build report",
    oldName: "build_report",
    newArgs: { action: "report", project: "demo-app" },
  },
  {
    label: "build estimate",
    oldName: "build_estimate",
    newArgs: { action: "estimate", project: "demo-app" },
  },
  {
    label: "focus list",
    oldName: "get_current_focus",
    newArgs: { action: "list" },
  },
  {
    label: "focus set",
    oldName: "set_focus",
    newArgs: { action: "set", title: "Release work" },
  },
  {
    label: "focus link",
    oldName: "link_task_to_focus",
    newArgs: { action: "link", focusId: 7 },
  },
  {
    label: "focus complete",
    oldName: "complete_focus",
    newArgs: { action: "complete", focusId: 7, evidence: "all linked work finished" },
  },
];

for (const candidate of CANDIDATES) {
  test(`${candidate.label}: '${candidate.oldName}' matches its replacement`, async () => {
    const alias = DEPRECATED_TOOL_ALIASES[candidate.oldName];
    assert.ok(alias, `${candidate.oldName} must be a deprecated alias`);
    const oldArgs = { ...candidate.newArgs };
    delete oldArgs[alias.field];

    const oldRun = await capture(candidate.oldName, oldArgs, candidate.setup, candidate.pick);
    const newRun = await capture(alias.tool, candidate.newArgs, candidate.setup, candidate.pick);

    assert.equal(newRun.text, oldRun.text, "replacement and alias must return the same message");
    assert.deepEqual(newRun.state, oldRun.state, "replacement and alias must leave the same state");
  });
}

test("deprecated names stay callable and say how to migrate", async () => {
  await withWorkflowState(async (workflowState) => {
    workflowState.state.currentPhase = "coding";
    await workflowState.save();
    const response = await call("set_plan", { steps: ["one"] }, workflowState);
    const text = response.content[0].text;
    assert.match(text, /'set_plan' is deprecated and will be removed/);
    assert.match(text, /Use 'plan' with \{ action: 'set' \}/);
  });
});

test("an alias of a JSON-returning tool keeps the payload parseable", async () => {
  await withWorkflowState(async (workflowState) => {
    const response = await call("get_current_focus", {}, workflowState);
    const payload = JSON.parse(response.content[0].text);
    assert.equal(typeof payload, "object");
    assert.match(response.content.at(-1).text, /'get_current_focus' is deprecated/);
  });
});

test("replacement and alias reject for the same reason", async () => {
  const oldRun = await capture("skip_tests", { reason: "x" }, (workflowState) => {
    workflowState.state.currentPhase = "coding";
  });
  const newRun = await capture("waive", { gate: "tests", reason: "x" }, (workflowState) => {
    workflowState.state.currentPhase = "coding";
  });
  assert.match(oldRun.text, /mark your feature\/bug as fixed first/);
  assert.equal(newRun.text, oldRun.text);
});

test("tools/list hides removed names and exposes the five replacements", () => {
  const names = new Set(getToolList().map((tool) => tool.name));
  for (const removed of REMOVED_TOOL_NAMES) {
    assert.equal(names.has(removed), false, `${removed} must not be listed`);
  }
  for (const replacement of ["waive", "focus", "build", "plan", "history"]) {
    assert.equal(names.has(replacement), true, `${replacement} must be listed`);
  }
});

test("the registered catalog is mirrored in the checked-in web catalog", () => {
  const generated = readFileSync(new URL("../web/lib/catalog.generated.ts", import.meta.url), "utf8");
  const catalog = JSON.parse(generated.slice(generated.indexOf("{"), generated.lastIndexOf("}") + 1));
  assert.equal(catalog.mcpToolCount, getAllToolDefinitions().length);
});
