import test from "node:test";
import assert from "node:assert/strict";
import { getAllToolDefinitions } from "../tools/definitions.js";
import {
  MANAGED_EXPECTED_TOOLS,
  formatProfileDiagnostics,
  getProfileDiagnostics,
} from "../src/profile-diagnostics.js";
import { profileToolCount } from "../src/tool-profiles.js";

const TOOL_COUNT = getAllToolDefinitions().length;

test("core profile diagnostics report hidden managed tools and exact remediation", () => {
  const diagnostics = getProfileDiagnostics("core", TOOL_COUNT);
  assert.equal(diagnostics.profile, "core");
  assert.equal(diagnostics.toolCount, 17);
  assert.ok(diagnostics.hidden.includes("refine_with_ai"));
  assert.ok(diagnostics.hidden.includes("checkpoint_task"));
  assert.ok(diagnostics.hidden.includes("focus"));
  assert.equal(diagnostics.line, "Tool profile: core (17 tools)");
  assert.match(diagnostics.warning, /PROFILE MISMATCH \(diagnostic only\)/);
  assert.match(diagnostics.warning, /refine_with_ai/);
  assert.match(diagnostics.warning, /DEVWF_TOOL_PROFILE=full/);
  assert.match(diagnostics.warning, /restart the MCP server/);
  assert.match(diagnostics.warning, /re-sync the managed rollout/);
  assert.match(diagnostics.warning, /Do not call them/);
});

test("standard profile diagnostics also report the hidden managed tools", () => {
  const diagnostics = getProfileDiagnostics("standard", TOOL_COUNT);
  assert.equal(diagnostics.toolCount, 30);
  assert.deepEqual(diagnostics.hidden, ["refine_with_ai", "checkpoint_task", "focus"]);
  assert.match(diagnostics.warning, /the 'standard' profile hides/);
});

test("full profile diagnostics are clean and include the registered tool count", () => {
  const diagnostics = getProfileDiagnostics("full", TOOL_COUNT);
  assert.equal(diagnostics.toolCount, TOOL_COUNT);
  assert.deepEqual(diagnostics.hidden, []);
  assert.equal(diagnostics.warning, null);
  assert.equal(diagnostics.line, `Tool profile: full (${TOOL_COUNT} tools)`);
  assert.equal(formatProfileDiagnostics("full", TOOL_COUNT), diagnostics.line);
});

test("formatProfileDiagnostics appends the warning when the profile hides managed tools", () => {
  const text = formatProfileDiagnostics("core", TOOL_COUNT);
  assert.match(text, /Tool profile: core \(17 tools\)\nPROFILE MISMATCH/);
});

test("every managed expected tool is hidden by core and allowed by full", () => {
  const core = getProfileDiagnostics("core", TOOL_COUNT);
  const full = getProfileDiagnostics("full", TOOL_COUNT);
  assert.deepEqual(core.hidden, [...MANAGED_EXPECTED_TOOLS]);
  assert.deepEqual(full.hidden, []);
});

test("every managed expected tool exists in the canonical catalog", () => {
  const catalog = new Set(getAllToolDefinitions().map((tool) => tool.name));
  for (const name of MANAGED_EXPECTED_TOOLS) {
    assert.ok(catalog.has(name), `managed expected tool missing from catalog: ${name}`);
  }
});

test("canonical tool count equals the full profile tool count", () => {
  assert.equal(profileToolCount("full", TOOL_COUNT), TOOL_COUNT);
});
