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

  test("the reusable call keeps the standard checks", () => {
    assert.equal(matrixJob.with["test-command"], "npm run ci:test");
    assert.equal(matrixJob.with["lint-command"], "npm run lint");
    assert.equal(matrixJob.with["build-command"], "npm run ci:build");
    assert.equal(matrixJob.with["web-build-command"], "npm run build");
    assert.equal(matrixJob.with["web-dir"], "web");
  });

  test("fork pull requests never execute on the self-hosted runner", () => {
    assert.match(matrixJob.if, /github\.event_name != 'pull_request'/);
    assert.match(matrixJob.if, /head\.repo\.full_name == github\.repository/);
  });

  test("the workflow keeps read-only permissions", () => {
    assert.deepEqual(workflow.permissions, { contents: "read" });
  });

  test("coverage is reported without a threshold gate", () => {
    const coverage = workflow.jobs.coverage;
    assert.ok(coverage, "coverage job is missing");
    assert.equal(coverage.needs, "test");
    const step = coverage.steps.find((s) => s.name === "Run tests with the built-in coverage reporter");
    assert.match(step.run, /--experimental-test-coverage/);
    assert.match(step.run, /tee coverage\.txt/);
    const upload = coverage.steps.find((s) => s.name === "Keep the coverage table");
    assert.equal(upload.with.name, "coverage-report");
  });

  test("the web dashboard is linted and type-checked", () => {
    const web = workflow.jobs["web-quality"];
    assert.ok(web, "web-quality job is missing");
    const lint = web.steps.find((s) => s.name === "Lint the web dashboard");
    const typecheck = web.steps.find((s) => s.name === "Type-check the web dashboard");
    assert.match(lint.run, /npm run lint --prefix web/);
    assert.match(typecheck.run, /tsc --noEmit/);
    assert.equal(typecheck["working-directory"], "web");
  });

  test("every self-hosted job that can run on a pull request has the fork guard", () => {
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const runsOn = JSON.stringify(job["runs-on"] || "");
      if (!runsOn.includes("self-hosted")) continue;
      const pushOnly = /github\.event_name == 'push'/.test(job.if || "");
      if (pushOnly) continue;
      assert.match(
        job.if || "",
        /head\.repo\.full_name == github\.repository/,
        `${name} runs self-hosted code for fork pull requests`,
      );
    }
  });

  test("the workflow never uses pull_request_target", () => {
    assert.equal(/pull_request_target/.test(source), false);
  });

  test("the deployment notice waits for every matrix leg", () => {
    assert.equal(workflow.jobs["deployment-notice"].needs, "test");
  });

  test("the remote dependency cache stays off on bw-tools", () => {
    assert.equal(matrixJob.with.cache, "");
  });
});