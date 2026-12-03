// @ts-check
'use strict';

/**
 * Creates a pairing challenge inside the monitor process.
 *
 * The challenge store is process-local, so the CLI must ask the monitor to
 * create it; a challenge created in the CLI process could never be verified.
 *
 * @param {{
 *   body: any,
 *   pairingEngine: { createPairingChallenge: Function }
 * }} params
 * @returns {Promise<{ status: number, body: any }>}
 */
async function handlePairChallengeCreate({ body, pairingEngine }) {
  const serverUrl = body && typeof body.serverUrl === "string" ? body.serverUrl.trim() : '';
  if (!serverUrl) {
    return { status: 400, body: { ok: false, error: 'serverUrl is required.' } };
  }
  try {
    const scopes = Array.isArray(body.scopes) ? body.scopes : ["monitor:read"];
    const challenge = pairingEngine.createPairingChallenge({ serverUrl, requestedScopes: scopes });
    return { status: 200, body: { ok: true, ...challenge } };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err.message || 'Cannot create pairing challenge.' } };
  }
}

/**
 * Handles incoming verification requests from mobile companion clients.
 *
 * @param {{
 *   body: any,
 *   pairingEngine: {
 *     verifyPairingChallenge: Function
 *   }
 * }} params
 * @returns {Promise<{ status: number, body: any }>}
 */
async function handlePairVerify({ body, pairingEngine }) {
  if (!body || typeof body !== 'object') {
    return {
      status: 400,
      body: { ok: false, error: 'Request body must be a JSON object.' },
    };
  }

  const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
  const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';

  if (!challengeId || !nonce) {
    return {
      status: 400,
      body: { ok: false, error: 'challengeId and nonce are required.' },
    };
  }

  const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim() : 'Android Companion';
  const clientPublicKey = typeof body.clientPublicKey === 'string' ? body.clientPublicKey : '';
  const providedCode = typeof body.providedCode === 'string' ? body.providedCode.trim() : '';

  try {
    const outcome = await pairingEngine.verifyPairingChallenge({
      challengeId,
      nonce,
      deviceName,
      clientPublicKey,
      providedCode,
    });

    if (!outcome || !outcome.ok) {
      return {
        status: 400,
        body: { ok: false, error: (outcome && outcome.error) || 'Pairing challenge verification failed.' },
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        deviceId: outcome.deviceId,
        deviceToken: outcome.deviceToken,
        deviceName: outcome.deviceName,
      },
    };
  } catch (err) {
    return {
      status: 500,
      body: { ok: false, error: err.message || 'Internal error verifying pairing challenge.' },
    };
  }
}

/**
 * Handles pairing challenge status check requests.
 *
 * @param {{
 *   queryParams: URLSearchParams,
 *   pairingEngine: {
 *     getChallengeStatus: Function
 *   }
 * }} params
 * @returns {Promise<{ status: number, body: any }>}
 */
async function handlePairStatus({ queryParams, pairingEngine }) {
  const ch = queryParams ? queryParams.get('ch') : null;

  if (!ch || typeof ch !== 'string' || !ch.trim()) {
    return {
      status: 400,
      body: { ok: false, error: 'ch query parameter is required.' },
    };
  }

  try {
    const outcome = await pairingEngine.getChallengeStatus(ch.trim());
    if (!outcome || !outcome.ok) {
      return {
        status: 404,
        body: { ok: false, error: (outcome && outcome.error) || 'Challenge not found.' },
      };
    }

    return {
      status: 200,
      body: outcome,
    };
  } catch (err) {
    return {
      status: 500,
      body: { ok: false, error: err.message || 'Internal error checking challenge status.' },
    };
  }
}

/**
 * Lists paired devices without exposing tokens.
 *
 * @param {{ pairingEngine: { getPairedDevices: Function } }} params
 * @returns {Promise<{ status: number, body: any }>}
 */
async function handleDeviceList({ pairingEngine }) {
  return { status: 200, body: { ok: true, devices: pairingEngine.getPairedDevices() } };
}

/**
 * Revokes one paired device. The device token stops working immediately.
 *
 * @param {{ body: any, pairingEngine: { revokeDevice: Function } }} params
 * @returns {Promise<{ status: number, body: any }>}
 */
async function handleDeviceRevoke({ body, pairingEngine }) {
  const deviceId = body && typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  if (!deviceId) {
    return { status: 400, body: { ok: false, error: 'deviceId is required.' } };
  }
  const revoked = pairingEngine.revokeDevice(deviceId);
  if (!revoked) {
    return { status: 404, body: { ok: false, error: 'Device not found.' } };
  }
  return { status: 200, body: { ok: true, deviceId, revoked: true } };
}

module.exports = {
  handlePairChallengeCreate,
  handlePairVerify,
  handlePairStatus,
  handleDeviceList,
  handleDeviceRevoke,
};
