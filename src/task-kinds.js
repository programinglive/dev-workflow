export const TASK_KINDS = Object.freeze(["code", "environment"]);

const GATES_CODE = Object.freeze({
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

const GATES_ENVIRONMENT = Object.freeze({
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

/**
 * @zettly-code DWF-TASK-KINDS-001
 * @purpose Report whether a value names a supported task kind.
 */
export function isTaskKind(value) {
  return typeof value === "string" && TASK_KINDS.includes(value.trim().toLowerCase());
}

/**
 * @zettly-code DWF-TASK-KINDS-002
 * @purpose Normalize an optional task kind, defaulting missing values to code and rejecting unknown kinds.
 */
export function normalizeTaskKind(value) {
  if (value === undefined || value === null || value === "") return "code";
  const normalized = String(value).trim().toLowerCase();
  if (!TASK_KINDS.includes(normalized)) {
    throw new Error(`Unknown task kind: ${value}`);
  }
  return normalized;
}

/**
 * @zettly-code DWF-TASK-KINDS-003
 * @purpose Map a task kind to its frozen gate set, with code preserving today's behavior exactly.
 */
export function deriveGates(kind = "code") {
  const normalized = normalizeTaskKind(kind);
  return normalized === "environment" ? GATES_ENVIRONMENT : GATES_CODE;
}

/**
 * @zettly-code DWF-TASK-KINDS-004
 * @purpose Resolve a task's kind tolerantly so legacy tasks without a contract default to code.
 */
export function getTaskKind(task) {
  return task?.contract?.kind === "environment" ? "environment" : "code";
}

/**
 * @zettly-code DWF-TASK-KINDS-005
 * @purpose Decide from the frozen contract whether a named gate applies to a task.
 */
export function gateApplies(taskOrKind, gate) {
  const kind = typeof taskOrKind === "string" ? normalizeTaskKind(taskOrKind) : getTaskKind(taskOrKind);
  const gates = deriveGates(kind);
  return gates[gate] !== "not_applicable" && gates[gate] !== false;
}

/**
 * @zettly-code DWF-TASK-KINDS-006
 * @purpose Build the immutable task contract persisted at start_task with kind, derived gates and optional scope.
 */
export function buildTaskContract(kind = "code", options = {}) {
  const normalized = normalizeTaskKind(kind);
  const contract = {
    kind: normalized,
    gates: Object.freeze({ ...deriveGates(normalized) }),
  };
  if (options && typeof options === "object" && options.scope && typeof options.scope === "object") {
    contract.scope = options.scope;
  }
  return contract;
}
