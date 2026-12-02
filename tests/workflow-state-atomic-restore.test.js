import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { restoreFocusBindingSnapshot } from "../workflow-state.js";

let dir;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("focus binding restore", () => {
  test("writes the binding atomically and leaves no temporary file behind", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "devwf-focus-restore-"));
    const file = path.join(dir, "focus-binding.json");
    const raw = JSON.stringify({ focusId: 12, boundAt: new Date().toISOString() });

    const result = await restoreFocusBindingSnapshot({ applicable: true, baseDir: dir, focusId: 12, file, raw });
    assert.equal(result.ok, true);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).focusId, 12);
    assert.equal(
      readdirSync(dir).filter((name) => name.includes(".tmp.")).length,
      0,
      "an atomic write must rename its temporary file away",
    );
  });
});