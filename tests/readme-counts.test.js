import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  checkMarkers,
  checkVersionMarker,
  checkVersions,
  collectDeclaredVersions,
  findVersionLabels,
  readMarkerCounts,
  readVersionMarker,
  runCheck,
  syncMarkers,
} from "../scripts/sync-readme-counts.mjs";

test("README tool count markers match the tool registry", async () => {
  const result = await runCheck();
  assert.deepEqual(result.problems, [], result.problems.join("\n"));
  assert.equal(result.ok, true);
});

test("scripts/sync-readme-counts.mjs --check succeeds in the current tree", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const out = execFileSync(process.execPath, ["scripts/sync-readme-counts.mjs", "--check"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.match(out, /in sync/);
});

test("README carries no parenthesized version label", async () => {
  const { readFileSync } = await import("node:fs");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.deepEqual(findVersionLabels(readme), []);
});

test("version labels in parentheses are detected", () => {
  const labels = findVersionLabels(
    "Release (v3.3.0) and tools (v3.4.0 - 66 Canonical Tools) and (v3.1.3).",
  );
  assert.deepEqual(labels, ["(v3.3.0)", "(v3.4.0 - 66 Canonical Tools)", "(v3.1.3)"]);
});

test("URLs in parentheses are not treated as version labels", () => {
  assert.deepEqual(findVersionLabels("See (https://example.test/releases/v1.2.3)."), []);
});

test("a marker that disagrees with the registry is reported", () => {
  const markdown = [
    "<!-- TOOLCOUNT:core -->99<!-- /TOOLCOUNT -->",
    "<!-- TOOLCOUNT:standard -->30<!-- /TOOLCOUNT -->",
    "<!-- TOOLCOUNT:full -->55<!-- /TOOLCOUNT -->",
  ].join("\n");
  const problems = checkMarkers(markdown, { core: 17, standard: 30, full: 55 });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /TOOLCOUNT:core is 99, but the registry has 17/);
});

test("a missing marker is reported", () => {
  const problems = checkMarkers("<!-- TOOLCOUNT:core -->17<!-- /TOOLCOUNT -->", {
    core: 17,
    standard: 30,
    full: 55,
  });
  assert.equal(problems.length, 2);
});

test("the README VERSION marker matches package.json", async () => {
  const { readFileSync } = await import("node:fs");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(readVersionMarker(readme), pkg.version);
  assert.deepEqual(checkVersionMarker(readme, pkg.version), []);
  assert.deepEqual(checkVersionMarker("no marker", pkg.version), ["README is missing the VERSION marker."]);
  assert.match(checkVersionMarker("<!-- VERSION -->1.0.0<!-- /VERSION -->", "2.0.0")[0], /1\.0\.0/);
});

test("syncMarkers rewrites stale counts and readMarkerCounts reads them back", () => {
  const synced = syncMarkers(
    "<!-- TOOLCOUNT:core -->1<!-- /TOOLCOUNT --> <!-- TOOLCOUNT:full --><!-- /TOOLCOUNT -->",
    { core: 17, full: 55 },
  );
  const counts = readMarkerCounts(synced);
  assert.equal(counts.core, 17);
  assert.equal(counts.full, 55);
  assert.match(synced, /<!-- TOOLCOUNT:core -->17<!-- \/TOOLCOUNT -->/);
});

test("declared versions match across package.json, server.json, index.js and the web catalog", () => {
  const declared = collectDeclaredVersions();
  assert.equal(declared.length, 4);
  for (const entry of declared) {
    assert.match(String(entry.version), /^\d+\.\d+\.\d+$/, `${entry.file} has no version`);
  }
  assert.deepEqual(checkVersions(declared), []);
});

test("version drift between declared files is reported", () => {
  const problems = checkVersions([
    { file: "package.json", version: "3.4.0" },
    { file: "server.json", version: "3.1.3" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /server\.json=3\.1\.3/);
});
