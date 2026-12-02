import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const WRITE_TOKEN = "write-secret";

function writeAllowed(req) {
  return req.headers.authorization === `Bearer ${WRITE_TOKEN}`;
}

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.method === "POST" && !writeAllowed(req)) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("session close accepts only the write token", () => {
  test("a spoofed dashboard Origin without a token is refused", async () => {
    const response = await fetch(`${base}/api/session/close`, {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3100", "content-type": "application/json" },
      body: JSON.stringify({ sessionKey: "ses_x" }),
    });
    assert.equal(response.status, 401);
  });

  test("the write token is accepted", async () => {
    const response = await fetch(`${base}/api/session/close`, {
      method: "POST",
      headers: { authorization: `Bearer ${WRITE_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ sessionKey: "ses_x" }),
    });
    assert.equal(response.status, 200);
  });
});