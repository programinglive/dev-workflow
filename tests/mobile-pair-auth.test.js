import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import {
  createPairingChallenge,
  verifyPairingChallenge,
  validateDeviceToken,
  resetPairingStore,
} from "../pairing/challenge.js";

const require = createRequire(import.meta.url);
const { handlePairChallengeCreate, handlePairVerify } = require("../monitor-server/mobile-pair-route.cjs");
const { authorizeDeviceRequest, hasScope } = require("../monitor-server/mobile-auth.cjs");

const WRITE_TOKEN = "write-secret";
const engine = { createPairingChallenge, verifyPairingChallenge, validateDeviceToken };

function writeAllowed(req) {
  return req.headers.authorization === `Bearer ${WRITE_TOKEN}`;
}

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
      if (!writeAllowed(req)) {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
      }
      const result = await handlePairChallengeCreate({ body, pairingEngine: engine });
      res.writeHead(result.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(result.body));
    }
    if (url.pathname === "/api/v1/mobile/pair/verify") {
      const result = await handlePairVerify({ body, pairingEngine: engine });
      res.writeHead(result.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(result.body));
    }
    if (url.pathname === "/api/v1/mobile/governance/action") {
      const auth = authorizeDeviceRequest({ req, pairingEngine: engine });
      if (!auth.ok) {
        res.writeHead(auth.status || 401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: auth.error }));
      }
      if (!hasScope(auth, "governance:approve")) {
        res.writeHead(403, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: "forbidden" }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true }));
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

async function createChallenge(body = {}) {
  const response = await fetch(`${base}/api/v1/mobile/pair/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${WRITE_TOKEN}` },
    body: JSON.stringify({ serverUrl: base, ...body }),
  });
  return { status: response.status, body: await response.json() };
}

async function pair(challenge, extra = {}) {
  const response = await fetch(`${base}/api/v1/mobile/pair/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      providedCode: challenge.verificationCode,
      ...extra,
    }),
  });
  return { status: response.status, body: await response.json() };
}

describe("pairing challenge requires the operator token", () => {
  test("without a token the challenge is refused with 401", async () => {
    const response = await fetch(`${base}/api/v1/mobile/pair/challenge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ serverUrl: base }),
    });
    assert.equal(response.status, 401);
  });

  test("with the token the challenge is created", async () => {
    const { status, body } = await createChallenge();
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.match(body.verificationCode, /^\d{3}-\d{3}$/);
  });
});

describe("scopes are chosen by the authenticated challenge, not the verifier", () => {
  test("default scope is monitor:read", async () => {
    const { body: challenge } = await createChallenge();
    const { status, body } = await pair(challenge);
    assert.equal(status, 200);
    const device = validateDeviceToken(body.deviceToken);
    assert.deepEqual(device.scopes, ["monitor:read"]);
  });

  test("a verifier cannot grant itself governance:approve", async () => {
    const { body: challenge } = await createChallenge();
    const { body } = await pair(challenge, { scopes: ["governance:approve"] });
    const device = validateDeviceToken(body.deviceToken);
    assert.deepEqual(device.scopes, ["monitor:read"]);
  });

  test("an operator-created approve challenge yields an approve device", async () => {
    const { body: challenge } = await createChallenge({ scopes: ["governance:approve"] });
    assert.deepEqual(challenge.requestedScopes, ["governance:approve"]);
    const { body } = await pair(challenge);
    const device = validateDeviceToken(body.deviceToken);
    assert.deepEqual(device.scopes, ["governance:approve"]);

    const response = await fetch(`${base}/api/v1/mobile/governance/action`, {
      method: "POST",
      headers: { authorization: `Bearer ${body.deviceToken}` },
    });
    assert.equal(response.status, 200);
  });

  test("a read-only device is refused by governance", async () => {
    const { body: challenge } = await createChallenge();
    const { body } = await pair(challenge);
    const response = await fetch(`${base}/api/v1/mobile/governance/action`, {
      method: "POST",
      headers: { authorization: `Bearer ${body.deviceToken}` },
    });
    assert.equal(response.status, 403);
  });
});