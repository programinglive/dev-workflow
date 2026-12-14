import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { releaseLocalClaim } from "../claim-view.js";
import { handleReleaseClaim } from "../tools/handler-modules/workflow-handlers.js";

/**
 * Batch 5 hardening regressions: release_claim must not close the caller's own
 * live claim. Friction observed 14 December 2026 when the CLI drain flipped
 * this session's own state file phase by accident.
 */

function orphanWorkspace(key = "ses_orphan", overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "dwf-b5-claim-"));
  const usersDir = path.join(root, "projects", "demo", "users", "shared");
  mkdirSync(usersDir, { recursive: true });
  const file = path.join(usersDir, `workflow-state.${key}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      currentPhase: "coding",
      taskDescription: "Orphaned work from a dead process",
      ...overrides,
    }),
  );
  return { root, file };
}

test("releaseLocalClaim skips the caller's own live claim unless allowOwn", () => {
  const { file } = orphanWorkspace("ses_orphan");

  const skipped = releaseLocalClaim({
    stateFile: file,
    sessionKey: "ses_orphan",
    ownSessionKey: "ses_orphan",
  });
  assert.equal(skipped.released, false, "the own claim is not an orphan");
  assert.equal(readFileSync(file, "utf8") && JSON.parse(readFileSync(file, "utf8")).currentPhase, "coding");

  const allowed = releaseLocalClaim({
    stateFile: file,
    sessionKey: "ses_orphan",
    ownSessionKey: "ses_orphan",
    allowOwn: true,
  });
  assert.equal(allowed.released, true);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).currentPhase, "closed");
});

test("handleReleaseClaim refuses the caller's own claim without includeOwn", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "dwf-b5-handler-"));
  const usersDir = path.join(root, "projects", "demo", "users", "default");
  mkdirSync(usersDir, { recursive: true });
  const file = path.join(usersDir, "workflow-state.ses_own.json");
  writeFileSync(file, JSON.stringify({ currentPhase: "coding", taskDescription: "Own live work" }));
  const ws = { stateFile: file, _sessionKey: () => ({ key: "ses_own" }) };

  const refused = await handleReleaseClaim({ sessionKey: "ses_own" }, ws);
  assert.match(refused.content[0].text, /belongs to this session/i);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).currentPhase, "coding", "the own claim stays untouched");

  const forced = await handleReleaseClaim({ sessionKey: "ses_own", includeOwn: true }, ws);
  assert.match(forced.content[0].text, /Claim released/i);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).currentPhase, "closed");
});

test("handleReleaseClaim still releases a genuine orphan claim", async () => {
  const { file } = orphanWorkspace("ses_dead");
  const ws = { stateFile: file, _sessionKey: () => ({ key: "ses_live" }) };

  const res = await handleReleaseClaim({ sessionKey: "ses_dead" }, ws);
  assert.match(res.content[0].text, /Claim released/i);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).currentPhase, "closed");
});