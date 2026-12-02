import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const dir = new URL("../.github/workflows/", import.meta.url);
const files = readdirSync(dir).filter((name) => name.endsWith(".yml"));

const pin = /^[^\s@]+@[0-9a-f]{40}( # \S+)?$/;

describe("CI actions are pinned to immutable commits", () => {
  for (const file of files) {
    test(`${file} pins every external action`, () => {
      const text = readFileSync(new URL(file, dir), "utf8");
      const uses = [...text.matchAll(/^\s*uses:\s*(\S.*)$/gm)].map((m) => m[1].trim());
      assert.ok(uses.length > 0, `${file} declares no actions`);
      for (const entry of uses) {
        // Local actions and the internal reusable workflow stay on a movable ref
        // by design: we own that repository.
        if (entry.startsWith("./") || entry.startsWith("programinglive/ci-cd")) continue;
        assert.match(entry, pin, `${file} uses an unpinned action: ${entry}`);
      }
    });
  }

  test("the internal reusable workflow keeps its movable tag", () => {
    const ci = readFileSync(new URL("ci.yml", dir), "utf8");
    assert.match(ci, /programinglive\/ci-cd\/\.github\/workflows\/ci-node\.yml@v1/);
  });
});