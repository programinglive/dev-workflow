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
    const setup = matrixJob.steps.find((step) => step.name.startsWith("Set up Node"));
    assert.equal(setup.with["node-version"], "${{ matrix.node }}");
  });

  test("every leg runs on the self-hosted bw-tools runner", () => {
    assert.deepEqual(matrixJob["runs-on"], ["self-hosted", "linux", "bw-tools"]);
  });

  test("the inline steps keep the standard checks", () => {
    const runs = matrixJob.steps.map((step) => step.run).filter(Boolean);
    assert.ok(runs.includes("npm run ci:test"), "missing the test/lint/security command");
    assert.ok(runs.includes("npm run ci:build"), "missing the server build");
    assert.ok(runs.includes("npm run build --prefix web"), "missing the web build");
    assert.ok(runs.some((run) => /npm audit --omit=dev/.test(run)), "missing the production audit");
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

  test("the deployment notice waits for every matrix leg", () => {
    assert.equal(workflow.jobs["deployment-notice"].needs, "test");
  });

  test("the remote dependency cache stays off on bw-tools", () => {
    const setup = matrixJob.steps.find((step) => step.name.startsWith("Set up Node"));
    assert.equal(setup.with.cache, "");
  });
});