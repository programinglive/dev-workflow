#!/usr/bin/env node
/**
 * @zettly-code DWF-RELEASE-METADATA-001
 * @purpose Keep every version-pinned release artifact in sync with package.json
 * during the standard-version `postbump` lifecycle, so a release commit contains
 * server.json, index.js, the generated web version files and the README at the
 * new version without manual edits.
 * @invariant package.json is read, never written. Only the declared artifacts
 * below are rewritten, and every write is skipped when the content is unchanged.
 * @tests tests/release-metadata-sync.test.js
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readText(file) {
  return readFileSync(file, "utf8");
}

function writeIfChanged(file, next, changed, root) {
  if (!existsSync(file)) return;
  const previous = readText(file);
  if (previous === next) return;
  writeFileSync(file, next, "utf8");
  changed.push(path.relative(root, file).split(path.sep).join("/"));
}

function syncServerJson(root, version, changed) {
  const file = path.join(root, "server.json");
  if (!existsSync(file)) return;
  const manifest = JSON.parse(readText(file));
  manifest.version = version;
  if (Array.isArray(manifest.packages)) {
    for (const entry of manifest.packages) {
      if (entry && typeof entry === "object") entry.version = version;
    }
  }
  writeIfChanged(file, `${JSON.stringify(manifest, null, 2)}\n`, changed, root);
}

function syncIndexJs(root, version, changed) {
  const file = path.join(root, "index.js");
  const next = readText(file).replace(
    /(name:\s*"@programinglive\/dev-workflow",\s*\r?\n\s*version:\s*")\d+\.\d+\.\d+(")/,
    `$1${version}$2`,
  );
  writeIfChanged(file, next, changed, root);
}

function syncHowToUse(root, version, changed) {
  const file = path.join(root, "web", "lib", "how-to-use-data.ts");
  if (!existsSync(file)) return;
  const next = readText(file).replace(
    /@programinglive\/dev-workflow@\d+\.\d+\.\d+/g,
    `@programinglive/dev-workflow@${version}`,
  );
  writeIfChanged(file, next, changed, root);
}

function syncReadmeVersion(root, version, changed) {
  const file = path.join(root, "README.md");
  if (!existsSync(file)) return;
  const next = readText(file).replace(
    /(<!-- VERSION -->)\s*\d+\.\d+\.\d+\s*(<!-- \/VERSION -->)/,
    `$1${version}$2`,
  );
  writeIfChanged(file, next, changed, root);
}

function runGenerator(root, relative, changed) {
  const script = path.join(root, relative);
  if (!existsSync(script)) return;
  const file = relative.endsWith("generate-docs-data.mjs")
    ? path.join(root, "web", "lib", "catalog.generated.ts")
    : path.join(root, "web", "lib", "version.generated.ts");
  const before = existsSync(file) ? readText(file) : "";
  execFileSync(process.execPath, [script], { cwd: root, stdio: "ignore" });
  if (!existsSync(file)) return;
  if (readText(file) !== before) changed.push(path.relative(root, file).split(path.sep).join("/"));
}

function runReadmeSync(root, changed) {
  const script = path.join(root, "scripts", "sync-readme-counts.mjs");
  if (!existsSync(script)) return;
  const file = path.join(root, "README.md");
  const before = existsSync(file) ? readText(file) : "";
  execFileSync(process.execPath, [script], { cwd: root, stdio: "ignore" });
  if (existsSync(file) && readText(file) !== before) changed.push("README.md");
}

/**
 * Rewrite every release artifact to the version declared in package.json.
 *
 * `runGenerators` is false in fixtures, where the repository-specific
 * generators (web catalog, README tool counts) are not available.
 */
export function syncReleaseMetadata({ root = ROOT, runGenerators = true } = {}) {
  const version = JSON.parse(readText(path.join(root, "package.json"))).version;
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`package.json has an invalid version: ${version}`);
  }
  const changed = [];
  syncServerJson(root, version, changed);
  syncIndexJs(root, version, changed);
  syncHowToUse(root, version, changed);
  syncReadmeVersion(root, version, changed);
  if (runGenerators) {
    runGenerator(root, "web/scripts/generate-docs-data.mjs", changed);
    runGenerator(root, "web/scripts/generate-version.mjs", changed);
    runReadmeSync(root, changed);
  }
  return { version, changed };
}

/**
 * Report artifacts that still disagree with package.json without writing.
 */
export function checkReleaseMetadata({ root = ROOT } = {}) {
  const version = JSON.parse(readText(path.join(root, "package.json"))).version;
  const findings = [];
  const serverFile = path.join(root, "server.json");
  if (existsSync(serverFile)) {
    const manifest = JSON.parse(readText(serverFile));
    if (manifest.version !== version) {
      findings.push(`server.json version ${manifest.version} is not ${version}`);
    }
    for (const [index, entry] of (manifest.packages || []).entries()) {
      if (entry && entry.version !== version) {
        findings.push(`server.json packages[${index}].version is not ${version}`);
      }
    }
  }
  const indexFile = path.join(root, "index.js");
  if (existsSync(indexFile)) {
    const match = /name:\s*"@programinglive\/dev-workflow",\s*\r?\n\s*version:\s*"(\d+\.\d+\.\d+)"/.exec(
      readText(indexFile),
    );
    if (match && match[1] !== version) findings.push(`index.js version ${match[1]} is not ${version}`);
  }
  const howToFile = path.join(root, "web", "lib", "how-to-use-data.ts");
  if (existsSync(howToFile)) {
    for (const match of readText(howToFile).matchAll(/@programinglive\/dev-workflow@(\d+\.\d+\.\d+)/g)) {
      if (match[1] !== version) findings.push(`how-to-use-data.ts references ${match[1]}, not ${version}`);
    }
  }
  const readmeFile = path.join(root, "README.md");
  if (existsSync(readmeFile)) {
    const match = /<!-- VERSION -->\s*(\d+\.\d+\.\d+)\s*<!-- \/VERSION -->/.exec(readText(readmeFile));
    if (match && match[1] !== version) {
      findings.push(`README.md version marker is ${match[1]}, not ${version}`);
    }
  }
  return { version, ok: findings.length === 0, findings };
}

function main(argv) {
  const check = argv.includes("--check");
  const rootFlag = argv.indexOf("--root");
  const root = rootFlag > -1 && argv[rootFlag + 1] ? path.resolve(argv[rootFlag + 1]) : ROOT;
  if (check) {
    const result = checkReleaseMetadata({ root });
    if (result.ok) {
      console.log(`Release metadata is in sync with ${result.version}.`);
      return 0;
    }
    console.error("Release metadata drift detected:");
    for (const finding of result.findings) console.error(` - ${finding}`);
    return 1;
  }
  const result = syncReleaseMetadata({ root, runGenerators: root === ROOT });
  console.log(
    result.changed.length
      ? `Release metadata synced to ${result.version}: ${result.changed.join(", ")}`
      : `Release metadata already in sync at ${result.version}.`,
  );
  return 0;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  process.exitCode = main(process.argv.slice(2));
}
