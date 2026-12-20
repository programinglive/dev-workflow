import fs from "node:fs";
import path from "node:path";
import { createZettlyClient, resolveZettlyConfig, zettlySyncEnabled } from "../zettly-client.js";

/**
 * @zettly-code ZC-DW-CHATPACK-001
 * @purpose Build a compact, copy-paste-ready Markdown context pack for external AI chats (Claude, ChatGPT, Gemini) so the owner can continue analysis or brainstorming with minimal token cost.
 */
export function buildAiChatPackMarkdown({
  taskState = {},
  entry = {},
  changedFiles = [],
  zettlyCodeNotes = [],
  zettlyTodoId = null,
} = {}) {
  const projectDir = taskState.projectDir || "";
  const projectName = projectDir ? path.basename(projectDir) : "project";
  const title = entry.taskDescription || taskState.taskDescription || "Completed Task";
  const taskType = entry.taskType || taskState.taskType || "feature";
  const taskKind = entry.kind || taskState.contract?.kind || "code";
  const commitMessage = entry.commitMessage || "";
  const drawingUrl = taskState.zettly?.drawingUrl || taskState.featureFlow?.drawingUrl || "";
  const mermaid = taskState.featureFlow?.mermaidCode || "";
  const dodItems = Array.isArray(taskState.definitionOfDone) ? taskState.definitionOfDone : [];
  const nextSteps = Array.isArray(entry.aiSuggestions) ? entry.aiSuggestions : [];

  const lines = [
    `# AI Chat Context Pack — ${title}`,
    "",
    `- **Project:** \`${projectName}\``,
    `- **Type:** \`${taskType}\``,
    `- **Kind:** \`${taskKind}\``,
    commitMessage ? `- **Commit / Summary:** ${commitMessage}` : null,
    zettlyTodoId ? `- **Zettly Todo:** #${zettlyTodoId}` : null,
    drawingUrl ? `- **Architecture Flow (Zettly Draw):** ${drawingUrl}` : null,
    "",
    "## 1. Verified Outcome (Definition of Done)",
  ].filter((l) => l !== null);

  if (dodItems.length > 0) {
    for (const item of dodItems) {
      const mark = item.status === "done" || item.done ? "[x]" : "[ ]";
      const evidence = item.evidence ? ` — ${item.evidence}` : "";
      lines.push(`- ${mark} ${item.text || item.title || item.id}${evidence}`);
    }
  } else {
    lines.push(`- ${commitMessage || title}`);
  }

  if (mermaid) {
    lines.push("", "## 2. Architecture Flow", "```mermaid", mermaid.trim(), "```");
  }

  if (changedFiles.length > 0) {
    lines.push("", "## 3. Changed Files");
    for (const f of changedFiles.slice(0, 25)) {
      lines.push(`- \`${f}\``);
    }
    if (changedFiles.length > 25) {
      lines.push(`- _(+${changedFiles.length - 25} more files)_`);
    }
  }

  if (entry.environment && typeof entry.environment === "object") {
    const env = entry.environment;
    const diff = env.diff || {};
    lines.push(
      "",
      "## 3b. Environment Scope Summary",
      `- **Scope paths:** ${(env.scopePaths || []).slice(0, 10).join(", ") || "(none)"}`,
      `- **Baseline:** ${env.baselineId || "none"} (${env.baselineFileCount ?? 0} file(s))`,
      `- **Manifest diff:** ${(diff.added || []).length} added · ${(diff.modified || []).length} modified · ${(diff.removed || []).length} removed · ${diff.unchanged ?? 0} unchanged`,
      `- **Verification:** ${(env.verificationIds || []).join(", ") || "(none)"}`,
      `- **Secret scan:** ${env.sensitiveScan?.ok ? "clean" : "failed"} (${env.sensitiveScan?.scannedFiles ?? 0} file(s))`,
      `- **Release gate:** ${env.releaseGate || "not_applicable"}`,
      env.noChangeReason ? `- **No-change reason:** ${env.noChangeReason}` : null,
    );
    if (lines[lines.length - 1] === null) lines.pop();
  }

  if (zettlyCodeNotes.length > 0) {
    lines.push("", "## 4. Key Symbols & Invariants (`@zettly-code`)");
    for (const note of zettlyCodeNotes.slice(0, 15)) {
      const sym = note.attached_symbol ? ` (\`${note.attached_symbol}\`)` : "";
      lines.push(`- **${note.id}**${sym} — ${note.purpose || ""}`);
      if (note.invariant) lines.push(`  - _Invariant:_ ${note.invariant}`);
      if (note.rootCause) lines.push(`  - _Root cause:_ ${note.rootCause}`);
      if (note.fix) lines.push(`  - _Fix:_ ${note.fix}`);
    }
  }

  if (nextSteps.length > 0) {
    lines.push("", "## 5. Recommended Next Steps");
    for (const step of nextSteps.slice(0, 8)) {
      lines.push(`- ${typeof step === "string" ? step : step.text || JSON.stringify(step)}`);
    }
  }

  lines.push(
    "",
    "## 6. Ready-to-Paste Prompt (Claude / ChatGPT / Gemini)",
    "```text",
    `Based on the verified context pack above for project "${projectName}" (${title}), please help me review/extend the next step concisely without asking for the full codebase:`,
    "[Write your follow-up question or instruction here]",
    "```",
    ""
  );

  return lines.join("\n");
}

