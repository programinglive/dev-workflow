/**
 * Release lock.
 *
 * Two AI sessions can work the same Clinic clone. If both run the release
 * script, they create two release commits and two tags, and the second push
 * either fails or rewrites the first. The lock makes "who is releasing" a fact
 * instead of a convention.
 *
 * The lock lives in `.git/`, so every session on the same clone sees it and it
 * is never committed. It expires, so a crashed session cannot block releases
 * forever.
 */

import fs from "node:fs";
import path from "node:path";

const LOCK_FILE = "devwf-release.lock.json";
const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

function lockPath(projectDir) {
  return path.join(projectDir, ".git", LOCK_FILE);
}

function readRawLock(projectDir) {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath(projectDir), "utf8"));
    return lock && typeof lock === "object" ? lock : null;
  } catch {
    return null;
  }
}

function isExpired(lock) {
  return Boolean(lock && lock.expiresAt && Date.now() > Date.parse(lock.expiresAt));
}

function busyError(holder) {
  return {
    ok: false,
    error:
      `The release lock is held by session ${holder?.sessionId || "unknown"}` +
      `${holder?.machine ? " on " + holder.machine : ""} for tag ${holder?.tag || "(not decided yet)"}. ` +
      `Do not run the release script until that lock is released or expires.`,
    holder,
  };
}

export function readReleaseLock(projectDir) {
  if (!projectDir) return null;
  try {
    const raw = fs.readFileSync(lockPath(projectDir), "utf8");
    const lock = JSON.parse(raw);
    if (!lock || typeof lock !== "object") return null;
    if (lock.expiresAt && Date.now() > Date.parse(lock.expiresAt)) return null;
    return lock;
  } catch {
    return null;
  }
}

export function acquireReleaseLock({ projectDir, tag, sessionId, machine } = {}) {
  if (!projectDir) {
    return { ok: false, error: "projectDir wajib diisi supaya lock bisa ditempatkan." };
  }
  // An empty session id made every anonymous holder look like the same holder,
  // so two sessions could both believe they owned the lock.
  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    return { ok: false, error: "sessionId is required to acquire the release lock." };
  }
  const owner = sessionId.trim();

  const existing = readReleaseLock(projectDir);
  if (existing && existing.sessionId && existing.sessionId !== owner) {
    return busyError(existing);
  }

  const lock = {
    sessionId: owner,
    machine: machine || "",
    tag: tag || "",
    acquiredAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + TTL_MS).toISOString(),
  };
  const target = lockPath(projectDir);

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } catch (error) {
    return { ok: false, error: `Tidak bisa menulis lock: ${error.message}` };
  }

  /*
   * Atomic creation: `wx` fails when the file exists, so exactly one caller
   * wins the race between reading and writing. The old read-then-write left a
   * window where both sessions saw no lock and both wrote their own.
   */
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const descriptor = fs.openSync(target, "wx");
      try {
        fs.writeFileSync(descriptor, JSON.stringify(lock, null, 2));
      } finally {
        fs.closeSync(descriptor);
      }
      return { ok: true, lock };
    } catch (error) {
      if (error.code !== "EEXIST") {
        return { ok: false, error: `Tidak bisa menulis lock: ${error.message}` };
      }
      const raw = readRawLock(projectDir);
      const reclaimable = !raw || isExpired(raw) || raw.sessionId === owner;
      if (!reclaimable) {
        return busyError(raw);
      }
      /*
       * Atomic reclaim: rename the stale lock to a unique name. Only one caller
       * can win that rename; the loser gets ENOENT and retries `wx`, so two
       * sessions can no longer delete each other's freshly created lock.
       */
      const staleName = `${target}.stale.${process.pid}.${Date.now()}`;
      try {
        fs.renameSync(target, staleName);
      } catch (renameError) {
        if (renameError.code === "ENOENT") continue;
        return { ok: false, error: `Cannot reclaim the expired release lock: ${renameError.message}` };
      }
      try {
        fs.unlinkSync(staleName);
      } catch {
        // The stale copy is harmless; a leftover file is not a lock.
      }
    }
  }

  return { ok: false, error: "Release lock could not be acquired." };
}

export function releaseReleaseLock({ projectDir, sessionId, force = false } = {}) {
  if (!projectDir) {
    return { ok: false, error: "projectDir wajib diisi." };
  }

  const existing = readReleaseLock(projectDir);
  if (!existing) {
    return { ok: true, released: false, note: "Tidak ada lock aktif." };
  }

  if (!force && existing.sessionId && existing.sessionId !== sessionId) {
    return {
      ok: false,
      error: `Lock dipegang sesi lain (${existing.sessionId}). Pakai force hanya kalau sesi itu sudah mati.`,
      holder: existing,
    };
  }

  try {
    fs.unlinkSync(lockPath(projectDir));
  } catch (error) {
    // Only a missing file is fine. A permission or IO error must be reported:
    // silently claiming "released" leaves the next release blocked.
    if (error.code !== "ENOENT") {
      return { ok: false, error: `Cannot remove the release lock: ${error.message}` };
    }
  }

  return { ok: true, released: true };
}
