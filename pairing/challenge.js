import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * In-memory stores for pairing challenges and registered paired devices.
 *
 * Paired devices are also persisted as hashes so a monitor restart does not
 * force every companion to pair again. The raw token is never written.
 */
let challenges = new Map();
let pairedDevices = new Map();

const STORE_VERSION = 1;
const DEFAULT_STORE_PATH = path.join(os.homedir(), ".dev-workflow", "paired-devices.json");
let storePath = process.env.DEVWF_PAIRING_STORE || DEFAULT_STORE_PATH;
let storeLoaded = false;

function ensureStoreLoaded() {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
    const devices = Array.isArray(parsed?.devices) ? parsed.devices : [];
    for (const device of devices) {
      if (!device?.deviceId || !device?.deviceTokenHash) continue;
      pairedDevices.set(device.deviceId, {
        deviceId: String(device.deviceId),
        deviceName: typeof device.deviceName === "string" ? device.deviceName : "Android Companion",
        deviceTokenHash: String(device.deviceTokenHash),
        clientPublicKey: typeof device.clientPublicKey === "string" ? device.clientPublicKey : "",
        ownerId: typeof device.ownerId === "string" ? device.ownerId : "local-owner",
        scopes: Array.isArray(device.scopes) ? device.scopes : ["monitor:read"],
        pairedAt: Number(device.pairedAt) || Date.now(),
        lastSeenAt: Number(device.lastSeenAt) || Date.now(),
        revoked: Boolean(device.revoked),
      });
    }
  } catch {
    // Missing or unreadable store: start empty. A damaged file must not crash
    // the monitor; the operator re-pairs.
  }
}

function persistStore() {
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = `${storePath}.tmp.${process.pid}`;
    const payload = {
      version: STORE_VERSION,
      devices: Array.from(pairedDevices.values()).map((device) => ({
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        deviceTokenHash: device.deviceTokenHash,
        clientPublicKey: device.clientPublicKey,
        ownerId: device.ownerId,
        scopes: device.scopes,
        pairedAt: device.pairedAt,
        lastSeenAt: device.lastSeenAt,
        revoked: device.revoked,
      })),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, storePath);
  } catch {
    // Persistence is best effort: pairing still works for this process.
  }
}

/**
 * Points the persistence layer at another file and reloads it.
 * Tests and non-default deployments use this; production reads the env var.
 *
 * @param {{ path?: string }} [options]
 */
export function configurePairingStore({ path: nextPath } = {}) {
  storePath = nextPath || process.env.DEVWF_PAIRING_STORE || DEFAULT_STORE_PATH;
  storeLoaded = false;
  pairedDevices = new Map();
  ensureStoreLoaded();
}

/**
 * Maximum failed verification attempts per challenge before it locks.
 * A 6-digit code is guessable at network speed without a limit.
 */
const MAX_VERIFICATION_ATTEMPTS = 5;

const ALLOWED_SCOPES = ["monitor:read", "governance:approve"];

/**
 * Keeps only the scopes this server understands, and never returns an empty set.
 *
 * @param {unknown} scopes
 * @returns {string[]}
 */
function normalizeScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes.filter((scope) => ALLOWED_SCOPES.includes(scope)) : [];
  return list.length > 0 ? [...new Set(list)] : ["monitor:read"];
}

/**
 * Hashes a device token for storage.
 *
 * The raw token is returned to the paired client once and never kept: a
 * readable token in process memory is a stolen token in a core dump.
 *
 * @param {string} token
 * @returns {string}
 */
function hashDeviceToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

/**
 * Compares two hex digests in constant time.
 *
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function timingSafeEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Gets the current status of a pairing challenge.
 *
 * @param {string} challengeId
 * @returns {{ ok: boolean, status?: string, error?: string }}
 */
export function getChallengeStatus(challengeId) {
  if (!challengeId || !challenges.has(challengeId)) {
    return { ok: false, error: "Challenge not found." };
  }
  const ch = challenges.get(challengeId);
  if (ch.status === "pending" && Date.now() >= ch.expiresAt) {
    ch.status = "expired";
  }
  return { ok: true, status: ch.status, challengeId: ch.challengeId };
}

