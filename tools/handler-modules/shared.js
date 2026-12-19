/**
 * @zettly-code DWF-TOOL-PROFILES-008
 * @purpose Report the next workflow step without naming a tool the active profile hides.
 */
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { sanitize } from '../../security/sanitizer.js';
import { parseStatusEntries as defaultParseStatusEntries } from "../../git-helpers.js";
import { getToolProfile, isToolAllowedInProfile } from "../../src/tool-profiles.js";
import { isDocumentationPath, pathKey } from "./docs.js";
import { isDeferred } from "./dod.js";

export const PROJECT_SUMMARY_FILENAME = "project-summary.json";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * @zettly-code DWF-ENV-TASK-004
 * @purpose Wrap every MCP text response in sanitized content, shared by code and environment task replies.
 */
export const textResponse = (text) => ({
  content: [
    {
      type: "text",
      text: sanitize(text),
    },
  ],
});

/**
 * @zettly-code DWF-ENV-TASK-001
 * @purpose Return an informational not_applicable reply for code-only gates during an environment task.
 */
export function notApplicableResponse(toolName, detail = "") {
  return textResponse(
    `ℹ️ not_applicable: '${toolName}' does not apply to kind "environment" tasks — the task contract derives its gates from the task kind, so no waiver is needed.\n` +
      (detail ? `${detail}\n` : "") +
      `\nNo state was changed.`,
  );
}

export function isReleaseSatisfied(state) {
  return Boolean(state?.released || state?.releaseSkipped);
}

export function isErrorResponse(response) {
  const text = response?.content?.[0]?.text || "";
  return /^\s*[⚠️❌]/u.test(text);
}

export async function resetToCommitIfWorkingChanges(workflowState, git) {
  if (!workflowState.state.commitAndPushCompleted) {
    return false;
  }

  const hasWorkingChanges = await git.hasWorkingChanges();
  const hasStagedChanges = await git.hasStagedChanges();

  if (!hasWorkingChanges && !hasStagedChanges) {
    return false;
  }

  // Berkas yang SUDAH kotor sejak `start_task` sengaja ditinggalkan
  // `commit_and_push` (pekerjaan sesi lain). Itu bukan alasan untuk membatalkan
  // rilis: kalau dihitung sebagai "perubahan baru", rilis menolak selamanya dan
  // menyarankan meng-commit berkas yang justru tidak boleh di-commit.
  if (typeof git.hasOnlyForeignChanges === "function" &&
      typeof git.getStatusOutput === "function") {
    let statusOutput = "";
    try {
      statusOutput = await git.getStatusOutput();
    } catch {
      statusOutput = "";
    }
    if (git.hasOnlyForeignChanges(workflowState.state.dirtyAtStart, statusOutput)) {
      return false;
    }
  }

  workflowState.state.commitAndPushCompleted = false;
  workflowState.state.released = false;
  workflowState.state.releaseSkipped = false;
  workflowState.state.releaseSkippedReason = "";
  workflowState.state.currentPhase = "commit";
  workflowState.state.releaseCommand = "";
  workflowState.state.releaseNotes = "";
  // Perubahan kerja baru berarti bukti DoD yang lama tidak lagi membuktikan
  // kode yang akan di-commit. Menaikkan revisi membuat setiap item `done`
  // otomatis tidak memenuhi sampai dibuktikan ulang - tanpa menulis ulang
  // statusnya, sehingga penggabungan antar-proses tidak saling menghapus.
  workflowState.state.dodRevision = (Number(workflowState.state.dodRevision) || 0) + 1;
  await workflowState.save();
  return true;
}

export function formatChecklist(checks) {
  return checks.map((c) => `${c.done ? "✅" : "❌"} ${c.name}`).join("\n");
}

export function summarizeHistory(history, limit) {
  history = sanitize(history);
  const recent = history.slice(-limit).reverse();
  if (recent.length === 0) {
    return null;
  }

  const historyText = recent
    .map(
      (entry, index) =>
        `${index + 1}. [${new Date(entry.timestamp).toLocaleString()}]\n   Task: ${entry.taskDescription}\n   Type: ${entry.taskType}\n   Commit: ${entry.commitMessage}\n`
    )
    .join("\n");

  return `📜 Workflow History (last ${recent.length} tasks)\n\n${historyText}`;
}

