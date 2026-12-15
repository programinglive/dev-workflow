#!/usr/bin/env node
/**
 * @zettly-code DWF-README-COUNTS-001
 * @purpose Keep the README tool counts and every declared version in sync with the
 * code that actually ships, so documentation cannot drift silently.
 * @invariant The README is the only file rewritten; every other source is
 * read-only here. `--check` never writes.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const README = path.join(ROOT, "README.md");

const MARKER = /<!-- TOOLCOUNT:(core|standard|full) -->\s*(\d*)\s*<!-- \/TOOLCOUNT -->/g;
const VERSION_MARKER = /<!-- VERSION -->\s*([0-9.]*)\s*<!-- \/VERSION -->/;

/**
 * A parenthesized release label, for example "(v3.3.0)" or
 * "(v3.4.0 - 66 Canonical Tools)". URLs inside parentheses are ignored.
 */
const VERSION_LABEL = /\(([^)]*\bv?\d+\.\d+\.\d+\b[^)]*)\)/g;

function readText(file) {
  return readFileSync(file, "utf8");
}

async function loadRegistry() {
  const definitions = await import(
    pathToFileURL(path.join(ROOT, "tools", "definitions.js")).href
  );
  const profiles = await import(
    pathToFileURL(path.join(ROOT, "src", "tool-profiles.js")).href
  );
  const tools = definitions.getAllToolDefinitions();
  const total = tools.length;
  const counts = { core: total, standard: total, full: total };
  for (const name of profiles.TOOL_PROFILE_NAMES) {
    const preset = profiles.TOOL_PROFILES[name].tools;
    counts[name] = preset ? preset.length : total;
  }
  return { total, counts };
}

function readRuntimeVersion(file) {
  const text = readText(path.join(ROOT, file));
  if (file === "package.json") return JSON.parse(text).version;
  if (file === "server.json") return JSON.parse(text).version;
  if (file === "index.js") {
    const match = text.match(/\bversion:\s*"(\d+\.\d+\.\d+)"/);
    return match ? match[1] : null;
  }
  if (file.endsWith("catalog.generated.ts")) {
    const match = text.match(/"version":\s*"(\d+\.\d+\.\d+)"/);
    return match ? match[1] : null;
  }
  if (file.endsWith("version.generated.ts")) {
    const match = text.match(/WEB_VERSION\s*=\s*"(\d+\.\d+\.\d+)"/);
    return match ? match[1] : null;
  }
  return null;
}

export const VERSION_FILES = Object.freeze([
  "package.json",
  "server.json",
  "index.js",
  "web/lib/catalog.generated.ts",
]);

export function collectDeclaredVersions() {
  return VERSION_FILES.map((file) => ({ file, version: readRuntimeVersion(file) }));
}

export function findVersionLabels(markdown) {
  const labels = [];
  for (const match of String(markdown).matchAll(VERSION_LABEL)) {
    if (/https?:\/\//i.test(match[1])) continue;
    labels.push(match[0]);
  }
  return labels;
}

export function readMarkerCounts(markdown) {
  const found = {};
  for (const match of String(markdown).matchAll(MARKER)) {
    found[match[1]] = match[2] === "" ? null : Number(match[2]);
  }
  return found;
}

export function checkMarkers(markdown, counts) {
  const problems = [];
  const found = readMarkerCounts(markdown);
  for (const name of ["core", "standard", "full"]) {
    if (!(name in found)) {
      problems.push(`README is missing the TOOLCOUNT marker for '${name}'.`);
      continue;
    }
    if (found[name] !== counts[name]) {
      problems.push(
        `README TOOLCOUNT:${name} is ${found[name] === null ? "empty" : found[name]}, ` +
          `but the registry has ${counts[name]}.`,
      );
    }
  }
  return problems;
}

export function readVersionMarker(markdown) {
  const match = String(markdown).match(VERSION_MARKER);
  return match ? match[1] || null : null;
}

export function checkVersionMarker(markdown, version) {
  const current = readVersionMarker(markdown);
  if (current === null) return ["README is missing the VERSION marker."];
  if (current !== version) {
    return [`README VERSION marker is ${current || "empty"}, but package.json is ${version}.`];
  }
  return [];
}

export function checkVersions(declared) {
  const problems = [];
  const versions = new Set(declared.map((entry) => entry.version));
  if (versions.size > 1 || versions.has(null)) {
    problems.push(
      "Declared versions differ: " +
        declared.map((entry) => `${entry.file}=${entry.version ?? "missing"}`).join(", ") +
        ".",
    );
  }
  return problems;
}

export function syncMarkers(markdown, counts) {
  return markdown.replace(MARKER, (_match, name) => {
    const value = counts[name] ?? "";
    return `<!-- TOOLCOUNT:${name} -->${value}<!-- /TOOLCOUNT -->`;
  });
}

export function syncVersionMarker(markdown, version) {
  if (!VERSION_MARKER.test(markdown)) return markdown;
  return markdown.replace(VERSION_MARKER, () => `<!-- VERSION -->${version}<!-- /VERSION -->`);
}

/**
 * Run every documentation consistency check. Returns the problem list and the
 * registry counts so callers can report what was expected.
 */
export async function runCheck() {
  const markdown = readText(README);
  const { counts, total } = await loadRegistry();
  const packageVersion = readRuntimeVersion("package.json");
  const problems = [
    ...checkMarkers(markdown, counts),
    ...checkVersionMarker(markdown, packageVersion),
    ...findVersionLabels(markdown).map(
      (label) => `README still carries a version label in parentheses: ${label}.`,
    ),
    ...checkVersions(collectDeclaredVersions()),
  ];
  return { ok: problems.length === 0, problems, counts, total };
}

async function main(argv) {
  const check = argv.includes("--check");
  const { counts, total } = await loadRegistry();

  if (check) {
    const result = await runCheck();
    if (result.ok) {
      console.log(
        `README counts and versions are in sync (core ${counts.core}, standard ${counts.standard}, full ${counts.full}).`,
      );
      return 0;
    }
    console.error("README/version drift detected:");
    for (const problem of result.problems) console.error(` - ${problem}`);
    return 1;
  }

  const markdown = readText(README);
  const next = syncVersionMarker(syncMarkers(markdown, counts), readRuntimeVersion("package.json"));
  if (next !== markdown) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(README, next, "utf8");
    console.log(
      `README tool counts updated (core ${counts.core}, standard ${counts.standard}, full ${counts.full}, registry ${total}).`,
    );
  } else {
    console.log("README tool counts already current.");
  }
  return 0;
}

const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main };
