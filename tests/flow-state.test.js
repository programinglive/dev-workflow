import test from "node:test";
import assert from "node:assert/strict";
import {
  FLOW_STATE,
  flowReminder,
  flowStatusNote,
  getFlowState,
  isJsonPayload,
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

test("synced flow produces no reminder and no status note", () => {
  const state = getFlowState({
    featureFlowCreated: true,
    zettly: { externalLinks: { drawing: { id: 901 } } },
  });
  assert.equal(state, FLOW_STATE.SYNCED);
  assert.equal(flowReminder(state), null);
  assert.equal(flowStatusNote(state), "");
});

test("isJsonPayload detects JSON objects and arrays and rejects plain or malformed text", () => {
  assert.equal(isJsonPayload('{"a":1}'), true);
  assert.equal(isJsonPayload("[1,2]"), true);
  assert.equal(isJsonPayload("Task started."), false);
  assert.equal(isJsonPayload("{not json"), false);
  assert.equal(isJsonPayload('{"a":1} trailing'), false);
});
