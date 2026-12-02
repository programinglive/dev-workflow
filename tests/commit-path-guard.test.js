import { test, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { normalizeCommitPaths } from "../tools/handler-modules/commit-paths.js";

const root = path.resolve("C:/repo");

function run(paths) {
  return normalizeCommitPaths(paths, { repoRoot: root });
}

describe("normalizeCommitPaths", () => {
  test("accepts plain relative paths", () => {
    const result = run(["src/a.js", "docs/readme.md"]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js", "docs/readme.md"]);
  });

  test("normalises backslashes and a leading ./", () => {
    const result = run([".\\src\\a.js", "./docs/b.md"]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js", "docs/b.md"]);
  });

  test("collapses an internal segment without leaving the repo", () => {
    const result = run(["src/nested/../a.js"]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js"]);
  });

  test("rejects the whole-tree pathspec '.'", () => {
    const result = run(["."]);
    assert.equal(result.ok, false);
    assert.match(result.error, /whole-tree|absolute|pathspec|glob/i);
  });

  test("rejects the git pathspec ':/'", () => {
    const result = run([":/"]);
    assert.equal(result.ok, false);
  });

  test("rejects magic pathspec syntax ':(glob)'", () => {
    const result = run([":(glob)**/*.js"]);
    assert.equal(result.ok, false);
  });

  test("rejects parent traversal", () => {
    const result = run(["../outside/file.js"]);
    assert.equal(result.ok, false);
  });

  test("rejects wide globs", () => {
    const result = run(["src/*.js"]);
    assert.equal(result.ok, false);
  });

  test("rejects an absolute path outside the repository", () => {
    const result = run(["C:/other/place/file.js"]);
    assert.equal(result.ok, false);
  });

  test("converts an absolute path inside the repository to a relative one", () => {
    const result = run(["C:/repo/src/a.js"]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js"]);
  });

  test("ignores blank entries", () => {
    const result = run(["", "  ", "src/a.js"]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js"]);
  });
});