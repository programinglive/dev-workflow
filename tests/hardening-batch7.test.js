import test from "node:test";
import assert from "node:assert/strict";
import { advancePlanStepsForGate, createPlan } from "../tools/handler-modules/plan.js";

/**
 * Batch 7: the plan stops going stale. Gates check off matching plan steps so
 * the monitor's "langkah berikutnya" line reflects reality (the 15 December
 * Kerja-tab friction: the card showed step 1 while the work was three gates
 * ahead).
 */

test("gate keywords check matching plan steps", () => {
  const plan = createPlan([
    "Register the task, flow, and ack",
    "Implement the release_claim guard",
    "Run the regression suite",
    "Document the deploy script",
    "Commit and push the branch",
    "Cut the release and roll it out",
  ]);
  const ws = { state: { plan } };
  assert.equal(advancePlanStepsForGate(ws, "flow"), 1);
  assert.equal(advancePlanStepsForGate(ws, "bugfix"), 1);
  assert.equal(advancePlanStepsForGate(ws, "tests"), 1);
  assert.equal(advancePlanStepsForGate(ws, "docs"), 1);
  assert.equal(advancePlanStepsForGate(ws, "commit"), 1);
  assert.equal(advancePlanStepsForGate(ws, "release"), 1);
  assert.equal(plan.filter((p) => p.status === "done").length, 6);
  assert.equal(advancePlanStepsForGate(ws, "unknown-gate"), 0);
});

test("complete checks everything remaining", () => {
  const plan = createPlan(["One", "Two step"]);
  const ws = { state: { plan } };
  assert.equal(advancePlanStepsForGate(ws, "flow"), 0);
  assert.equal(advancePlanStepsForGate(ws, "complete"), 2);
  assert.ok(plan.every((p) => p.status === "done"));
});

test("done steps are never re-marked", () => {
  const plan = createPlan(["Run the suite"]);
  const ws = { state: { plan } };
  assert.equal(advancePlanStepsForGate(ws, "tests"), 1);
  assert.equal(advancePlanStepsForGate(ws, "tests"), 0);
});