import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const compose = readFileSync(new URL("../docker-compose.yml", import.meta.url), "utf8");

test("Postgres is not published on every interface", () => {
  assert.equal(/-\s*"5432:5432"/.test(compose), false);
  assert.match(compose, /-\s*"127\.0\.0\.1:5432:5432"/);
});