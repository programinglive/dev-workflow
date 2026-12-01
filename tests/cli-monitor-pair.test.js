import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs } from "../cli/args.js";
import { runCommand } from "../cli/commands.js";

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

test("parseArgs parses pair subcommand with optional --url and --json flags", () => {
  const args = parseArgs(["pair"]);
  assert.equal(args.command, "pair");
  assert.equal(args.json, false);
  assert.equal(args.url, undefined);

  const custom = parseArgs(["pair", "--url", "http://192.168.1.50:3100", "--json"]);
  assert.equal(custom.command, "pair");
  assert.equal(custom.url, "http://192.168.1.50:3100");
  assert.equal(custom.json, true);
});

test("runCommand asks the monitor to create the challenge", async () => {
  const lines = [];
  const out = { write: (msg) => lines.push(msg) };
  const requests = [];

  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: false },
    out,
    fetchImpl: fakeFetch(requests),
  });

  assert.equal(res.ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://127.0.0.1:3100/api/v1/mobile/pair/challenge");
  assert.equal(JSON.parse(requests[0].init.body).serverUrl, "http://127.0.0.1:3100");
  const text = lines.join("\n");
  assert.match(text, /devwf:\/\/pair\?v=1/);
  assert.match(text, /Verification Code:/);
  assert.match(text, /\d{3}-\d{3}/);
});

test("runCommand executes pair with --json and outputs parseable JSON", async () => {
  const lines = [];
  const out = { write: (msg) => lines.push(msg) };

  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: true },
    out,
    fetchImpl: fakeFetch(),
  });

  assert.equal(res.ok, true);
  assert.equal(lines.length, 1);
  const json = JSON.parse(lines[0]);
  assert.equal(json.ok, true);
  assert.ok(json.challengeId.startsWith("ch_"));
  assert.ok(json.qrPayload.startsWith("devwf://pair?v=1"));
  assert.match(json.verificationCode, /^\d{3}-\d{3}$/);
});

test("runCommand reports a monitor that refuses the challenge request", async () => {
  const lines = [];
  const out = { write: (msg) => lines.push(msg) };

  const res = await runCommand({
    args: { command: "pair", url: "http://127.0.0.1:3100", json: false },
    out,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ ok: false, error: "engine unavailable" }) }),
  });

  assert.equal(res.ok, false);
  assert.match(lines.join("\n"), /engine unavailable/);
});