export function generateProjectSummary(history) {
  history = sanitize(history);
  if (!history || history.length === 0) {
    return "No workflow history available.";
  }

  const taskTypes = {};
  const recentTasks = history.slice(-20);

  for (const entry of recentTasks) {
    const type = entry.taskType || "other";
    taskTypes[type] = (taskTypes[type] || 0) + 1;
  }

  const typeSummary = Object.entries(taskTypes)
    .map(([type, count]) => `${type}: ${count}`)
    .join(", ");

  const totalTasks = history.length;
  const lastTask = history[history.length - 1];
  const lastActive = lastTask ? new Date(lastTask.timestamp).toLocaleDateString() : "Never";

  return `🧠 Project Knowledge Summary\n\n📊 Stats\n- Total tasks completed: ${totalTasks}\n- Recent task mix: ${typeSummary}\n- Last active: ${lastActive}\n\n📝 Recent tasks (last 5)\n${history.slice(-5).reverse().map((e, i) => `${i + 1}. ${e.taskDescription} (${e.taskType})`).join("\n")}`;
}

export function getContinueGuidance(status, profile = getToolProfile()) {
  switch (status.currentPhase) {
    case "implement": {
      const open = (status.definitionOfDone || []).filter(
        (item) => item && !isDeferred(item) && item.status !== "waived" && !(item.status === "done" && item.revision === status.dodRevision),
      );
      const dodHint =
        open.length > 0
          ? ` DoD still open: ${open.map((item) => `${item.id} (${item.text})`).join(", ")}.`
          : "";
      return `Apply the environment change inside the declared scope, then capture server verification with 'run_tests' { testCommand } — the server executes the command and records exit code and output.${dodHint}`;
    }
    case "verify": {
      const open = (status.definitionOfDone || []).filter(
        (item) => item && !isDeferred(item) && item.status !== "waived" && !(item.status === "done" && item.revision === status.dodRevision),
      );
      const dodHint =
        open.length > 0
          ? ` Prove each definition-of-done item with 'mark_dod_item' { id, evidence } — still open: ${open
              .map((item) => `${item.id} (${item.text})`)
              .join(", ")}.`
          : " All definition-of-done items are proven.";
      return `Verification captured.${dodHint} Then close the task with 'complete_task' { commitMessage } — the server recomputes the scope manifest and scans changed files.`;
    }
    case "coding": {
      const task = status.taskDescription ? ` "${status.taskDescription}"` : "";
      // Item DoD yang masih terbuka disebut di sini karena agen sering berhenti
      // di "implementasi selesai" dan lupa bahwa task-nya masih terkunci.
      const open = (status.definitionOfDone || []).filter(
        (item) => item && !isDeferred(item) && item.status !== "waived" && !(item.status === "done" && item.revision === status.dodRevision),
      );
      const dodHint =
        open.length > 0
          ? ` Prove each definition-of-done item with 'mark_dod_item' { id, evidence } - still open: ${open
              .map((item) => `${item.id} (${item.text})`)
              .join(", ")}.`
          : "";
      return `Describe your feature flow with Mermaid using 'create_feature_flow', then finish implementing${task} and run 'mark_bug_fixed' with a brief summary of the change.${dodHint}`;
    }
    case "testing":
      if (!status.testsCreated) {
        return "Create automated coverage now using 'create_tests' before recording any results.";
      }

      if (status.testsPassed) {
        return "With tests green, move on to 'create_documentation' and capture what changed.";
      }

      if (status.testsSkipped) {
        return "Document why tests were skipped using 'create_documentation' so the workflow can proceed.";
      }

      return status.testCommand
        ? `Fix any failing tests and re-run '${status.testCommand}'. Once they pass, record the results with 'run_tests'.`
        : "Run your automated tests and record the outcome with 'run_tests'. Fix any failures before moving forward.";
    case "documentation":
      return status.testsSkipped
        ? `Document the change (including manual QA for skipped tests) with 'create_documentation'. Reason recorded: ${status.testsSkippedReason || "(none provided)"}.`
        : "Capture your updates with 'create_documentation' (provide the documentation type and a short summary).";
    case "ready":
      return "Run 'check_ready_to_commit' to verify all prerequisite steps before committing.";
    case "commit":
      return "All checks passed—run 'commit_and_push' with your commit message (and optional branch).";
    case "release":
      return (
        "Commit recorded. Execute 'perform_release' with the release command you ran to publish changes" +
        (isToolAllowedInProfile("waive", profile)
          ? ", or call 'waive' with { gate: \"release\", reason } if no release is required."
          : ".")
      );
    case "ready_to_complete":
      return (
        "Release recorded. Prepare 'nextSteps' (1-5 items, 10-200 characters) when calling 'complete_task' - what should be done next - then close with 'complete_task'." +
        (isToolAllowedInProfile("history", profile)
          ? " 'history' with { view: \"next_steps\" } shows the stored recommendations in a later session."
          : "")
      );
    default:
      return "Review your workflow progress and complete the next required step.";
  }
}


