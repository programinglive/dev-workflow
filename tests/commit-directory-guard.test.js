import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { expandCommitPaths } from "../tools/handler-modules/commit-paths.js";
import { parseStatusEntries } from "../git-helpers.js";

describe("expandCommitPaths", () => {
  test("keeps an exact file", () => {
    const result = expandCommitPaths(["src/a.js"], { changedPaths: ["src/a.js"], foreignPaths: [] });
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js"]);
  });

  test("a directory becomes the changed files under it", () => {
    const result = expandCommitPaths(["src"], {
      changedPaths: ["src/a.js", "src/b.js", "docs/x.md"],
      foreignPaths: [],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js", "src/b.js"]);
  });

  test("a directory drops files that are foreign", () => {
    const result = expandCommitPaths(["src"], {
      changedPaths: ["src/a.js", "src/billing.yaml"],
      foreignPaths: ["src/billing.yaml"],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.paths, ["src/a.js"]);
  });

  test("a directory with only foreign work is refused", () => {
    const result = expandCommitPaths(["src"], {
      changedPaths: ["src/billing.yaml"],
      foreignPaths: ["src/billing.yaml"],
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /another session/);
  });

  test("an unknown path is refused", () => {
    const result = expandCommitPaths(["nowhere"], { changedPaths: ["src/a.js"], foreignPaths: [] });
    assert.equal(result.ok, false);
  });
});

describe("parseStatusEntries handles git quoting", () => {
  test("unquotes a path with a space", () => {
    const entries = parseStatusEntries(' M "src/a b.js"');
    assert.deepEqual(entries, [{ code: "M", path: "src/a b.js" }]);
  });

  test("keeps the destination of a rename", () => {
    const entries = parseStatusEntries("R  src/old.js -> src/new.js");
    assert.deepEqual(entries, [{ code: "R", path: "src/new.js" }]);
  });

  test("unquotes a rename destination", () => {
    const entries = parseStatusEntries('R  "src/old a.js" -> "src/new b.js"');
    assert.deepEqual(entries, [{ code: "R", path: "src/new b.js" }]);
  });
});