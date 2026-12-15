import test from "node:test";
import assert from "node:assert/strict";

import { handleToolCall } from "../tools/handlers.js";
import {
  withWorkflowState,
  bindTaskToRepo,
  createGitMock,
  createRequest,
  testUtils,
} from "./test-helpers.js";

/**
 * Release verification must be reproducible on any device.
 *
 * The MCP process inherits optional user-config environment variables from the
 * client (for example DEVWF_MCP_INDEX_CONFIG pointing at the device MCP index).
 * The release command runs `npm test`, so those paths leak into the test run and
 * make a release pass or fail depending on the operator's machine.
 */
test("perform_release runs the release command without device-level DEVWF config", async () => {
  const previous = {
    DEVWF_MCP_INDEX_CONFIG: process.env.DEVWF_MCP_INDEX_CONFIG,
    DEVWF_REPO_SLUG_MAP: process.env.DEVWF_REPO_SLUG_MAP,
    DWF_TEST_CONFIG: process.env.DWF_TEST_CONFIG,
    DEVWF_RELEASE_SENTINEL: process.env.DEVWF_RELEASE_SENTINEL,
  };
  process.env.DEVWF_MCP_INDEX_CONFIG = "C:/device/mcp-index-servers.json";
  process.env.DEVWF_REPO_SLUG_MAP = "C:/device/repo-slug-map.json";
  process.env.DWF_TEST_CONFIG = "C:/device/test-config.json";
  process.env.DEVWF_RELEASE_SENTINEL = "keep-me";

  try {
    await withWorkflowState(async (workflowState) => {
      await bindTaskToRepo(workflowState);
      workflowState.state.currentPhase = "release";
      workflowState.state.commitAndPushCompleted = true;
      workflowState.state.readyCheckCompleted = true;
      workflowState.state.lastPushBranch = "main";
      workflowState.state.lastCommitMessage = "feat: release env hygiene";
      await workflowState.save();

      let releaseEnv = null;
      const execStub = async (command, options = {}) => {
        if (command === "git status --porcelain") {
          return { stdout: "" };
        }
        if (String(command).startsWith("npm run release")) {
          releaseEnv = options.env || null;
          return { stdout: "" };
        }
        return { stdout: "" };
      };

      const gitMock = createGitMock({
        getLastCommitMessage: async () => "feat: release env hygiene",
      });

      const response = await handleToolCall({
        request: createRequest("perform_release", {
          command: "npm run release:patch",
          releaseType: "patch",
          releaseNotes: "Release env hygiene",
        }),
        normalizeRequestArgs: (args) => ({ args, error: null }),
        workflowState,
        exec: execStub,
        git: gitMock,
        utils: testUtils,
      });

      assert.ok(
        releaseEnv,
        `release command must receive an explicit env; response: ${response.content[0].text}`,
      );
      assert.equal(releaseEnv.DEVWF_MCP_INDEX_CONFIG, undefined);
      assert.equal(releaseEnv.DEVWF_REPO_SLUG_MAP, undefined);
      assert.equal(releaseEnv.DWF_TEST_CONFIG, undefined);
      assert.equal(releaseEnv.DEVWF_RELEASE_SENTINEL, "keep-me");
    });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
