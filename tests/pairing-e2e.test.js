import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  createPairingChallenge,
  verifyPairingChallenge,
  validateDeviceToken,
  resetPairingStore,
} from "../pairing/challenge.js";

const require = createRequire(import.meta.url);
const { handlePairChallengeCreate, handlePairVerify } = require("../monitor-server/mobile-pair-route.cjs");
const { authorizeDeviceRequest } = require("../monitor-server/mobile-auth.cjs");

const engine = { createPairingChallenge, verifyPairingChallenge, validateDeviceToken };

let server;
let base;

before(async () => {
  resetPairingStore();
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : {};

    if (url.pathname === "/api/v1/mobile/pair/challenge") {
      const result = await handlePairChallengeCreate({ body, pairingEngine: engine });
      res.writeHead(result.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(result.body));
    }
    if (url.pathname === "/api/v1/mobile/pair/verify") {
      const result = await handlePairVerify({ body, pairingEngine: engine });
      res.writeHead(result.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(result.body));
    }
    if (url.pathname === "/api/v1/mobile/snapshot") {
      const auth = authorizeDeviceRequest({ req, pairingEngine: engine });
      if (!auth.ok) {
        res.writeHead(auth.status || 401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: auth.error }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, deviceId: auth.deviceId }));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("pairing flow end to end", () => {
  test("challenge created by the monitor is verifiable and its token opens a mobile route", async () => {
    const createRes = await fetch(`${base}/api/v1/mobile/pair/challenge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ serverUrl: base }),
    });
    assert.equal(createRes.status, 200);
    const challenge = await createRes.json();
    assert.equal(challenge.ok, true);
    assert.match(challenge.verificationCode, /^\d{3}-\d{3}$/);

    const verifyRes = await fetch(`${base}/api/v1/mobile/pair/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: challenge.challengeId,
        nonce: challenge.nonce,
        providedCode: challenge.verificationCode,
        deviceName: "Xiaomi Pad 6",
      }),
    });
    assert.equal(verifyRes.status, 200);
    const paired = await verifyRes.json();
    assert.equal(paired.ok, true);
    assert.ok(paired.deviceToken.startsWith("tok_"));

    const snapshotRes = await fetch(`${base}/api/v1/mobile/snapshot`, {
      headers: { authorization: `Bearer ${paired.deviceToken}` },
    });
    assert.equal(snapshotRes.status, 200);
    const snapshot = await snapshotRes.json();
    assert.equal(snapshot.deviceId, paired.deviceId);
  });

  test("the dashboard exposes the challenge endpoint the CLI calls", () => {
    const source = readFileSync(new URL("../monitor-server/dashboard.cjs", import.meta.url), "utf8");
    assert.match(source, /\/api\/v1\/mobile\/pair\/challenge/);
    assert.match(source, /handlePairChallengeCreate/);
  });
});