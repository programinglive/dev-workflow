import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createPairingChallenge,
  verifyPairingChallenge,
  validateDeviceToken,
  revokeDevice,
  configurePairingStore,
  resetPairingStore,
} from "../pairing/challenge.js";

let dir;
let storeFile;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "devwf-pairing-store-"));
  storeFile = path.join(dir, "paired-devices.json");
  configurePairingStore({ path: storeFile });
  resetPairingStore();
});

afterEach(() => {
  resetPairingStore();
  rmSync(dir, { recursive: true, force: true });
});

describe("paired device persistence", () => {
  test("a paired device survives a simulated restart", () => {
    const challenge = createPairingChallenge({ serverUrl: "http://127.0.0.1:3100" });
    const paired = verifyPairingChallenge({
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      providedCode: challenge.verificationCode,
    });
    assert.equal(paired.ok, true);

    // Simulate a monitor restart: memory is dropped and the store is re-read.
    configurePairingStore({ path: storeFile });

    const restored = validateDeviceToken(paired.deviceToken);
    assert.equal(restored.ok, true);
    assert.equal(restored.deviceId, paired.deviceId);
    assert.deepEqual(restored.scopes, ["monitor:read"]);
  });

  test("the store contains hashes only, never the raw token", () => {
    const challenge = createPairingChallenge({
      serverUrl: "http://127.0.0.1:3100",
      requestedScopes: ["governance:approve"],
    });
    const paired = verifyPairingChallenge({
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      providedCode: challenge.verificationCode,
    });

    const raw = readFileSync(storeFile, "utf8");
    assert.equal(raw.includes(paired.deviceToken), false, "the raw token must not be written");
    const store = JSON.parse(raw);
    assert.equal(store.devices.length, 1);
    assert.match(store.devices[0].deviceTokenHash, /^[a-f0-9]{64}$/);
    assert.deepEqual(store.devices[0].scopes, ["governance:approve"]);
  });

  test("a revoked device stays revoked across a restart", () => {
    const challenge = createPairingChallenge({ serverUrl: "http://127.0.0.1:3100" });
    const paired = verifyPairingChallenge({
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      providedCode: challenge.verificationCode,
    });
    assert.equal(revokeDevice(paired.deviceId), true);

    configurePairingStore({ path: storeFile });

    const restored = validateDeviceToken(paired.deviceToken);
    assert.equal(restored.ok, false);
    assert.match(restored.error, /revoked/i);
  });

  test("an unreadable store starts empty instead of crashing", () => {
    const broken = path.join(dir, "broken.json");
    configurePairingStore({ path: broken });
    assert.equal(validateDeviceToken("tok_anything").ok, false);
  });
});
