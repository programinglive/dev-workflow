/**
 * @zettly-code DWF-TOOL-CONSOLIDATION-001
 * @purpose Replace sixteen single-purpose tools with five action-style tools that
 * share one schema, while the old names stay callable as deprecated aliases.
 * @invariant Every merged action keeps the exact handler and precondition of the
 * tool it replaces: nothing is reimplemented here, only routed. The old names are
 * absent from tools/list but still accepted by tools/call with a warning.
 */

/**
 * Tools removed from the catalog. Their old names remain callable as aliases.
 */
export const REMOVED_TOOL_NAMES = Object.freeze([
  "skip_tests",
  "skip_release",
  "waive_documentation",
  "waive_dod_item",
  "get_current_focus",
  "set_focus",
  "link_task_to_focus",
  "complete_focus",
  "report_build_status",
  "build_report",
  "build_estimate",
  "set_plan",
  "mark_plan_step",
  "view_history",
  "next_steps",
  "project_summary",
]);

function alias(tool, field, value) {
  return Object.freeze({ tool, field, value });
}

/**
 * Old tool name -> replacement tool, selector field and selector value. The
 * selector is injected into the arguments so the replacement handler receives
 * exactly what the old tool did.
 */
export const DEPRECATED_TOOL_ALIASES = Object.freeze({
  skip_tests: alias("waive", "gate", "tests"),
  skip_release: alias("waive", "gate", "release"),
  waive_documentation: alias("waive", "gate", "documentation"),
  waive_dod_item: alias("waive", "gate", "dod"),
  get_current_focus: alias("focus", "action", "list"),
  set_focus: alias("focus", "action", "set"),
  link_task_to_focus: alias("focus", "action", "link"),
  complete_focus: alias("focus", "action", "complete"),
  report_build_status: alias("build", "action", "status"),
  build_report: alias("build", "action", "report"),
  build_estimate: alias("build", "action", "estimate"),
  set_plan: alias("plan", "action", "set"),
  mark_plan_step: alias("plan", "action", "mark"),
  view_history: alias("history", "view", "history"),
  next_steps: alias("history", "view", "next_steps"),
  project_summary: alias("history", "view", "summary"),
});

/**
 * `history` replaces three tools that never shared a profile: history is core,
 * the project summary is standard and next steps are full. Keep that ranking so
 * the smallest profile cannot read more than it could before.
 */
export const HISTORY_VIEW_PROFILE = Object.freeze({
  history: "core",
  summary: "standard",
  next_steps: "full",
});

const PROFILE_RANK = Object.freeze({ core: 0, standard: 1, full: 2 });

export function isHistoryViewAllowed(view, profile = "full") {
  const required = HISTORY_VIEW_PROFILE[view] || "full";
  const activeRank = PROFILE_RANK[profile] ?? 2;
  return activeRank >= PROFILE_RANK[required];
}

export function resolveDeprecatedAlias(name) {
  if (typeof name !== "string") return null;
  const alias = DEPRECATED_TOOL_ALIASES[name];
  if (!alias) return null;
  return {
    tool: alias.tool,
    field: alias.field,
    value: alias.value,
    warning:
      `⚠️ Tool '${name}' is deprecated and will be removed. ` +
      `Use '${alias.tool}' with { ${alias.field}: '${alias.value}' } instead.`,
  };
}

/**
 * The five replacement tools. Descriptions stay under 200 characters; long
 * behaviour notes live in docs/reference/tool-consolidation.md.
 */
export const CONSOLIDATED_TOOL_DEFINITIONS = Object.freeze([
  {
    name: "waive",
    description:
      "Waive one gate with a written reason: gate 'tests' skips tests, 'release' skips release, 'documentation' excludes the docs gate, 'dod' excludes one DoD item (requires id).",
    inputSchema: {
      type: "object",
      properties: {
        gate: { type: "string", enum: ["tests", "release", "documentation", "dod"] },
        reason: { type: "string", minLength: 5, maxLength: 500 },
        id: { type: "string", description: "DoD item id, required for gate 'dod'." },
      },
      required: ["gate", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "focus",
    description:
      "Manage active Zettly focuses: 'list' reads them, 'set' creates or reuses one by title, 'link' attaches the current task, 'complete' closes one with evidence.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "set", "link", "complete"] },
        title: { type: "string", minLength: 1, maxLength: 255 },
        description: { type: "string", maxLength: 4000 },
        focusId: { type: "integer", minimum: 1 },
        evidence: { type: "string", minLength: 10, maxLength: 1000 },
        expectedOwnerId: { type: "integer", minimum: 1 },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "build",
    description:
      "Build visibility: 'status' reports live progress, 'report' summarises recent durations, 'estimate' predicts minutes from a baseline. Every action but status is read-only.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "report", "estimate"] },
        status: {
          type: "string",
          enum: ["building", "testing", "scanning", "deploying", "succeeded", "failed", "idle"],
        },
        target: { type: "string", maxLength: 200 },
        buildHost: { type: "string", maxLength: 120 },
        jobUrl: { type: "string", maxLength: 500 },
        command: { type: "string", maxLength: 500 },
        stage: { type: "string", maxLength: 200 },
        progress: { type: "number", minimum: 0, maximum: 100 },
        output: { type: "string", maxLength: 4000 },
        project: { type: "string", maxLength: 120 },
        host: { type: "string", maxLength: 120 },
        days: { type: "number", minimum: 1, maximum: 90 },
        testCases: {
          type: "array",
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              name: { type: "string", maxLength: 160 },
              status: { type: "string", enum: ["passed", "failed", "skipped", "running"] },
              durationMs: { type: "number", minimum: 0 },
            },
            required: ["name", "status"],
            additionalProperties: false,
          },
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "plan",
    description:
      "Read or edit the current task plan: 'set' replaces the ordered steps, 'mark' proves or reopens one step by id. Unchanged steps keep their done state.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["set", "mark"] },
        steps: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 15 },
        id: { type: "string", description: "Step id, required for action 'mark'." },
        status: { type: "string", enum: ["done", "open"] },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "history",
    description:
      "Read project history: 'history' lists completed tasks, 'next_steps' shows recommendations left by the last task, 'summary' aggregates project knowledge.",
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["history", "next_steps", "summary"] },
        limit: { type: "number", minimum: 1, maximum: 100 },
        source: { type: "string", enum: ["memory", "file", "db", "auto"] },
      },
      required: ["view"],
      additionalProperties: false,
    },
  },
]);

/**
 * Apply the alias selector to the caller's arguments without mutating the caller's
 * object. An explicit selector value wins over the injected one, so a caller that
 * passes an action explicitly is never silently rewritten.
 */
export function applyAliasArguments(alias, args) {
  const base = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  return { [alias.field]: alias.value, ...base };
}
