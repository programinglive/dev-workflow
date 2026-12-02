import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs } from "../cli/args.js";
import { runCommand } from "../cli/commands.js";

const ENV = { DEVWF_MONITOR_URL: "http://127.0.0.1:3100", DEVWF_MONITOR_TOKEN: "monitor-secret" };

const FAKE_CHALLENGE = {
  challengeId: "ch_0123456789abcdef",
  nonce: "nonce-value",
  verificationCode: "123-456",
  serverUrl: "http://127.0.0.1:3100",
  fingerprint: "abcdef0123456789",
  expiresAt: Date.now() + 180000,
  qrPayload:
    "devwf://pair?v=1&url=http%3A%2F%2F127.0.0.1%3A3100&ch=ch_0123456789abcdef&nonce=nonce-value&fp=abcdef0123456789&code=123-456",
  status: "pending",
  requestedScopes: ["monitor:read"],
};

function fakeFetch(requests = []) {
  return async (url, init) => {
    requests.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, ...FAKE_CHALLENGE }),
    };
  };
}

test("parseArgs parses pair subcommand with optional flags", () => {
  const args = parseArgs(["pair"]);
  assert.equal(args.command, "pair");
  assert.equal(args.json, false);
  assert.equal(args.url, undefined);

  const custom = parseArgs(["pair", "--url", "http://192.168.1.50:3100", "--json", "--scope", "governance:approve"]);
  assert.equal(custom.command, "pair");
  assert.equal(custom.url, "http://192.168.1.50:3100");
  assert.equal(custom.json, true);
  assert.equal(custom.scope, "governance:approve");
});

test("runCommand asks the monitor to create the challenge with the write token", async () => {
  const lines = [];
  const out = { write: (msg) => lines.push(msg) };
  const requests = [];

  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: false },
    env: ENV,
    out,
    fetchImpl: fakeFetch(requests),
  });

  assert.equal(res.ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://127.0.0.1:3100/api/v1/mobile/pair/challenge");
  assert.equal(requests[0].init.headers.authorization, "Bearer monitor-secret");
  const body = JSON.parse(requests[0].init.body);
  assert.equal(body.serverUrl, "http://127.0.0.1:3100");
  assert.deepEqual(body.scopes, ["monitor:read"]);
  assert.match(lines.join("\n"), /devwf:\/\/pair\?v=1/);
});

test("runCommand sends the requested scope", async () => {
  const requests = [];
  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: true, scope: "governance:approve" },
    env: ENV,
    out: { write: () => {} },
    fetchImpl: fakeFetch(requests),
  });
  assert.equal(res.ok, true);
  assert.deepEqual(JSON.parse(requests[0].init.body).scopes, ["governance:approve"]);
});

test("runCommand refuses pairing without a monitor token", async () => {
  const lines = [];
  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: false },
    env: { DEVWF_MONITOR_URL: "http://127.0.0.1:3100" },
    out: { write: (msg) => lines.push(msg) },
    fetchImpl: fakeFetch(),
  });
  assert.equal(res.ok, false);
  assert.match(lines.join("\n"), /DEVWF_MONITOR_TOKEN/);
});

test("runCommand reports a monitor that refuses the challenge request", async () => {
  const lines = [];
  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: false },
    env: ENV,
    out: { write: (msg) => lines.push(msg) },
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: "unauthorized" }) }),
  });
  assert.equal(res.ok, false);
  assert.match(lines.join("\n"), /unauthorized/);
});