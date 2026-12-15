import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dashboard = readFileSync(path.join(ROOT, "monitor-server", "dashboard.cjs"), "utf8");
const app = readFileSync(path.join(ROOT, "mobile-app", "App.js"), "utf8");

/**
 * Owner request (15 December 2026): the monitor must answer, on a dedicated
 * tab and on BOTH surfaces, "apa yang sedang bekerja, di mana, apa
 * blockernya, sudah berapa persen" plus the human context — and that tab is
 * the default view when opening the monitor.
 */

test("web dashboard: Kerja pane + nav button exist and are the default tab", () => {
  assert.match(dashboard, /id="tab-kerja" class="tab-pane active"/);
  assert.match(dashboard, /data-tab="kerja"/);
  assert.match(dashboard, /let currentTab = 'kerja';/);
  assert.doesNotMatch(dashboard, /id="tab-aktif" class="tab-pane active"/);
});

test("web dashboard: kerja cards carry what/where/blocker/percent", () => {
  assert.match(dashboard, /function renderKerjaTab/);
  assert.match(dashboard, /function kerjaBlocker/);
  assert.match(dashboard, /function kerjaPercent/);
  assert.match(dashboard, /renderKerjaTab\(activeSessions, jNow, data\);/);
  assert.match(dashboard, /kerjaBlocker\(s, jNow\)/);
  assert.match(dashboard, /langkah berikutnya/);
  assert.match(dashboard, /kerja-summary/);
});

test("blocker derivation covers the four real shapes", () => {
  for (const needle of ["possibly_stuck", "UNREACHABLE", "CONFIRMED_ORPHAN", "build gagal"]) {
    assert.ok(dashboard.includes(needle), `blocker shape missing: ${needle}`);
  }
  assert.match(dashboard, /tidak ada blocker tercatat/);
});

test("Android app: Kerja tab exists and is the default", () => {
  assert.match(app, /useState\("kerja"\)/);
  assert.match(app, /id: "kerja"/);
  assert.match(app, /tab === "kerja"/);
});

test("Android app: kerja cards carry what/where/blocker/percent", () => {
  assert.match(app, /blocker: \{blocker\}/);
  assert.match(app, /rencana \{planDone\}\/\{planTotal\}/);
  assert.match(app, /DoD \{dodDone\}\/\{dodTotal\}/);
  assert.match(app, /mesin tidak melapor/);
  assert.match(app, /sesi yatim/);
});

// ---- Batch 6: schema exposure, deploy automation, running vs idle ----

test("release_claim schema exposes includeOwn", () => {
  const defs = readFileSync(path.join(ROOT, "tools", "definitions.js"), "utf8");
  const claim = defs.slice(defs.indexOf('name: "release_claim"'));
  assert.match(claim.slice(0, 1200), /includeOwn/);
});

test("deploy-monitor script and its CONTRIBUTING section exist", () => {
  const script = path.join(ROOT, "scripts", "deploy-monitor.cjs");
  assert.ok(readFileSync(script, "utf8").includes("monitor.cjs"), "the rename step lives in the script");
  const contributing = readFileSync(path.join(ROOT, "CONTRIBUTING.md"), "utf8");
  assert.match(contributing, /Deploying the monitor/);
  assert.match(contributing, /deploy-monitor\.cjs/);
});

test("kerja tab separates running work from idle sessions", () => {
  assert.match(dashboard, /idle\.length \+ ' idle/);
  assert.match(app, /idleSesi\.length\} idle/);
  assert.match(dashboard, /const isIdle = function/);
});