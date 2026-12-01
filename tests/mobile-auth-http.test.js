import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { authorizeDeviceRequest, hasScope, resolveCorsOrigin } = require("../monitor-server/mobile-auth.cjs");

const WRITE_TOKEN = "write-secret";
const DASHBOARD_ORIGINS = ["http://127.0.0.1:3100"];

const devices = [
  { token: "tok_read", deviceId: "dev_read", deviceName: "Pad", scopes: ["monitor:read"], ownerId: "owner-1", revoked: false },
  { token: "tok_admin", deviceId: "dev_admin", deviceName: "Pad", scopes: ["monitor:read", "governance:approve"], ownerId: "owner-1", revoked: false },
];

const pairingEngine = {
  validateDeviceToken(token) {
    const found = devices.find((d) => d.token === token);
    if (!found) return { ok: false, error: "Unknown or invalid device token." };
    if (found.revoked) return { ok: false, error: "Device authorization has been revoked." };
    return { ok: true, deviceId: found.deviceId, deviceName: found.deviceName, ownerId: found.ownerId, scopes: found.scopes };
  },
};

function writeAllowed(req) {
  return req.headers.authorization === `Bearer ${WRITE_TOKEN}`;
}

/**
 * Mirrors the dashboard guard: token-derived identity, optional scope check.
 */
function guard(req, res, scope) {
  const auth = authorizeDeviceRequest({ req, pairingEngine });
  if (!auth.ok) {
    res.writeHead(auth.status || 401, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: auth.error }));
    return null;
  }
  if (scope && !hasScope(auth, scope)) {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: `Forbidden: device credential lacks the ${scope} scope.` }));
    return null;
  }
  return auth;
}

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const readRoutes = ["/api/v1/mobile/events", "/api/v1/mobile/snapshot", "/api/v1/mobile/evidence", "/api/v1/mobile/audit"];
    if (readRoutes.includes(url.pathname)) {
      const device = guard(req, res);
      if (!device) return;
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, deviceId: device.deviceId }));
    }
    if (url.pathname === "/api/v1/mobile/governance/action") {
      const device = guard(req, res, "governance:approve");
      if (!device) return;
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, actor: device.ownerId, deviceId: device.deviceId }));
    }
    if (url.pathname === "/api/session/close") {
      const origin = req.headers.origin;
      const trustedDashboard = typeof origin === "string" && DASHBOARD_ORIGINS.includes(origin);
      if (!(writeAllowed(req) || trustedDashboard)) {
        res.writeHead(403, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: "write token required" }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, closed: true }));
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

describe("mobile routes require a device token", () => {
  for (const route of ["/api/v1/mobile/events", "/api/v1/mobile/snapshot", "/api/v1/mobile/evidence", "/api/v1/mobile/audit"]) {
    test(`${route} returns 401 without a token`, async () => {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 401);
    });

    test(`${route} returns 200 with a valid token`, async () => {
      const res = await fetch(`${base}${route}`, { headers: { authorization: "Bearer tok_read" } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.deviceId, "dev_read");
    });
  }
});

describe("governance action authorization", () => {
  test("returns 401 without a token", async () => {
    const res = await fetch(`${base}/api/v1/mobile/governance/action`, { method: "POST" });
    assert.equal(res.status, 401);
  });

  test("returns 403 for a read-only device", async () => {
    const res = await fetch(`${base}/api/v1/mobile/governance/action`, {
      method: "POST",
      headers: { authorization: "Bearer tok_read" },
    });
    assert.equal(res.status, 403);
  });

  test("returns 200 and derives the actor from the token", async () => {
    const res = await fetch(`${base}/api/v1/mobile/governance/action`, {
      method: "POST",
      headers: { authorization: "Bearer tok_admin" },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.actor, "owner-1");
    assert.equal(body.deviceId, "dev_admin");
  });
});

describe("session close no longer accepts the legacy header", () => {
  test("rejects x-devwf-close alone", async () => {
    const res = await fetch(`${base}/api/session/close`, {
      method: "POST",
      headers: { "x-devwf-close": "1" },
    });
    assert.equal(res.status, 403);
  });

  test("rejects x-devwf-share alone", async () => {
    const res = await fetch(`${base}/api/session/close`, {
      method: "POST",
      headers: { "x-devwf-share": "1" },
    });
    assert.equal(res.status, 403);
  });

  test("accepts the write token", async () => {
    const res = await fetch(`${base}/api/session/close`, {
      method: "POST",
      headers: { authorization: `Bearer ${WRITE_TOKEN}` },
    });
    assert.equal(res.status, 200);
  });
});

describe("CORS allowlist", () => {
  test("a foreign origin is not echoed back", () => {
    assert.equal(resolveCorsOrigin({ headers: { origin: "http://evil.example" } }, DASHBOARD_ORIGINS), null);
  });
});

describe("dashboard wiring", () => {
  const source = readFileSync(new URL("../monitor-server/dashboard.cjs", import.meta.url), "utf8");

  test("every mobile data route calls requireMobileDevice", () => {
    const routes = ["/api/v1/mobile/events", "/api/v1/mobile/snapshot", "/api/v1/mobile/evidence", "/api/v1/mobile/audit", "/api/v1/mobile/governance/action"];
    for (const route of routes) {
      const index = source.indexOf(`url.pathname === '${route}'`);
      assert.ok(index > -1, `${route} is missing from the dashboard`);
      const window = source.slice(index, index + 1200);
      assert.match(window, /requireMobileDevice\(/, `${route} does not call the device guard`);
    }
  });

  test("governance requires the approve scope and never trusts body identity", () => {
    const index = source.indexOf("url.pathname === '/api/v1/mobile/governance/action'");
    const window = source.slice(index, index + 1600);
    assert.match(window, /'governance:approve'/);
    assert.doesNotMatch(window, /body\.actor\s*\|\|/);
    assert.doesNotMatch(window, /body\.device\s*\|\|/);
  });

  test("session close does not use the legacy headers", () => {
    const index = source.indexOf("url.pathname === '/api/session/close'");
    const window = source.slice(index, index + 1200);
    assert.doesNotMatch(window, /req\.headers\['x-devwf-close'\]/);
    assert.doesNotMatch(window, /req\.headers\['x-devwf-share'\]/);
  });
});