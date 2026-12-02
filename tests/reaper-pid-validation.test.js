import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { verifyProcessIdentity, createMachineController } from "../monitor-server/session-reaper.js";

function sessionWithPid(pid) {
  return { owner: { pid } };
}

describe("verifyProcessIdentity rejects unusable PIDs", () => {
  for (const pid of [0, -1, 1, 1.5, "abc", null, undefined]) {
    test(`pid ${JSON.stringify(pid)} is OWNER_MISSING`, () => {
      const result = verifyProcessIdentity(sessionWithPid(pid), { isAlive: () => true });
      assert.equal(result.ok, false);
      assert.equal(result.code, "OWNER_MISSING");
    });
  }

  test("a normal PID is accepted", () => {
    const result = verifyProcessIdentity(sessionWithPid(1234), { isAlive: () => true });
    assert.equal(result.ok, true);
  });
});

describe("waitForExit never passes an invalid PID to the OS", () => {
  test("pid 0 is refused before the adapter is called", async () => {
    let called = 0;
    const controller = createMachineController({
      machine: "test",
      adapters: {
        requestStop: async () => ({ ok: true }),
        waitForExit: async () => {
          called += 1;
          return { ok: true };
        },
      },
    });
    const result = await controller.waitForExit({ owner: { pid: 0 }, machine: "test" });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "OWNER_MISSING");
    assert.equal(called, 0);
  });
});