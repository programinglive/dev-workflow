/**
 * @zettly-code DWF-TOOL-PROFILES-001
 * @purpose Single source of truth for MCP tool profiles. A profile decides which
 * canonical tools are registered by `tools/list` and which are callable through
 * `tools/call`, so a small session can pay for a fraction of the catalog without
 * forking the handler layer.
 * @invariant Profiles are data, not branching logic: every profile name, group and
 * tool list lives in this file. `full` resolves to every registered tool so a
 * newly added tool is never silently hidden from the full profile.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const TOOL_PROFILE_ENV = "DEVWF_TOOL_PROFILE";
export const TOOL_GROUPS_ENV = "DEVWF_TOOL_GROUPS";
export const DEFAULT_TOOL_PROFILE = "core";
export const TOOL_PROFILE_NAMES = Object.freeze(["core", "standard", "full"]);

/**
 * The minimum lifecycle every task needs: start a task, record the flow, prove the
 * fix, record tests, run them, document, pass the ready gate, commit, release and
 * close. Deliberately excludes every waiver/force tool so the smallest profile is
 * also the strictest one.
 */
export const CORE_TOOL_NAMES = Object.freeze([
  "start_task",
  "create_feature_flow",
  "mark_bug_fixed",
  "create_tests",
  "run_tests",
  "create_documentation",
  "check_ready_to_commit",
  "commit_and_push",
  "perform_release",
  "complete_task",
  "get_workflow_status",
  "plan",
  "set_definition_of_done",
  "mark_dod_item",
  "acknowledge_instructions",
  "history",
  "drop_task",
]);

/**
 * Lifecycle tools that are escape hatches rather than mandatory steps. They stay
 * in the lifecycle group so `full` and explicit `DEVWF_TOOL_GROUPS` can reach
 * them, while the `core` and `standard` presets exclude them so those profiles
 * stay the strictest.
 */
export const LIFECYCLE_ESCAPE_HATCHES = Object.freeze([
  "waive",
  "force_complete_task",
  "continue_workflow",
  "rerun_workflow",
  "run_full_workflow",
  "refine_with_ai",
  "release_claim",
]);

/**
 * Tool groups are operating areas, not a second profile system. A profile is a
 * preset composition of groups; `DEVWF_TOOL_GROUPS` adds groups on top of the
 * active preset for one shell without rewriting the profile file.
 */
export const TOOL_GROUPS = Object.freeze({
  lifecycle: Object.freeze([...CORE_TOOL_NAMES, ...LIFECYCLE_ESCAPE_HATCHES]),
  audit: Object.freeze([
    "audit",
    "analyze_change",
    "plan_fix",
    "apply_safe_fix",
    "security_audit",
    "site_audit",
    "search_project",
    "recommend_mcp_tools",
  ]),
  "code-memory": Object.freeze(["code_index", "code_context"]),
  release: Object.freeze(["acquire_release_lock", "release_release_lock", "record_deployment"]),
  handoff: Object.freeze([
    "resume_session",
    "restart_handshake",
    "checkpoint_task",
    "handoff_task",
    "acknowledge_handover",
    "take_over_task",
    "fetch_task",
  ]),
  monitor: Object.freeze(["build", "list_active_sessions"]),
  zettly: Object.freeze(["sync_zettly_task", "get_zettly_task_context", "link_zettly_drawing", "focus"]),
  sentry: Object.freeze([
    "inventory_sentry_issues",
    "get_integration_status",
    "list_sentry_issues",
    "get_sentry_issue",
    "link_sentry_issue",
    "set_sentry_issue_status",
  ]),
});

export const TOOL_GROUP_NAMES = Object.freeze(Object.keys(TOOL_GROUPS));

export const STANDARD_ONLY_TOOL_NAMES = Object.freeze([
  ...TOOL_GROUPS.audit,
  ...TOOL_GROUPS["code-memory"],
  ...TOOL_GROUPS.release,
]);

export function getStandardToolNames() {
  return [...CORE_TOOL_NAMES, ...STANDARD_ONLY_TOOL_NAMES];
}

export const TOOL_PROFILES = Object.freeze({
  core: Object.freeze({
    description:
      "Task lifecycle only. Strictest profile: no waiver, force-complete, handoff or Sentry tools.",
    groups: Object.freeze(["lifecycle"]),
    tools: CORE_TOOL_NAMES,
  }),
  standard: Object.freeze({
    description:
      "Core plus audit/autofix, discovery, code memory, release locking and deployment recording.",
    groups: Object.freeze(["lifecycle", "audit", "code-memory", "release"]),
    tools: Object.freeze(getStandardToolNames()),
  }),
  full: Object.freeze({
    description:
      "Every registered tool, including waivers, force-complete, handoff, focus and Sentry integration.",
    groups: null,
    tools: null,
  }),
});

export function isKnownToolProfile(value) {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(TOOL_PROFILES, value.trim().toLowerCase())
  );
}

/**
 * Parse the optional `DEVWF_TOOL_GROUPS` list. Unknown names are ignored so a
 * typo cannot hide a tool the active profile already exposes.
 */
export function parseToolGroupsEnv(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const wanted = new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
  return TOOL_GROUP_NAMES.filter((name) => wanted.has(name));
}

function groupTools(groupNames) {
  const names = new Set();
  for (const group of groupNames) {
    for (const tool of TOOL_GROUPS[group] || []) names.add(tool);
  }
  return names;
}

