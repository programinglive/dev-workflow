import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { findProjectRoot } from "../workflow-state.js";

/**
 * The home directory is a boundary, not a project container.
 *
 * On Windows `os.tmpdir()` is `%USERPROFILE%\AppData\Local\Temp`, so a stray
 * `package.json` in the profile (global tooling) used to make every temporary
 * work directory resolve to one shared project bucket. Unrelated tasks then
 * shared a state file and their locks collided.
 */

test("findProjectRoot does not climb past home into a stray ancestor package.json", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "dwf-home-boundary-"));
  try {
    const home = path.join(root, "home");
    const work = path.join(home, "Documents", "notes");
    await mkdir(work, { recursive: true });
    // A marker ABOVE home must never become the project root for work under home.
    await writeFile(path.join(root, "package.json"), '{"dependencies":{}}\n');
    // The profile's own stray package.json is the real-world trigger.
    await writeFile(path.join(home, "package.json"), '{"dependencies":{}}\n');

    assert.equal(findProjectRoot(work, { homeDir: home }), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("findProjectRoot still detects a real checkout under home", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "dwf-home-repo-"));
  try {
    const home = path.join(root, "home");
    const repo = path.join(home, "code", "app");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await writeFile(path.join(home, "package.json"), '{"dependencies":{}}\n');

    assert.equal(findProjectRoot(repo, { homeDir: home }), repo);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("findProjectRoot still treats home itself as the project when it is the workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "dwf-home-self-"));
  try {
    const home = path.join(root, "home");
    await mkdir(home, { recursive: true });
    await writeFile(path.join(home, "package.json"), '{"name":"dotfiles"}\n');

    assert.equal(findProjectRoot(home, { homeDir: home }), home);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