export function resetPairingStore() {
  challenges.clear();
  pairedDevices.clear();
  // A reset is authoritative for this process: do not reload the persisted file
  // until configurePairingStore explicitly asks for it. Without this, a device
  // written by an earlier test process leaks into the next one.
  storeLoaded = true;
}

/**
 * Generates an ephemeral cryptographic pairing challenge for a DevWorkflow server.
 *
 * @param {{ serverUrl: string, ttlSeconds?: number }} params
 * @returns {{
 *   challengeId: string,
 *   nonce: string,
 *   verificationCode: string,
 *   serverUrl: string,
 *   fingerprint: string,
 *   expiresAt: number,
 *   qrPayload: string,
 *   status: string
 * }}
 */
export function createPairingChallenge({ serverUrl, ttlSeconds = 180, requestedScopes = ["monitor:read"] } = {}) {
  if (!serverUrl || typeof serverUrl !== "string") {
    throw new Error("serverUrl is required to create a pairing challenge.");
  }

  let cleanUrl = serverUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error("serverUrl must start with http:// or https://");
  }
  // Strip trailing slashes
  cleanUrl = cleanUrl.replace(/\/+$/, "");

  const challengeId = `ch_${crypto.randomBytes(8).toString("hex")}`;
  const nonce = crypto.randomBytes(16).toString("hex");

  // 6-digit human-readable verification code formatted as "XXX-XXX".
  // crypto.randomInt, not Math.random: a predictable code defeats the nonce.
  const p1 = crypto.randomInt(100, 1000);
  const p2 = crypto.randomInt(100, 1000);
  const verificationCode = `${p1}-${p2}`;

  // Server fingerprint
  const fingerprint = crypto.createHash("sha256").update(cleanUrl).digest("hex").slice(0, 16);

  const expiresAt = Date.now() + ttlSeconds * 1000;

  // Canonical QR payload format: devwf://pair?v=1&url=...&nonce=...&fp=...&ch=...&code=...
  const params = new URLSearchParams({
    v: "1",
    url: cleanUrl,
    ch: challengeId,
    nonce,
    fp: fingerprint,
    code: verificationCode,
  });
  const qrPayload = `devwf://pair?${params.toString()}`;

  const challenge = {
    challengeId,
    nonce,
    verificationCode,
    serverUrl: cleanUrl,
    fingerprint,
    expiresAt,
    qrPayload,
    status: "pending",
    createdAt: Date.now(),
    // Scopes are decided when the authenticated operator creates the challenge;
    // /pair/verify never chooses them.
    requestedScopes: normalizeScopes(requestedScopes),
  };

  challenges.set(challengeId, challenge);
  return challenge;
}

/**
 * Verifies an incoming challenge response from an Android companion client.
 *
 * @param {{
 *   challengeId: string,
 *   nonce: string,
 *   deviceName?: string,
 *   clientPublicKey?: string,
 *   providedCode?: string
 * }} params
 * @returns {{
 *   ok: boolean,
 *   deviceId?: string,
 *   deviceToken?: string,
 *   deviceName?: string,
 *   error?: string
 * }}
 */
