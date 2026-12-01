import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveBaseSha } from "../tools/handler-modules/git-base-sha.js";

function initRepo(dir) {
  execFileSync("git", ["-C", dir, "init", "--quiet"]);
  execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", dir, "config", "user.name", "Test"]);
  writeFileSync(path.join(dir, "a.txt"), "a");
  execFileSync("git", ["-C", dir, "add", "--", "a.txt"]);
  execFileSync("git", ["-C", dir, "commit", "-m", "init", "--quiet"]);
  return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"]).toString().trim();
}

describe("resolveBaseSha", () => {
  test("returns the HEAD sha of a repository whose path contains spaces", async () => {
    const base = mkdtempSync(path.join(tmpdir(), "devwf base "));
    const dir = path.join(base, "repo with spaces");
    try {
      mkdirSync(dir);
      const sha = initRepo(dir);
      assert.equal(await resolveBaseSha(dir), sha);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("treats shell metacharacters in the path as data, not commands", async () => {
    const base = mkdtempSync(path.join(tmpdir(), "devwf-inject-"));
    const marker = path.join(base, "INJECTED");
    const hostile = `${base}/x"; echo pwned > "${marker}"; "`;
    try {
      const result = await resolveBaseSha(hostile);
      assert.equal(result, null);
      assert.equal(existsSync(marker), false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});