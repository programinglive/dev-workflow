import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createPairingChallenge,
  verifyPairingChallenge,
  validateDeviceToken,
  getPairedDevices,
  resetPairingStore,
} from "../pairing/challenge.js";

const SERVER = "http://127.0.0.1:3100";

describe("pairing challenge hardening", () => {
  beforeEach(() => {
    resetPairingStore();
  });

  test("verification codes are 3-3 digits and differ between challenges", () => {
    const a = createPairingChallenge({ serverUrl: SERVER });
    const b = createPairingChallenge({ serverUrl: SERVER });
    assert.match(a.verificationCode, /^\d{3}-\d{3}$/);
    assert.match(b.verificationCode, /^\d{3}-\d{3}$/);
    assert.notEqual(a.verificationCode, b.verificationCode);
  });

  test("a challenge locks after five failed attempts and stays locked", () => {
    const ch = createPairingChallenge({ serverUrl: SERVER });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const outcome = verifyPairingChallenge({ challengeId: ch.challengeId, nonce: "wrong", providedCode: ch.verificationCode });
      assert.equal(outcome.ok, false);
      assert.match(outcome.error, /mismatch/i);
    }

    const fifth = verifyPairingChallenge({ challengeId: ch.challengeId, nonce: "wrong", providedCode: ch.verificationCode });
    assert.equal(fifth.ok, false);
    assert.match(fifth.error, /locked/i);

    // The correct nonce and code must not unlock it.
    const afterLock = verifyPairingChallenge({
      challengeId: ch.challengeId,
      nonce: ch.nonce,
      providedCode: ch.verificationCode,
    });
    assert.equal(afterLock.ok, false);
    assert.match(afterLock.error, /locked/i);
  });

  test("a wrong verification code also counts against the limit", () => {
    const ch = createPairingChallenge({ serverUrl: SERVER });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      verifyPairingChallenge({ challengeId: ch.challengeId, nonce: ch.nonce, providedCode: "000-000" });
    }
    const outcome = verifyPairingChallenge({ challengeId: ch.challengeId, nonce: ch.nonce, providedCode: ch.verificationCode });
    assert.equal(outcome.ok, false);
    assert.match(outcome.error, /locked/i);
  });

  test("the raw device token is not stored, only its hash", () => {
    const ch = createPairingChallenge({ serverUrl: SERVER });
    const outcome = verifyPairingChallenge({
      challengeId: ch.challengeId,
      nonce: ch.nonce,
      providedCode: ch.verificationCode,
      requestedScopes: ["monitor:read", "governance:approve"],
    });
    assert.equal(outcome.ok, true);

    const listed = getPairedDevices();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].deviceToken, undefined);
    assert.equal(JSON.stringify(listed).includes(outcome.deviceToken), false);
  });

  test("the hashed token validates and a modified token does not", () => {
    const ch = createPairingChallenge({ serverUrl: SERVER });
    const outcome = verifyPairingChallenge({
      challengeId: ch.challengeId,
      nonce: ch.nonce,
      providedCode: ch.verificationCode,
    });

    const good = validateDeviceToken(outcome.deviceToken);
    assert.equal(good.ok, true);
    assert.equal(good.deviceId, outcome.deviceId);
    assert.deepEqual(good.scopes, ["monitor:read"]);

    const bad = validateDeviceToken(outcome.deviceToken.slice(0, -1));
    assert.equal(bad.ok, false);
    assert.match(bad.error, /invalid/i);
  });
});