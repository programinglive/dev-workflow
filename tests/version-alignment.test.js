import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (relative) => readFileSync(new URL(relative, root), "utf8");

const pkg = JSON.parse(read("package.json"));
const expected = pkg.version;

describe("release version alignment", () => {
  test("server.json advertises the package version", () => {
    const server = JSON.parse(read("server.json"));
    assert.equal(server.version, expected);
    const packages = Array.isArray(server.packages) ? server.packages : [];
    assert.ok(packages.length > 0, "server.json must declare at least one package");
    for (const entry of packages) {
      assert.equal(entry.version, expected, `server.json package ${entry.identifier} is stale`);
    }
  });

  test("the MCP server identifies itself with the package version", () => {
    const index = read("index.js");
    assert.match(index, new RegExp(`version:\\s*["']${expected.replace(/\./g, "\\.")}["']`));
  });

  test("the generated website catalog carries the package version", () => {
    const catalog = read("web/lib/catalog.generated.ts");
    assert.match(catalog, new RegExp(`"version":\\s*"${expected.replace(/\./g, "\\.")}"`));
  });
});