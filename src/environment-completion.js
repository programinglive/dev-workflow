import { readFileSync as defaultReadFileSync } from "node:fs";
import { scanScopeFiles, diffBaselineFiles } from "./environment-scope.js";
import { secretSpans } from "../security/scanner.js";

const MIN_NO_CHANGE_REASON = 5;
const MAX_NO_CHANGE_REASON = 500;

/**
 * @zettly-code DWF-ENV-COMPLETE-001
 * @purpose Scan changed environment files for credential patterns and report only path, type, line and severity, never contents.
 */
export function scanEnvironmentChangedFiles(filePaths, { readFileSync = defaultReadFileSync } = {}) {
  const findings = [];
  const scannedFiles = [];
  for (const filePath of Array.isArray(filePaths) ? filePaths : []) {
    let content;
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      findings.push({ path: filePath, type: "unreadable_file", line: 1, severity: "high" });
      continue;
    }
    const text = typeof content === "string" ? content : String(content ?? "");
    scannedFiles.push(filePath);
    for (const span of secretSpans(text)) {
      const line = text.slice(0, span.start).split("\n").length;
      findings.push({
        path: filePath,
        type: span.type,
        line,
        severity: span.severity || "high",
      });
    }
  }
  return { findings, scannedFiles };
}

/**
 * @zettly-code DWF-ENV-COMPLETE-002
 * @purpose Evaluate environment completion gates: untruncated baseline, passing verification, manifest diff, clean secret scan, and no-change reason.
 */
export function evaluateEnvironmentCompletion(state, args = {}, options = {}) {
  const scope = state?.contract?.scope;
  const scopePaths = Array.isArray(scope?.paths) ? scope.paths : [];
  const baseline = scope?.baseline;
  if (scopePaths.length === 0 || !baseline || !Array.isArray(baseline.files)) {
    return {
      ok: false,
      code: "ENV_SCOPE_MISSING",
      message:
        "This environment task has no recorded scope baseline. Start a new task with kind: 'environment' and scope.paths.",
    };
  }
  if (baseline.truncated === true) {
    return {
      ok: false,
      code: "ENV_SCOPE_TRUNCATED",
      message:
        `The baseline manifest was truncated (${baseline.truncatedReason || "scope exceeds limits"}` +
        `${baseline.truncatedAt ? ` at ${baseline.truncatedAt}` : ""}). ` +
        "Completion is refused until the scope is narrowed; start a new environment task with fewer or smaller scope.paths.",
    };
  }
  const verification = Array.isArray(state.verification) ? state.verification : [];
  const passedVerification = verification.filter(
    (entry) =>
      entry &&
      entry.kind === "command_output" &&
      entry.passed === true &&
      Number(entry.exitCode) === 0 &&
      typeof entry.outputSha256 === "string" &&
      /^[a-f0-9]{64}$/.test(entry.outputSha256),
  );
  if (passedVerification.length === 0) {
    return {
      ok: false,
      code: "ENV_VERIFICATION_REQUIRED",
      message:
        "At least one passing server-captured verification entry is required before completion. " +
        "Call 'run_tests' { testCommand } so the server executes the command and records its output.",
    };
  }

  const scan = scanScopeFiles(scopePaths, baseline.limits || {});
  if (!scan.ok) {
    return {
      ok: false,
      code: scan.code || "ENV_SCOPE_SCAN_FAILED",
      message: scan.message || "The environment scope could not be scanned.",
    };
  }
  if (scan.truncated) {
    return {
      ok: false,
      code: "ENV_SCOPE_TRUNCATED",
      message:
        `The current scope exceeds the manifest limits (${scan.truncatedReason} at ${scan.truncatedAt}). ` +
        "Narrow scope.paths before completing; start a new environment task with a narrower scope.",
    };
  }

  const diff = diffBaselineFiles(baseline.files, scan.files);
  const noChangeReason = typeof args.noChangeReason === "string" ? args.noChangeReason.trim() : "";
  if (!diff.hasChanges) {
    if (noChangeReason.length < MIN_NO_CHANGE_REASON || noChangeReason.length > MAX_NO_CHANGE_REASON) {
      return {
        ok: false,
        code: "ENV_NO_CHANGE_REASON_REQUIRED",
        message:
          `No file inside the declared scope changed. Pass 'noChangeReason' (${MIN_NO_CHANGE_REASON}-${MAX_NO_CHANGE_REASON} characters) ` +
          "explaining why no filesystem change was needed, or apply the change inside the scope first.",
      };
    }
  }

  const changedFiles = [...diff.added, ...diff.modified];
  const secretResult = scanEnvironmentChangedFiles(changedFiles, options);
  if (secretResult.findings.length > 0) {
    const lines = secretResult.findings
      .slice(0, 20)
      .map((finding) => `  - ${finding.path}: ${finding.type} at line ${finding.line} (${finding.severity})`)
      .join("\n");
    return {
      ok: false,
      code: "ENV_SENSITIVE_CONTENT",
      message:
        `Sensitive content detected in ${secretResult.findings.length} changed file(s); completion refused and no contents were stored:\n${lines}\n` +
        "Replace credentials with a SecretReference or remove them, then run verification again.",
    };
  }

  return {
    ok: true,
    scopePaths,
    baseline,
    diff,
    changedFiles: [...diff.added, ...diff.modified, ...diff.removed],
    verificationIds: passedVerification.map((entry) => entry.id),
    sensitiveScan: {
      ok: true,
      scannedFiles: secretResult.scannedFiles.length,
      findings: 0,
    },
    noChangeReason,
    releaseGate: "not_applicable",
  };
}

/**
 * @zettly-code DWF-ENV-COMPLETE-003
 * @purpose Build the history/monitor summary for an environment completion using counts and paths only.
 */
export function buildEnvironmentCompletionSummary(completion) {
  const diff = completion?.diff || { added: [], modified: [], removed: [], unchanged: 0 };
  return {
    kind: "environment",
    releaseGate: "not_applicable",
    scopePaths: Array.isArray(completion?.scopePaths) ? completion.scopePaths.slice() : [],
    baselineId: completion?.baseline?.id || "",
    baselineFileCount: Array.isArray(completion?.baseline?.files) ? completion.baseline.files.length : 0,
    diff: {
      added: diff.added.slice(),
      modified: diff.modified.slice(),
      removed: diff.removed.slice(),
      unchanged: diff.unchanged,
      changedCount: diff.added.length + diff.modified.length + diff.removed.length,
    },
    verificationIds: Array.isArray(completion?.verificationIds) ? completion.verificationIds.slice() : [],
    sensitiveScan: completion?.sensitiveScan || { ok: true, scannedFiles: 0, findings: 0 },
    noChangeReason: completion?.noChangeReason || "",
  };
}
