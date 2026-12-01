import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  extractBearerToken,
  authorizeDeviceRequest,
  hasScope,
  resolveCorsOrigin,
  corsHeaders,
  resolveBindHost,
} = require("../monitor-server/mobile-auth.cjs");

function fakePairingEngine(devices) {
  return {
    validateDeviceToken(token) {
      const found = devices.find((d) => d.token === token);
      if (!found) return { ok: false, error: "Unknown or invalid device token." };
      if (found.revoked) return { ok: false, error: "Device authorization has been revoked." };
      return { ok: true, deviceId: found.deviceId, deviceName: found.deviceName, scopes: found.scopes };
    },
  };
}

const devices = [
  { token: "tok_read", deviceId: "dev_read", deviceName: "Pad", scopes: ["monitor:read"], revoked: false },
  { token: "tok_admin", deviceId: "dev_admin", deviceName: "Pad", scopes: ["monitor:read", "governance:approve"], revoked: false },
  { token: "tok_revoked", deviceId: "dev_revoked", deviceName: "Pad", scopes: ["monitor:read"], revoked: true },
];

describe("extractBearerToken", () => {
  test("returns the token from a bearer header", () => {
    assert.equal(extractBearerToken({ headers: { authorization: "Bearer tok_read" } }), "tok_read");
  });

  test("returns null without an authorization header", () => {
    assert.equal(extractBearerToken({ headers: {} }), null);
  });

  test("returns null for a non-bearer scheme", () => {
    assert.equal(extractBearerToken({ headers: { authorization: "Basic abc" } }), null);
  });
});

describe("authorizeDeviceRequest", () => {
  const engine = fakePairingEngine(devices);

  test("rejects a request without a token with 401", () => {
    const result = authorizeDeviceRequest({ req: { headers: {} }, pairingEngine: engine });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
  });

  test("rejects an unknown token with 401", () => {
    const result = authorizeDeviceRequest({ req: { headers: { authorization: "Bearer nope" } }, pairingEngine: engine });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
  });

  test("rejects a revoked device with 401", () => {
    const result = authorizeDeviceRequest({ req: { headers: { authorization: "Bearer tok_revoked" } }, pairingEngine: engine });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
  });

  test("accepts a valid token and returns the device identity", () => {
    const result = authorizeDeviceRequest({ req: { headers: { authorization: "Bearer tok_read" } }, pairingEngine: engine });
    assert.equal(result.ok, true);
    assert.equal(result.deviceId, "dev_read");
    assert.deepEqual(result.scopes, ["monitor:read"]);
  });
});

describe("hasScope", () => {
  test("a read-only device may not approve governance", () => {
    const result = authorizeDeviceRequest({ req: { headers: { authorization: "Bearer tok_read" } }, pairingEngine: fakePairingEngine(devices) });
    assert.equal(hasScope(result, "governance:approve"), false);
  });

  test("a device with the scope may approve governance", () => {
    const result = authorizeDeviceRequest({ req: { headers: { authorization: "Bearer tok_admin" } }, pairingEngine: fakePairingEngine(devices) });
    assert.equal(hasScope(result, "governance:approve"), true);
  });
});

describe("resolveCorsOrigin", () => {
  const allowlist = ["http://127.0.0.1:3100", "http://localhost:3100"];

  test("returns the origin when it is allowlisted", () => {
    assert.equal(resolveCorsOrigin({ headers: { origin: "http://localhost:3100" } }, allowlist), "http://localhost:3100");
  });

  test("returns null for a foreign origin", () => {
    assert.equal(resolveCorsOrigin({ headers: { origin: "http://evil.example" } }, allowlist), null);
  });

  test("returns null when no origin is present", () => {
    assert.equal(resolveCorsOrigin({ headers: {} }, allowlist), null);
  });

  test("corsHeaders only emits for an allowed origin", () => {
    assert.equal(corsHeaders(null)["access-control-allow-origin"], undefined);
    assert.equal(corsHeaders("http://localhost:3100")["access-control-allow-origin"], "http://localhost:3100");
  });
});

describe("resolveBindHost", () => {
  test("defaults to loopback", () => {
    assert.equal(resolveBindHost({}), "127.0.0.1");
  });

  test("honours an explicit HOST", () => {
    assert.equal(resolveBindHost({ HOST: "0.0.0.0" }), "0.0.0.0");
  });
});