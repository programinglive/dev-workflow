import {
  getToolProfile,
  isToolAllowedInProfile,
  profileToolCount,
  resolveToolProfile,
} from "./tool-profiles.js";

/**
 * Tools the static managed rule block tells agents to call. Keep this list
 * aligned with that rule block so profile drift is visible before an agent
 * tries to call a hidden tool.
 */
export const MANAGED_EXPECTED_TOOLS = Object.freeze([
  "refine_with_ai",
  "checkpoint_task",
  "focus",
]);

/**
 * @zettly-code DWF-PROFILE-DIAGNOSTICS-001
 * @purpose Report the active tool profile, its tool count, and managed workflow tools the profile hides so agents see profile drift before calling an unavailable tool.
 */
export function getProfileDiagnostics(profile = getToolProfile(), totalRegistered = null) {
  const active = resolveToolProfile(profile);
  const toolCount = profileToolCount(active, totalRegistered);
  const hidden = MANAGED_EXPECTED_TOOLS.filter((tool) => !isToolAllowedInProfile(tool, active));
  const countLabel = toolCount === null || toolCount === undefined ? "all tools" : `${toolCount} tools`;
  const line = `Tool profile: ${active} (${countLabel})`;
  if (hidden.length === 0) return { profile: active, toolCount, hidden, line, warning: null };
  const names = hidden.map((name) => `'${name}'`).join(", ");
  const pronoun = hidden.length > 1 ? "them" : "it";
  const warning =
    `PROFILE MISMATCH (diagnostic only): managed rules reference ${names}, ` +
    `which the '${active}' profile hides. Do not call ${pronoun}. ` +
    `Fix: set DEVWF_TOOL_PROFILE=full and restart the MCP server (clients cache tools/list), ` +
    `or re-sync the managed rollout on this device.`;
  return { profile: active, toolCount, hidden, line, warning };
}

/**
 * @zettly-code DWF-PROFILE-DIAGNOSTICS-002
 * @purpose Format profile diagnostics as one line plus a mismatch warning when the active profile hides managed workflow tools.
 */
export function formatProfileDiagnostics(profile = getToolProfile(), totalRegistered = null) {
  const diagnostics = getProfileDiagnostics(profile, totalRegistered);
  return diagnostics.warning ? `${diagnostics.line}\n${diagnostics.warning}` : diagnostics.line;
}
