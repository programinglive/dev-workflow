/**
 * @zettly-code DWF-FLOW-STATE-001
 * @purpose Provide one truthful feature-flow state used by workflow status and post-dispatch reminders.
 */
export const FLOW_STATE = Object.freeze({
  MISSING: "missing",
  LOCAL_ONLY: "local_only",
  LOCAL_PENDING_SYNC: "local_pending_sync",
  SYNCED: "synced",
});

const MISSING_TEXT =
  "FLOW NOT YET VISIBLE IN THE MONITOR: no Zettly drawing exists yet. " +
  "Run 'create_feature_flow' { mermaidCode, description } now so the context is complete.";
const PENDING_TEXT =
  "FLOW SAVED LOCALLY, DRAWING NOT YET VISIBLE IN THE MONITOR: the Zettly drawing sync is pending or failed. " +
  "Do not re-create the flow; continue working and retry the drawing sync when Zettly is reachable.";

/**
 * @zettly-code DWF-FLOW-STATE-002
 * @purpose Derive one truthful feature-flow state from task status so status text and reminders agree.
 */
export function getFlowState(status, { zettlyEnabled = true } = {}) {
  if (!status?.featureFlowCreated) return FLOW_STATE.MISSING;
  if (status.zettly?.externalLinks?.drawing?.id) return FLOW_STATE.SYNCED;
  if (zettlyEnabled === false && !status.zettly?.todoId) return FLOW_STATE.LOCAL_ONLY;
  return FLOW_STATE.LOCAL_PENDING_SYNC;
}

/**
 * @zettly-code DWF-FLOW-STATE-003
 * @purpose Render the short suffix appended to the status Feature flow line for each flow state.
 */
export function flowStatusNote(state) {
  if (state === FLOW_STATE.MISSING) return " (run 'create_feature_flow')";
  if (state === FLOW_STATE.LOCAL_ONLY) return " (saved locally; Zettly sync disabled)";
  if (state === FLOW_STATE.LOCAL_PENDING_SYNC) return " (saved locally; Zettly drawing sync pending)";
  return "";
}

/**
 * @zettly-code DWF-FLOW-STATE-004
 * @purpose Render the post-dispatch or start_task reminder for a flow state, or null when no reminder is needed.
 */
export function flowReminder(state) {
  if (state === FLOW_STATE.MISSING) return MISSING_TEXT;
  if (state === FLOW_STATE.LOCAL_PENDING_SYNC) return PENDING_TEXT;
  return null;
}

/**
 * @zettly-code DWF-FLOW-STATE-005
 * @purpose Detect machine-readable JSON responses so reminder text never corrupts them.
 */
export function isJsonPayload(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trimStart();
  if (trimmed[0] !== "{" && trimmed[0] !== "[") return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * @zettly-code DWF-FLOW-STATE-010
 * @purpose Guard reminder insertion so JSON text and structured MCP payloads are never modified.
 */
export function shouldAppendReminder({ text, structuredContent } = {}) {
  if (structuredContent) return false;
  if (typeof text !== "string") return false;
  return !isJsonPayload(text);
}
