import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { acquireReleaseLock, readReleaseLock } from "../tools/release-lock.js";

let repo;

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "devwf-release-lock-"));
  mkdirSync(path.join(repo, ".git"));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("acquireReleaseLock", () => {
  test("refuses an empty sessionId instead of inventing 'unknown'", () => {
    const result = acquireReleaseLock({ projectDir: repo, tag: "v1.0.0", sessionId: "  " });
    assert.equal(result.ok, false);
    assert.match(result.error, /sessionId/i);
  });

  test("exactly one of two different sessions wins", () => {
    const first = acquireReleaseLock({ projectDir: repo, tag: "v1.0.0", sessionId: "ses_a" });
    const second = acquireReleaseLock({ projectDir: repo, tag: "v1.0.0", sessionId: "ses_b" });

    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    assert.equal(second.holder.sessionId, "ses_a");
    assert.equal(readReleaseLock(repo).sessionId, "ses_a");
  });

  test("the same session may refresh its own lock", () => {
    const first = acquireReleaseLock({ projectDir: repo, tag: "v1.0.0", sessionId: "ses_a" });
    const again = acquireReleaseLock({ projectDir: repo, tag: "v1.0.1", sessionId: "ses_a" });
    assert.equal(first.ok, true);
    assert.equal(again.ok, true);
    assert.equal(readReleaseLock(repo).tag, "v1.0.1");
  });

  test("an expired lock can be reclaimed", () => {
    writeFileSync(
      path.join(repo, ".git", "devwf-release.lock.json"),
      JSON.stringify({
        sessionId: "ses_dead",
        tag: "v0.9.0",
        acquiredAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        expiresAt: new Date(Date.now() - 60 * 1000).toISOString(),
      }),
    );

    const result = acquireReleaseLock({ projectDir: repo, tag: "v1.0.0", sessionId: "ses_b" });
    assert.equal(result.ok, true);
    assert.equal(readReleaseLock(repo).sessionId, "ses_b");
  });

  test("two reclaimers of a stale lock never both win", () => {
    for (let round = 0; round < 50; round += 1) {
      const dir = mkdtempSync(path.join(tmpdir(), `devwf-stale-${round}-`));
      mkdirSync(path.join(dir, ".git"));
      try {
        writeFileSync(
          path.join(dir, ".git", "devwf-release.lock.json"),
          JSON.stringify({
            sessionId: "ses_dead",
            expiresAt: new Date(Date.now() - 1000).toISOString(),
          }),
        );
        const a = acquireReleaseLock({ projectDir: dir, tag: "v1.0.0", sessionId: `ses_a_${round}` });
        const b = acquireReleaseLock({ projectDir: dir, tag: "v1.0.0", sessionId: `ses_b_${round}` });
        assert.equal([a.ok, b.ok].filter(Boolean).length, 1, `round ${round}: exactly one winner`);
        assert.equal([a.ok, b.ok].filter((ok) => ok === false).length, 1, `round ${round}: one loser`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});