export async function loadProjectSummary(workflowState) {
  const summaryPath = path.join(path.dirname(workflowState.stateFile), PROJECT_SUMMARY_FILENAME);
  try {
    const data = await fs.readFile(summaryPath, "utf-8");
    return sanitize(JSON.parse(data));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export const prdPath = path.join(__dirname, "..", "..", "docs", "PRD.md");

export function ensurePrdExists() {
  return existsSync(prdPath);
}

/** Kandidat berkas dokumentasi di akar repo, berurutan menurut prioritas. */
const README_CANDIDATES = [
  "README.md",
  "readme.md",
  "README",
  "README.rst",
  "README.txt",
  "docs/README.md",
];

/**
 * Apakah repo punya dokumentasi yang bisa dijaga, dan di mana README-nya.
 *
 * `hasDocumentation` salah berarti gerbang tidak memblokir apa pun: repo yang
 * dokumentasinya ada di tempat lain tidak boleh dihukum oleh aturan yang tidak
 * mengenal tempat itu.
 */
export function detectDocumentation(toplevel) {
  if (!toplevel) {
    return { hasDocumentation: false, readmePath: "" };
  }

  for (const candidate of README_CANDIDATES) {
    if (existsSync(path.join(toplevel, candidate))) {
      return { hasDocumentation: true, readmePath: candidate };
    }
  }

  if (existsSync(path.join(toplevel, "docs"))) {
    return { hasDocumentation: true, readmePath: "" };
  }

  return { hasDocumentation: false, readmePath: "" };
}

/**
 * Bahan mentah untuk `evaluateDocGate`, diambil dari git dan state.
 *
 * Dipisah dari aturannya (`docs.js`) supaya aturan itu tetap murni dan bisa
 * diuji tanpa repo. `available: false` berarti git tidak bisa dipakai - gerbang
 * lalu menjawab "tidak tahu" alih-alih memblokir.
 */
export async function loadDocGateInputs({ workflowState, git } = {}) {
  const state = workflowState?.state || {};
  const declaredFiles = Array.isArray(state.documentationFiles) ? state.documentationFiles : [];
  const dirtyAtStart = Array.isArray(state.dirtyAtStart) ? state.dirtyAtStart : [];

  if (!git || typeof git.getStatusOutput !== "function") {
    return {
      changedPaths: [],
      dirtyAtStart,
      declaredFiles,
      hasDocumentation: false,
      readmePath: "",
      available: false,
    };
  }

  let changedPaths = [];
  try {
    const output = await git.getStatusOutput();
    const parseFn =
      typeof git.parseStatusEntries === "function"
        ? git.parseStatusEntries
        : defaultParseStatusEntries;
    const entries = parseFn(output);
    changedPaths = entries.map((entry) => entry.path).filter(Boolean);
  } catch {
    changedPaths = [];
  }

  // Only paths recorded by commit_and_push belong to this task. A time-based
  // `getCommittedFilesSince(taskStartedAt)` scan is unsafe on a shared branch:
  // another session's commit lands in the same window and the documentation
  // gate starts reporting files this task never touched.
  const taskCommittedPaths = Array.isArray(state.taskCommittedPaths)
    ? state.taskCommittedPaths
    : [];
  if (taskCommittedPaths.length > 0) {
    changedPaths = Array.from(
      new Set([...changedPaths, ...taskCommittedPaths.map((p) => String(p ?? "").trim()).filter(Boolean)]),
    );
  }

  // Declared documentation is explicit evidence. Count it unless it was already
  // dirty before the task started; create_documentation has already verified it.
  const dirtyKeys = new Set(
    dirtyAtStart.map((entry) => pathKey(entry?.path ?? entry)).filter(Boolean),
  );
  for (const file of declaredFiles) {
    const candidate = String(file ?? "").trim();
    if (candidate && isDocumentationPath(candidate) && !dirtyKeys.has(pathKey(candidate))) {
      changedPaths.push(candidate);
    }
  }

  // A clean tree after a successful commit can still describe the task through
  // HEAD, but only when HEAD is the commit this task actually pushed. If another
  // session committed after us, HEAD is unrelated and must be ignored.
  if (
    changedPaths.length === 0 &&
    state.lastCommitSha &&
    typeof git.getHeadSha === "function" &&
    typeof git.getHeadChangedFiles === "function"
  ) {
    try {
      const head = String((await git.getHeadSha()) || "").trim();
      if (head && head === String(state.lastCommitSha).trim()) {
        const headFiles = await git.getHeadChangedFiles();
        if (Array.isArray(headFiles) && headFiles.length > 0) {
          changedPaths = Array.from(new Set(headFiles.filter(Boolean)));
        }
      }
    } catch {
      // Ignore HEAD changed-files lookup failure
    }
  }

  changedPaths = Array.from(new Set(changedPaths.filter(Boolean)));

  let toplevel = "";
  try {
    toplevel = String((await git.getToplevel()) || "").trim();
  } catch {
    toplevel = "";
  }

  const { hasDocumentation, readmePath } = detectDocumentation(toplevel);

  return { changedPaths, dirtyAtStart, declaredFiles, hasDocumentation, readmePath, available: true };
}

/**
 * Governance input restricted to the work this task actually owns.
 *
 * `collectGitContext` reads the whole working tree, including files another
 * session left dirty. complete_task must not demand documentation for those.
 */
export function taskOwnedGovernanceInput(state, govInput = {}, committedCtx = null) {
  const dirty = new Set(
    (Array.isArray(state?.dirtyAtStart) ? state.dirtyAtStart : [])
      .map((entry) => pathKey(entry?.path ?? entry))
      .filter(Boolean),
  );
  const taskPaths = Array.isArray(state?.taskCommittedPaths) ? state.taskCommittedPaths : [];
  const docs = Array.isArray(state?.documentationFiles) ? state.documentationFiles : [];
  const workingPaths = (Array.isArray(govInput.changedPaths) ? govInput.changedPaths : []).filter(
    (entry) => !dirty.has(pathKey(entry)),
  );
  // The baseRef diff is useful for documentation committed during the task, but
  // it also contains other sessions' source commits. Keep only its docs.
  const committedDocs = (Array.isArray(committedCtx?.changedPaths) ? committedCtx.changedPaths : [])
    .filter((entry) => isDocumentationPath(entry));
  const changedPaths = Array.from(
    new Set(
      [...workingPaths, ...committedDocs, ...taskPaths, ...docs]
        .map((entry) => String(entry ?? "").trim())
        .filter(Boolean),
    ),
  );
  const docContents = {
    ...(committedCtx?.docContents || {}),
    ...(govInput.docContents || {}),
  };
  return { ...govInput, changedPaths, docContents };
}
