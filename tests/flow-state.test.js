import test from "node:test";
import assert from "node:assert/strict";
import {
  FLOW_STATE,
  flowReminder,
  flowStatusNote,
  getFlowState,
  isJsonPayload,
  shouldAppendReminder,
} from "../src/flow-state.js";

test("missing flow state instructs create_feature_flow", () => {
  const state = getFlowState({ featureFlowCreated: false });
  assert.equal(state, FLOW_STATE.MISSING);
  assert.match(flowReminder(state), /create_feature_flow/);
  assert.match(flowStatusNote(state), /create_feature_flow/);
});

test("flow saved locally with a pending drawing reports pending sync without a create_feature_flow instruction", () => {
  const state = getFlowState({ featureFlowCreated: true });
  assert.equal(state, FLOW_STATE.LOCAL_PENDING_SYNC);
  assert.match(flowReminder(state), /FLOW SAVED LOCALLY/i);
  assert.match(flowReminder(state), /Zettly drawing sync is pending or failed/i);
  assert.doesNotMatch(flowReminder(state), /create_feature_flow/i);
  assert.match(flowStatusNote(state), /saved locally; Zettly drawing sync pending/i);
  assert.doesNotMatch(flowStatusNote(state), /create_feature_flow/i);
});

test("local-only flow state when Zettly sync is disabled has no warning", () => {
  const state = getFlowState({ featureFlowCreated: true }, { zettlyEnabled: false });
  assert.equal(state, FLOW_STATE.LOCAL_ONLY);
  assert.equal(flowReminder(state), null);
  assert.match(flowStatusNote(state), /saved locally; Zettly sync disabled/i);
});

test("synced flow produces no reminder and no status note", () => {
  const state = getFlowState({
    featureFlowCreated: true,
    zettly: { externalLinks: { drawing: { id: 901 } } },
  });
  assert.equal(state, FLOW_STATE.SYNCED);
  assert.equal(flowReminder(state), null);
  assert.equal(flowStatusNote(state), "");
});

test("getFlowState tolerates old or partial task state shapes", () => {
  assert.equal(getFlowState({}), FLOW_STATE.MISSING);
  assert.equal(getFlowState({ featureFlowCreated: true, zettly: null }), FLOW_STATE.LOCAL_PENDING_SYNC);
  assert.equal(getFlowState({ featureFlowCreated: true }, { zettlyEnabled: false }), FLOW_STATE.LOCAL_ONLY);
});

test("a present drawing id wins over a disabled Zettly flag", () => {
  const state = getFlowState(
    { featureFlowCreated: true, zettly: { externalLinks: { drawing: { id: 901 } } } },
    { zettlyEnabled: false },
  );
  assert.equal(state, FLOW_STATE.SYNCED);
  assert.equal(flowReminder(state), null);
});

test("isJsonPayload detects JSON objects and arrays and rejects plain or malformed text", () => {
  assert.equal(isJsonPayload('{"a":1}'), true);
  assert.equal(isJsonPayload("[1,2]"), true);
  assert.equal(isJsonPayload("Task started."), false);
  assert.equal(isJsonPayload("{not json"), false);
  assert.equal(isJsonPayload('{"a":1} trailing'), false);
});

test("shouldAppendReminder skips JSON and structuredContent payloads", () => {
  assert.equal(shouldAppendReminder({ text: "Task started." }), true);
  assert.equal(shouldAppendReminder({ text: '{"a":1}' }), false);
  assert.equal(shouldAppendReminder({ text: "[1]" }), false);
  assert.equal(shouldAppendReminder({ text: "Task started.", structuredContent: { ok: true } }), false);
  assert.equal(shouldAppendReminder({ text: null }), false);
});
