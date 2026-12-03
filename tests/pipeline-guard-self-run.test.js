import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { checkActivePipelinesBeforeRelease } from "../tools/pipeline-guard.js";

const originalRunId = process.env.GITHUB_RUN_ID;

afterEach(() => {
  if (originalRunId === undefined) delete process.env.GITHUB_RUN_ID;
  else process.env.GITHUB_RUN_ID = originalRunId;
});

function fakeExec(pipelines) {
  return (cmd, args) => {
    if (cmd === "git") return "git@github.com:programinglive/dev-workflow.git\n";
    if (cmd === "gh") return JSON.stringify(pipelines);
    throw new Error(`unexpected ${cmd} ${args?.join(" ")}`);
  };
}

describe("pipeline guard ignores its own workflow", () => {
  test("the currently running GitHub workflow does not block a release", () => {
    process.env.GITHUB_RUN_ID = "47050782832";
    const result = checkActivePipelinesBeforeRelease({
      projectDir: ".",
      execFileSyncFn: fakeExec([
        { databaseId: 47050782832, status: "in_progress", headBranch: "ci/macos-runner", url: "x" },
      ]),
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.active, []);
  });

  test("another active workflow still blocks the release", () => {
    process.env.GITHUB_RUN_ID = "111";
    const result = checkActivePipelinesBeforeRelease({
      projectDir: ".",
      execFileSyncFn: fakeExec([
        { databaseId: 222, status: "in_progress", headBranch: "other", url: "x" },
      ]),
    });
    assert.equal(result.ok, false);
    assert.equal(result.active.length, 1);
  });
});