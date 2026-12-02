import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");

const source = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const workflow = yaml.load(source);
const matrixJob = workflow.jobs.test;

describe("CI workflow hardening", () => {
  test("the workflow is valid YAML with the expected jobs", () => {
    assert.ok(workflow.jobs.test);
    assert.ok(workflow.jobs["deployment-notice"]);
  });

  test("runs the suite on Node 20, 22 and 24", () => {
    assert.deepEqual(matrixJob.strategy.matrix.node, ["20", "22", "24"]);
    assert.equal(matrixJob.strategy["fail-fast"], false);
    assert.equal(matrixJob.with["node-version"], "${{ matrix.node }}");
  });

  test("pull requests never run on the self-hosted runner", () => {
    const runner = matrixJob.with.runner;
    assert.match(runner, /github\.event_name == 'pull_request'/);
    assert.match(runner, /ubuntu-latest/);
    assert.match(runner, /self-hosted/);
    // Hosted runner is the true branch, self-hosted only the fallback.
    assert.ok(
      runner.indexOf("ubuntu-latest") < runner.indexOf("self-hosted"),
      "the pull_request branch must select the hosted runner first",
    );
  });

  test("the workflow keeps read-only permissions", () => {
    assert.deepEqual(workflow.permissions, { contents: "read" });
  });

  test("the deployment notice waits for every matrix leg", () => {
    assert.equal(workflow.jobs["deployment-notice"].needs, "test");
  });

  test("pull request runs use the dependency cache", () => {
    const cache = matrixJob.with.cache;
    assert.match(cache, /github\.event_name == 'pull_request'/);
    assert.match(cache, /npm/);
  });
});