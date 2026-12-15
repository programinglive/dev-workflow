import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  syncReleaseMetadata,
  checkReleaseMetadata,
} from "../scripts/sync-release-metadata.mjs";

/**
 * @zettly-code DWF-RELEASE-METADATA-001
 * @purpose Prove the postbump sync rewrites every version-pinned artifact and is
 * safe to run twice, so a release commit never ships a stale derived version.
 */
function fixture(version) {
  const root = mkdtempSync(path.join(tmpdir(), "release-metadata-"));
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version }));
  writeFileSync(
    path.join(root, "server.json"),
    `${JSON.stringify({ version, packages: [{ identifier: "@programinglive/dev-workflow", version }] }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(root, "index.js"),
    `export const server = new Server(\n  {\n    name: "@programinglive/dev-workflow",\n    version: "${version}",\n  },\n);\n\nconst unrelated = { version: "9.9.9" };\n`,
  );
  mkdirSync(path.join(root, "web", "lib"), { recursive: true });
  writeFileSync(
    path.join(root, "web", "lib", "how-to-use-data.ts"),
    `const output = "+ @programinglive/dev-workflow@${version}\\n";\n`,
  );
  writeFileSync(
    path.join(root, "README.md"),
    `Current release: <!-- VERSION -->${version}<!-- /VERSION -->.\n`,
  );
  return root;
}

function bumpPackage(root, version) {
  const file = path.join(root, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  pkg.version = version;
  writeFileSync(file, JSON.stringify(pkg));
}

test("postbump sync updates every version-pinned artifact", () => {
  const root = fixture("1.2.3");
  try {
    bumpPackage(root, "1.2.4");
    const result = syncReleaseMetadata({ root, runGenerators: false });

    assert.equal(result.version, "1.2.4");
    assert.deepEqual(result.changed.sort(), [
      "README.md",
      "index.js",
      "server.json",
      "web/lib/how-to-use-data.ts",
    ]);

    const server = JSON.parse(readFileSync(path.join(root, "server.json"), "utf8"));
    assert.equal(server.version, "1.2.4");
    assert.equal(server.packages[0].version, "1.2.4");

    const index = readFileSync(path.join(root, "index.js"), "utf8");
    assert.match(index, /version: "1\.2\.4"/);
    assert.match(index, /const unrelated = \{ version: "9\.9\.9" \}/, "unrelated versions must stay untouched");

    const howTo = readFileSync(path.join(root, "web", "lib", "how-to-use-data.ts"), "utf8");
    assert.match(howTo, /dev-workflow@1\.2\.4/);

    assert.match(readFileSync(path.join(root, "README.md"), "utf8"), /<!-- VERSION -->1\.2\.4<!-- \/VERSION -->/);
    assert.equal(checkReleaseMetadata({ root }).ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("postbump sync is idempotent and check reports drift before it runs", () => {
  const root = fixture("1.2.3");
  try {
    bumpPackage(root, "1.2.4");
    const before = checkReleaseMetadata({ root });
    assert.equal(before.ok, false);
    assert.ok(before.findings.length >= 4, "every artifact must report drift");

    syncReleaseMetadata({ root, runGenerators: false });
    const second = syncReleaseMetadata({ root, runGenerators: false });
    assert.deepEqual(second.changed, []);
    assert.equal(checkReleaseMetadata({ root }).ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
