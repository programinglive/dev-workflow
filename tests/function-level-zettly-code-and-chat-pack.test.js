import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseKnowledgeComments } from "../src/vendor/zettly-code/src/comments/knowledge-comments.js";
import { findUncoveredModifiedFunctions } from "../src/vendor/zettly-code/src/comments/function-gate.js";
import { buildAiChatPackMarkdown, writeAndSyncAiChatPack } from "../src/ai-chat-pack.js";

test("function-level @zettly-code gate rejects modified method when only class has @zettly-code", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zc-fn-gate-"));
  try {
    execFileSync("git", ["init"], { cwd: tmpDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: tmpDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: tmpDir, stdio: "ignore" });

    const srcDir = path.join(tmpDir, "src");
    fs.mkdirSync(srcDir, { recursive: true });
    const filePath = path.join(srcDir, "invoice.js");

    fs.writeFileSync(
      filePath,
      [
        "/**",
        " * @zettly-code ZC-INV-CLASS-001",
        " * @purpose Invoice service class handling billing operations.",
        " */",
        "export class InvoiceService {",
        "  calculateTotal(items) {",
        "    return items.reduce((sum, i) => sum + i.price, 0);",
        "  }",
        "}",
        "",
      ].join("\n"),
      "utf8"
    );

    execFileSync("git", ["add", "."], { cwd: tmpDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: tmpDir, stdio: "ignore" });

    // Now modify calculateTotal WITHOUT adding function-level @zettly-code
    const v2 = [
      "/**",
      " * @zettly-code ZC-INV-CLASS-001",
      " * @purpose Invoice service class handling billing operations.",
      " */",
      "export class InvoiceService {",
      "  calculateTotal(items) {",
      "    return items.reduce((sum, i) => sum + (i.price * (i.qty || 1)), 0);",
      "  }",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(filePath, v2, "utf8");

    const parsedV2 = parseKnowledgeComments({ relPath: "src/invoice.js", content: v2 });
    const uncoveredBefore = findUncoveredModifiedFunctions({
      resolvedRoot: tmpDir,
      relPath: "src/invoice.js",
      content: v2,
      fileAnnotations: parsedV2.annotations,
      isBugFixTask: false,
    });

    assert.equal(uncoveredBefore.length, 1);
    assert.equal(uncoveredBefore[0].name, "calculateTotal");

    // Now add function-level @zettly-code directly above calculateTotal
    const v3 = [
      "/**",
      " * @zettly-code ZC-INV-CLASS-001",
      " * @purpose Invoice service class handling billing operations.",
      " */",
      "export class InvoiceService {",
      "  /**",
      "   * @zettly-code ZC-INV-TOTAL-002",
      "   * @purpose Multiply unit price by item quantity when summing invoice totals.",
      "   */",
      "  calculateTotal(items) {",
      "    return items.reduce((sum, i) => sum + (i.price * (i.qty || 1)), 0);",
      "  }",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(filePath, v3, "utf8");

    const parsedV3 = parseKnowledgeComments({ relPath: "src/invoice.js", content: v3 });
    const uncoveredAfter = findUncoveredModifiedFunctions({
      resolvedRoot: tmpDir,
      relPath: "src/invoice.js",
      content: v3,
      fileAnnotations: parsedV3.annotations,
      isBugFixTask: false,
    });

    assert.deepEqual(uncoveredAfter, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("writeAndSyncAiChatPack creates local markdown file and publishes Zettly Note", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dw-chatpack-"));
  try {
    const calls = [];
    const fakeFetch = async (url, opts) => {
      calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
      return {
        ok: true,
        status: 201,
        body: [Buffer.from(JSON.stringify({ data: { id: 777, title: "[AI Chat Pack] Demo Task" } }))],
      };
    };

    const result = await writeAndSyncAiChatPack({
      projectDir: tmpDir,
      taskState: {
        projectDir: tmpDir,
        taskDescription: "Revamp Module History",
        taskType: "feature",
        zettly: { todoId: 1400, drawingUrl: "https://zettly.programinglive.com/draw/1002" },
        definitionOfDone: [{ id: "dod-1", text: "Direct search works", status: "done", evidence: "Verified live" }],
      },
      entry: {
        taskDescription: "Revamp Module History",
        taskType: "feature",
        commitMessage: "feat(reports): revamp module history",
        aiSuggestions: ["Add export PDF option"],
      },
      changedFiles: ["app/Http/Livewire/ModuleHistoryInvoiceReportForm.php"],
      zettlyOptions: {
        env: { DEVWF_ZETTLY_SYNC: "1" },
        config: { base: "https://zettly.programinglive.com", token: "test-token" },
        fetchImpl: fakeFetch,
      },
    });

    assert.equal(result.ok, true);
    assert.ok(result.localPath && fs.existsSync(result.localPath));
    assert.equal(result.zettlyNoteId, 777);
    assert.equal(result.zettlyNoteUrl, "https://zettly.programinglive.com/notes?note=777");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://zettly.programinglive.com/api/v1/notes");
    assert.match(calls[0].body.title, /^\[AI Chat Pack\]/);
    assert.match(calls[0].body.description, /Ready-to-Paste Prompt/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