export function verifyPairingChallenge({
  challengeId,
  nonce,
  deviceName = "Android Companion",
  clientPublicKey = "",
  providedCode = "",
  identityClaims = null,
} = {}) {
  ensureStoreLoaded();
  if (!challengeId || !challenges.has(challengeId)) {
    return { ok: false, error: "Invalid challenge or challenge not found." };
  }

  const ch = challenges.get(challengeId);

  // A locked challenge stays locked until it expires: otherwise the attempt
  // limit is only a speed bump.
  if (ch.status === "locked") {
    return { ok: false, error: "Pairing challenge locked after too many failed attempts." };
  }

  // Check TTL expiration
  if (Date.now() >= ch.expiresAt) {
    ch.status = "expired";
    return { ok: false, error: "Pairing challenge has expired." };
  }

  // Single-use constraint: reject if already consumed
  if (ch.status === "consumed") {
    return { ok: false, error: "Pairing challenge already consumed." };
  }

  /**
   * Counts a failed attempt and locks the challenge at the limit.
   *
   * @param {string} error
   * @returns {{ ok: boolean, error: string }}
   */
  const failAttempt = (error) => {
    ch.attempts = (ch.attempts || 0) + 1;
    if (ch.attempts >= MAX_VERIFICATION_ATTEMPTS) {
      ch.status = "locked";
      return { ok: false, error: "Pairing challenge locked after too many failed attempts." };
    }
    return { ok: false, error };
  };

  // Verify nonce match
  if (ch.nonce !== nonce) {
    return failAttempt("Cryptographic nonce mismatch.");
  }

  // If code is provided, verify match
  if (providedCode && providedCode.trim() !== ch.verificationCode) {
    return failAttempt("Verification code mismatch.");
  }

  // If identityClaims were supplied by an IdentityProvider, verify them before consuming challenge
  if (identityClaims !== null && typeof identityClaims === "object") {
    if (identityClaims.ok === false || !identityClaims.subjectId) {
      return {
        ok: false,
        error: identityClaims.error || "Developer identity verification failed.",
      };
    }
    if (identityClaims.subjectType === "service") {
      return {
        ok: false,
        error: "Service credentials cannot be used to pair a personal companion device.",
      };
    }
  }

  // Mark challenge as consumed
  ch.status = "consumed";

  // Register device with least-privilege monitoring scopes (never administrative by default)
  const deviceId = `dev_${crypto.randomBytes(8).toString("hex")}`;
  const deviceToken = `tok_${crypto.randomBytes(24).toString("hex")}`;
  const cleanDeviceName = (typeof deviceName === "string" && deviceName.trim().length > 0)
    ? deviceName.trim()
    : "Android Companion";

  // Scopes come from the authenticated challenge, never from the verifier.
  const safeScopes = Array.isArray(ch.requestedScopes) && ch.requestedScopes.length > 0
    ? ch.requestedScopes.slice()
    : ["monitor:read"];

  const ownerId = identityClaims?.subjectId ? String(identityClaims.subjectId) : "local-owner";

  const device = {
    deviceId,
    deviceName: cleanDeviceName,
    deviceTokenHash: hashDeviceToken(deviceToken),
    clientPublicKey: String(clientPublicKey || ""),
    ownerId,
    scopes: safeScopes,
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    revoked: false,
  };

  pairedDevices.set(deviceId, device);
  persistStore();

  return {
    ok: true,
    deviceId,
    deviceToken,
    deviceName: cleanDeviceName,
    ownerId,
    scopes: safeScopes,
  };
}

/**
 * Returns a list of active and historical paired devices.
 */
export function getPairedDevices() {
  ensureStoreLoaded();
  return Array.from(pairedDevices.values()).map((d) => ({
    deviceId: d.deviceId,
    deviceName: d.deviceName,
    scopes: Array.isArray(d.scopes) ? d.scopes.slice() : ["monitor:read"],
    pairedAt: d.pairedAt,
    lastSeenAt: d.lastSeenAt,
    revoked: d.revoked,
  }));
}

/**
 * Revokes a paired device, immediately invalidating its access token.
 *
 * @param {string} deviceId
 * @returns {boolean}
 */
export function revokeDevice(deviceId) {
  ensureStoreLoaded();
  if (!pairedDevices.has(deviceId)) return false;
  const d = pairedDevices.get(deviceId);
  d.revoked = true;
  persistStore();
  return true;
}

/**
 * Validates a bearer device token.
 *
 * @param {string} token
 * @returns {{ ok: boolean, deviceId?: string, deviceName?: string, error?: string }}
 */
export function validateDeviceToken(token) {
  ensureStoreLoaded();
  if (!token || typeof token !== "string") {
    return { ok: false, error: "Missing token" };
  }

  const candidate = hashDeviceToken(token);
  for (const device of pairedDevices.values()) {
    // Constant-time comparison: a byte-by-byte early exit leaks the prefix.
    if (!timingSafeEqualHex(candidate, device.deviceTokenHash)) continue;
    if (device.revoked) {
      return { ok: false, error: "Device authorization has been revoked." };
    }
    device.lastSeenAt = Date.now();
    return {
      ok: true,
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      ownerId: device.ownerId,
      scopes: Array.isArray(device.scopes) ? device.scopes.slice() : [],
    };
  }

  return { ok: false, error: "Unknown or invalid device token." };
}
