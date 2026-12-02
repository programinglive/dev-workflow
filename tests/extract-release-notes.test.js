import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { findReleaseSection } = require("../scripts/extract-release-notes.cjs");

describe("findReleaseSection", () => {
  test("finds a plain heading", () => {
    const content = "# Changelog\n\n## 3.4.0\n\nNotes here.\n\n## 3.3.0\n\nOld.\n";
    const section = findReleaseSection(content, "3.4.0");
    assert.match(section, /^## 3\.4\.0/);
    assert.match(section, /Notes here\./);
    assert.doesNotMatch(section, /Old\./);
  });

  test("finds a markdown-link heading with a date", () => {
    const content =
      "# Changelog\n\n## [3.4.0](https://github.com/x/compare/v3.3.0...v3.4.0) (2026-12-02)\n\nBREAKING notes.\n\n## [3.3.0](https://github.com/x/compare/v3.2.0...v3.3.0) (2026-11-26)\n\nOld.\n";
    const section = findReleaseSection(content, "3.4.0");
    assert.match(section, /^## \[3\.4\.0\]/);
    assert.match(section, /BREAKING notes\./);
    assert.doesNotMatch(section, /Old\./);
  });

  test("returns null for a version that is not present", () => {
    assert.equal(findReleaseSection("## 3.3.0\n\nold\n", "3.4.0"), null);
  });

  test("does not match a longer version prefix", () => {
    assert.equal(findReleaseSection("## 3.4.01\n\nx\n", "3.4.0"), null);
  });
});