let fileProfileCache;
let fileProfileLoaded = false;

/**
 * `devwf setup --profile` records the choice in `~/.devworkflow/profile.json`.
 * The environment variable still wins so one shell can override a machine-wide
 * default without rewriting the profile file.
 */
export function readProfileFileToolProfile(env = process.env) {
  if (fileProfileLoaded) return fileProfileCache;
  fileProfileLoaded = true;
  try {
    const override = typeof env.DEVWF_PROFILE_DIR === "string" ? env.DEVWF_PROFILE_DIR.trim() : "";
    const dir = override ? path.resolve(override) : path.join(os.homedir(), ".devworkflow");
    const file = path.join(dir, "profile.json");
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, "utf8"));
      if (isKnownToolProfile(data?.toolProfile)) {
        fileProfileCache = data.toolProfile.trim().toLowerCase();
      }
    }
  } catch {
    fileProfileCache = undefined;
  }
  return fileProfileCache;
}

export function resetToolProfileCache() {
  fileProfileCache = undefined;
  fileProfileLoaded = false;
}

/**
 * Resolve an explicit or environment-provided profile. Unknown or empty values
 * fall back to the default (`core`) so an unrecognised value can never expose
 * more than the operator asked for; callers that want to surface the typo should
 * compare with `isKnownToolProfile`.
 */
export function resolveToolProfile(raw) {
  if (typeof raw === "string" && isKnownToolProfile(raw)) {
    return raw.trim().toLowerCase();
  }
  return DEFAULT_TOOL_PROFILE;
}

export function getToolProfile(raw = process.env[TOOL_PROFILE_ENV]) {
  if (typeof raw === "string" && raw.trim()) return resolveToolProfile(raw);
  return readProfileFileToolProfile() || DEFAULT_TOOL_PROFILE;
}

/**
 * Resolve the group names an operator asked for on top of the active preset.
 */
export function getToolProfileGroups(profile = getToolProfile(), env = process.env) {
  const active = resolveToolProfile(profile);
  const preset = TOOL_PROFILES[active].groups;
  const base = preset ? [...preset] : [...TOOL_GROUP_NAMES];
  const extra = parseToolGroupsEnv(env?.[TOOL_GROUPS_ENV]);
  return [...new Set([...base, ...extra])];
}

/**
 * The resolved tool set for a profile. `null` means "no restriction" (full
 * profile without extra groups), not "empty set". Extra groups requested through
 * `DEVWF_TOOL_GROUPS` can only add to the preset, never remove from it.
 */
export function toolsForProfile(profile = getToolProfile(), env = process.env) {
  const active = resolveToolProfile(profile);
  const preset = TOOL_PROFILES[active];
  const extra = parseToolGroupsEnv(env?.[TOOL_GROUPS_ENV]);

  // `full` is already everything; adding a group cannot narrow it.
  if (preset.tools === null) return null;

  const isStrictPreset = active === "core" || active === "standard";
  const base = new Set();
  const groupNames = preset.groups ? preset.groups : TOOL_GROUP_NAMES;
  for (const tool of groupTools(groupNames)) {
    if (isStrictPreset && LIFECYCLE_ESCAPE_HATCHES.includes(tool)) continue;
    base.add(tool);
  }
  for (const tool of groupTools(extra)) base.add(tool);
  return base;
}

/**
 * `null` means "no restriction" (full profile), not "empty set".
 */
export function isToolAllowedInProfile(toolName, profile = getToolProfile()) {
  const allowed = toolsForProfile(profile);
  return allowed === null || allowed.has(toolName);
}

export function isToolAvailable(toolName, profile = getToolProfile()) {
  return isToolAllowedInProfile(toolName, profile);
}

export function filterToolsByProfile(tools, profile = getToolProfile()) {
  const allowed = toolsForProfile(profile);
  if (allowed === null) return tools;
  return tools.filter((tool) => allowed.has(tool.name));
}

export function profileToolCount(profile = getToolProfile(), totalRegistered = null) {
  const allowed = toolsForProfile(profile);
  if (allowed === null) return totalRegistered;
  return allowed.size;
}

export function availableProfiles() {
  return TOOL_PROFILE_NAMES.map((name) => ({
    name,
    description: TOOL_PROFILES[name].description,
    groups: TOOL_PROFILES[name].groups ? [...TOOL_PROFILES[name].groups] : [...TOOL_GROUP_NAMES],
    tools: profileToolCount(name, null),
  }));
}

export function unavailabilityMessage(toolName, profile = getToolProfile()) {
  const active = resolveToolProfile(profile);
  const count = profileToolCount(active);
  const current = count ? ` (${count} tools)` : "";
  const alternatives = TOOL_PROFILE_NAMES.filter((name) => name !== active)
    .map((name) => {
      const size = profileToolCount(name);
      return `DEVWF_TOOL_PROFILE=${name}${size ? ` (${size} tools)` : " (all tools)"}`;
    })
    .join(" or ");
  return (
    `⚠️ Tool '${toolName}' is not available in profile '${active}'${current}.\n\n` +
    `Switch profile with ${alternatives}, then restart the MCP server. ` +
    `Set ${TOOL_PROFILE_ENV}=full to expose every tool. ` +
    `Add a group for one shell with ${TOOL_GROUPS_ENV}=${TOOL_GROUP_NAMES.join(",")}.`
  );
}
