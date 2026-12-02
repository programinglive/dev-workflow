import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCooperativeTakeover, withRequestLock } from "../index.js";
import { getActiveProjectDir, setActiveProjectDir } from "../exec.js";
import { projectLockDir, TAKEOVER_REQUEST_FILENAME } from "../process-lock.js";

let dir;

afterEach(() => {
  setActiveProjectDir("");
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function writeTakeoverRequest(stateFile) {
  const lockDir = projectLockDir(stateFile);
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(
    path.join(lockDir, TAKEOVER_REQUEST_FILENAME),
    JSON.stringify({ ownerPid: process.pid, requesterPid: 4242, reason: "test takeover", requestedAt: Date.now() }),
  );
  return lockDir;
}

describe("runCooperativeTakeover", () => {
  test("runs the drop with the task's own project directory, not the global one", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "devwf-takeover-"));
    const stateFile = path.join(dir, "workflow-state.json");
    writeFileSync(stateFile, "{}");
    writeTakeoverRequest(stateFile);

    // A concurrent request has already pointed the global at another repo.
    setActiveProjectDir(path.join(dir, "other-session-repo"));

    const seen = [];
    const state = {
      stateFile,
      state: { projectDir: path.join(dir, "task-repo"), taskDescription: "task", currentPhase: "coding" },
    };

    const result = await runCooperativeTakeover(state, {
      dropTask: async () => {
        seen.push(getActiveProjectDir());
        return { ok: true };
      },
    });

    assert.equal(result.ok, true);
    assert.equal(seen.length, 1);
    assert.equal(seen[0], path.join(dir, "task-repo"));
    // The previous global value is restored, so the next request is unaffected.
    assert.equal(getActiveProjectDir(), path.join(dir, "other-session-repo"));
  });

  test("a concurrent request keeps its directory while the takeover is queued", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "devwf-takeover-race-"));
    const stateFile = path.join(dir, "workflow-state.json");
    writeFileSync(stateFile, "{}");
    writeTakeoverRequest(stateFile);

    const requestDir = path.join(dir, "request-repo");
    const taskDir = path.join(dir, "task-repo");
    const seen = [];
    let releaseRequest;
    const gate = new Promise((resolve) => { releaseRequest = resolve; });

    const runningRequest = withRequestLock(async () => {
      setActiveProjectDir(requestDir);
      await gate;
      seen.push(getActiveProjectDir());
    });

    const takeover = runCooperativeTakeover(
      { stateFile, state: { projectDir: taskDir, taskDescription: "task", currentPhase: "coding" } },
      { dropTask: async () => { seen.push(getActiveProjectDir()); } },
    );

    // The takeover must wait for the request lock instead of mutating the global.
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(getActiveProjectDir(), requestDir);

    releaseRequest();
    await Promise.all([runningRequest, takeover]);

    assert.deepEqual(seen, [requestDir, taskDir]);
    assert.equal(getActiveProjectDir(), requestDir);
  });

  test("does nothing when there is no takeover request", async () => {    dir = mkdtempSync(path.join(tmpdir(), "devwf-takeover-idle-"));
    const stateFile = path.join(dir, "workflow-state.json");
    writeFileSync(stateFile, "{}");
    mkdirSync(projectLockDir(stateFile), { recursive: true });

    let called = 0;
    const result = await runCooperativeTakeover(
      { stateFile, state: { projectDir: dir, taskDescription: "task", currentPhase: "coding" } },
      { dropTask: async () => { called += 1; } },
    );

    assert.equal(result.skipped, true);
    assert.equal(called, 0);
  });
});