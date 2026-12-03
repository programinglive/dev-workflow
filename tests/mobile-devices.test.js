import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  createPairingChallenge,
  verifyPairingChallenge,
  validateDeviceToken,
  getPairedDevices,
  revokeDevice,
  resetPairingStore,
} from "../pairing/challenge.js";

const require = createRequire(import.meta.url);
const { handleDeviceList, handleDeviceRevoke } = require("../monitor-server/mobile-pair-route.cjs");

const engine = { getPairedDevices, revokeDevice };

function pair() {
  const challenge = createPairingChallenge({ serverUrl: "http://127.0.0.1:3100" });
  return verifyPairingChallenge({
    challengeId: challenge.challengeId,
    nonce: challenge.nonce,
    providedCode: challenge.verificationCode,
  });
}

describe("device administration handlers", () => {
  beforeEach(() => {
    resetPairingStore();
  });

  test("the list never exposes a token and includes scopes", async () => {
    const paired = pair();
    const result = await handleDeviceList({ pairingEngine: engine });
    assert.equal(result.status, 200);
    assert.equal(result.body.devices.length, 1);
    const device = result.body.devices[0];
    assert.equal(device.deviceId, paired.deviceId);
    assert.deepEqual(device.scopes, ["monitor:read"]);
    assert.equal(JSON.stringify(result.body).includes(paired.deviceToken), false);
  });

  test("revoking a device stops its token immediately", async () => {
    const paired = pair();
    const result = await handleDeviceRevoke({ body: { deviceId: paired.deviceId }, pairingEngine: engine });
    assert.equal(result.status, 200);
    assert.equal(validateDeviceToken(paired.deviceToken).ok, false);
  });

  test("revoking an unknown device answers 404", async () => {
    const result = await handleDeviceRevoke({ body: { deviceId: "dev_missing" }, pairingEngine: engine });
    assert.equal(result.status, 404);
  });

  test("revoking without a deviceId answers 400", async () => {
    const result = await handleDeviceRevoke({ body: {}, pairingEngine: engine });
    assert.equal(result.status, 400);
  });
});