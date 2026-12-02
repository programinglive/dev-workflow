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

  test("every leg runs on the self-hosted bw-tools runner", () => {
    assert.equal(matrixJob.with.runner, '["self-hosted","linux","bw-tools"]');
  });

  test("fork pull requests never execute on the self-hosted runner", () => {
    assert.match(matrixJob.if, /github\.event_name != 'pull_request'/);
    assert.match(matrixJob.if, /head\.repo\.full_name == github\.repository/);
  });

  test("the workflow keeps read-only permissions", () => {
    assert.deepEqual(workflow.permissions, { contents: "read" });
  });

  test("the deployment notice waits for every matrix leg", () => {
    assert.equal(workflow.jobs["deployment-notice"].needs, "test");
  });

  test("the remote dependency cache stays off on bw-tools", () => {
    assert.equal(matrixJob.with.cache, "");
  });
});