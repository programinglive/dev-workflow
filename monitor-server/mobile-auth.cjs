'use strict';

/**
 * Authentication and CORS helpers for the mobile companion routes.
 *
 * The device identity is always derived from a validated device token. Callers
 * must never trust an actor or device object supplied in the request body.
 */

/**
 * Extracts the token from an Authorization header using the Bearer scheme.
 *
 * @param {{ headers?: Record<string, string|undefined> }} req
 * @returns {string|null}
 */
function extractBearerToken(req) {
  const header = req && req.headers ? req.headers.authorization : undefined;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Authorizes a mobile request against the pairing engine device store.
 *
 * @param {{ req: any, pairingEngine: { validateDeviceToken: Function } }} params
 * @returns {{ ok: boolean, status?: number, error?: string, deviceId?: string, deviceName?: string, scopes?: string[] }}
 */
function authorizeDeviceRequest({ req, pairingEngine }) {
  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Missing device token.' };
  }
  if (!pairingEngine || typeof pairingEngine.validateDeviceToken !== 'function') {
    return { ok: false, status: 500, error: 'Pairing engine unavailable.' };
  }
  const result = pairingEngine.validateDeviceToken(token);
  if (!result || !result.ok) {
    return { ok: false, status: 401, error: (result && result.error) || 'Invalid device token.' };
  }
  return {
    ok: true,
    deviceId: result.deviceId,
    deviceName: result.deviceName,
    ownerId: result.ownerId,
    scopes: Array.isArray(result.scopes) ? result.scopes : [],
  };
}

/**
 * Checks whether an authorized device carries a scope.
 *
 * @param {{ scopes?: string[] }} device
 * @param {string} scope
 * @returns {boolean}
 */
function hasScope(device, scope) {
  return Boolean(device && Array.isArray(device.scopes) && device.scopes.includes(scope));
}

/**
 * Resolves the CORS origin for a request against an allowlist.
 *
 * @param {{ headers?: Record<string, string|undefined> }} req
 * @param {string[]} allowlist
 * @returns {string|null}
 */
function resolveCorsOrigin(req, allowlist) {
  const origin = req && req.headers ? req.headers.origin : undefined;
  if (typeof origin !== 'string' || origin.length === 0) return null;
  return Array.isArray(allowlist) && allowlist.includes(origin) ? origin : null;
}

/**
 * Builds the CORS response headers for an allowed origin.
 *
 * @param {string|null} origin
 * @returns {Record<string, string>}
 */
function corsHeaders(origin) {
  if (!origin) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization, x-device-token, last-event-id',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

/**
 * Resolves the bind host. Loopback is the default; HOST opts into a wider bind.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
function resolveBindHost(env = process.env) {
  const raw = String((env && env.HOST) || '').trim();
  return raw.length > 0 ? raw : '127.0.0.1';
}

/**
 * Parses a comma separated origin list from an environment variable.
 *
 * @param {Record<string, string|undefined>} [env]
 * @param {string} name
 * @param {string[]} fallback
 * @returns {string[]}
 */
function parseOriginList(env = process.env, name, fallback) {
  const raw = String((env && env[name]) || '').trim();
  const list = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return list.length > 0 ? list : fallback.slice();
}

module.exports = {
  extractBearerToken,
  authorizeDeviceRequest,
  hasScope,
  resolveCorsOrigin,
  corsHeaders,
  resolveBindHost,
  parseOriginList,
};