/**
 * @zettly-code ZC-DW-CHATPACK-002
 * @purpose Persist the generated AI Chat Context Pack locally under .dev-workflow/chat-packs/ and publish it as a Zettly Note so the owner can open Zettly, copy, and paste directly into Claude, ChatGPT, or Gemini.
 */
export async function writeAndSyncAiChatPack({
  projectDir = "",
  taskState = {},
  entry = {},
  changedFiles = [],
  zettlyCodeNotes = [],
  zettlyOptions = {},
} = {}) {
  const zettlyTodoId = taskState.zettly?.todoId || null;
  const title = entry.taskDescription || taskState.taskDescription || "Completed Task";
  const markdown = buildAiChatPackMarkdown({
    taskState,
    entry,
    changedFiles,
    zettlyCodeNotes,
    zettlyTodoId,
  });

  const slug = String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56) || "task";
  const datePrefix = new Date().toISOString().slice(0, 10);
  const fileName = `${datePrefix}-${slug}.md`;

  let localPath = null;
  if (projectDir && fs.existsSync(projectDir)) {
    try {
      const dir = path.join(projectDir, ".dev-workflow", "chat-packs");
      fs.mkdirSync(dir, { recursive: true });
      localPath = path.join(dir, fileName);
      fs.writeFileSync(localPath, markdown, "utf8");
    } catch {
      localPath = null;
    }
  }

  let zettlyNoteId = null;
  let zettlyNoteUrl = null;
  let syncError = null;

  const env = zettlyOptions?.env || process.env;
  if (zettlySyncEnabled(env)) {
    try {
      const config = zettlyOptions?.config || (await resolveZettlyConfig(env));
      if (config) {
        const client = createZettlyClient(config, {
          fetchImpl: zettlyOptions?.fetchImpl || fetch,
          timeoutMs: zettlyOptions?.timeoutMs || 8000,
        });
        const noteTitle = `[AI Chat Pack] ${title}`.slice(0, 250);
        const res = await client.request("POST", "/notes", {
          title: noteTitle,
          description: markdown,
        });
        const created = res?.data || res;
        zettlyNoteId = created?.id || null;
        if (zettlyNoteId) {
          zettlyNoteUrl = `${config.base}/notes?note=${zettlyNoteId}`;
        }
      }
    } catch (err) {
      syncError = err?.message || "Zettly note sync failed";
    }
  }

  const parts = [];
  if (localPath) parts.push(`Local: ${localPath}`);
  if (zettlyNoteUrl) parts.push(`Zettly Note #${zettlyNoteId}: ${zettlyNoteUrl}`);
  else if (syncError) parts.push(`Zettly Note sync skipped (${syncError})`);

  return {
    ok: Boolean(localPath || zettlyNoteId),
    localPath,
    zettlyNoteId,
    zettlyNoteUrl,
    markdown,
    note: parts.length > 0 ? `AI Chat Pack ready — ${parts.join(" | ")}` : "",
  };
}
