/**
 * Isolasi state untuk seluruh proses tes.
 *
 * MASALAH NYATA
 * -------------
 * `resolveStateFile()` memilih proyek dari `process.cwd()`. Karena tes dijalankan
 * dari akar paket ini, dan akar paket punya `package.json`, setiap
 * `new WorkflowState()` tanpa argumen menulis ke `.state/workflow-state.json`
 * MILIK REPO.
 *
 * Akibatnya, 31 Oktober 2026, menjalankan `npm test` di tengah pekerjaan
 * menghapus task yang sedang berjalan: `get_workflow_status` tiba-tiba
 * melaporkan task bernama sebuah tes, dan seluruh langkah workflow (feature
 * flow, tes, dokumentasi) hilang. Diukur saat itu: 16 dari 53 berkas tes
 * mengubah `.state/workflow-state.json` milik repo.
 *
 * Berkas ini dijalankan lewat `node --import ./tests/setup-env.js --test`,
 * sekali per proses tes, SEBELUM modul mana pun dimuat.
 *
 * Yang diarahkan ke direktori sementara hanya dua hal yang memang menulis:
 * state workflow dan basis data state. Tes yang sengaja menguji pemilihan path
 * menghapus variabel ini sendiri, jadi perilaku aslinya tetap bisa diuji.
 */

import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Satu direktori per proses tes: cukup unik, dan mudah dibersihkan.
const stateDir = mkdtempSync(path.join(tmpdir(), "dev-workflow-test-state-"));

process.env.DEV_WORKFLOW_STATE_FILE = path.join(stateDir, "workflow-state.json");
process.env.DEV_WORKFLOW_DB_PATH = path.join(stateDir, "workflow-state.db");

// Cermin kompatibilitas menulis ke `<paket>/.state/workflow-state.json` tanpa
// peduli di mana state sebenarnya berada. Itulah jalur yang membuat tes
// menghapus task yang sedang berjalan. Matikan selama tes.
process.env.DEV_WORKFLOW_NO_COMPAT_LINKS = "1";

// Penanda supaya tes bisa membuktikan isolasi ini aktif.
process.env.DEV_WORKFLOW_TEST_STATE_DIR = stateDir;

// Pelaporan monitor DIMATIKAN untuk seluruh suite.
//
// MASALAH NYATA (1 November 2026): state sudah diisolasi, tetapi monitor tidak.
// Mesin yang punya DEVWF_MONITOR_URL di environment-nya - yaitu mesin yang
// memang sedang memakai dashboard - menjalankan `npm test` dan diam-diam
// mengirim setiap sesi palsu dari suite ke dashboard PRODUKSI. Hasilnya:
// sembilan kartu "Task sesi X", "Task tanpa metadata", "Task milik sesi A/B"
// berjejer di layar tablet, dan sesi sungguhan tenggelam di antaranya.
//
// Dikosongkan, bukan dihapus: `monitorUrl()` memperlakukan string kosong
// sebagai "mati", dan tes yang sengaja menguji pelaporan mengisi variabel ini
// sendiri (tests/monitor-*.test.js).
process.env.DEVWF_MONITOR_URL = "";
process.env.DEVWF_ZETTLY_SYNC = '0';
process.env.DEVWF_REQUIRE_FOCUS = process.env.DEVWF_REQUIRE_FOCUS || '';

// Tool profiles also resolve from ~/.devworkflow/profile.json. Pin the default
// profile so a developer who ran `devwf setup --profile core` on their machine
// does not change what the suite registers. Tests that exercise other profiles
// set the variable themselves.
process.env.DEVWF_TOOL_PROFILE = process.env.DEVWF_TOOL_PROFILE || 'full';

function cleanup() {
  try {
    rmSync(stateDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows kadang masih menahan handle SQLite. Direktori ini ada di tmpdir,
    // jadi sisa berkasnya tidak merusak apa pun - jangan gagalkan tes karenanya.
  }
}

process.once("exit", cleanup);

// The suite must not borrow the developer's worktree either. `start_task`
// resolves a project from the working directory, and on Windows the live MCP
// process holds the OS kernel mutex for this checkout, so every task start was
// refused while the suite ran next to an active session. A throwaway Git
// repository gives each test process its own canonical worktree, so the
// handlers are exercised without competing for the real repository.
const { execFileSync } = await import("node:child_process");
const projectDir = mkdtempSync(path.join(tmpdir(), "dev-workflow-test-project-"));
execFileSync("git", ["init", "-q"], { cwd: projectDir });
writeFileSync(path.join(projectDir, "README.md"), "# Isolated test project\n");
process.env.WORKFLOW_PROJECT_DIR = projectDir;

process.once("exit", () => {
  try {
    rmSync(projectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // The directory is disposable and lives in tmpdir.
  }
});

