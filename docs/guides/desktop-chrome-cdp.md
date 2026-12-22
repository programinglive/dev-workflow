# Desktop Chrome CDP Remote Debugging and DOM Injection

> Runbook for future AI sessions on HELLOWORLD, MMCH, and Mac. When the
> owner asks to "remote" the already-open desktop Chrome, inject into its
> DOM, or split the screen (agent terminal left, browser right), follow
> this guide instead of improvising with pixel clicks.

## TL;DR for a new session

1. **Check first** whether CDP is already alive:
   `GET http://127.0.0.1:9222/json/version` and `GET /json/list`.
   - If it responds, skip to step 4 (inject). Do not relaunch anything.
2. **Never touch the owner's live profile.** Do not close, relaunch, or
   edit files of the Chrome the owner is signed in with. In particular
   **never junction/symlink the live profile directory into a clone
   root**: two Chromes writing one physical profile under different
   `Local State` files corrupts the original `Preferences`
   (account_info lost) and logs the owner out of web apps. This
   happened on 2026-12-22; see Pitfalls.
3. **Prove CDP on an isolated full copy** (see below) launched
   **concurrently** with the original, using
   `--remote-debugging-port=9222`. Chrome >= 136 refuses the debugging
   port on the default user-data-dir, so the copy root is required.
4. **Verify**: `/json/version` (Browser string), `/json/list` (page
   target with the expected URL), then inject with Node
   `Runtime.evaluate` (see snippet). Confirm by reading the value back.
5. **Login caveat**: even a full copy may redirect to
   `/auth/login?next=...` because the server can reject the copied
   session. The CDP port still works. Treat "login preserved" as
   unverified until `/json/list` shows the app URL **without** an auth
   redirect and `Runtime.evaluate` reads an authenticated page.
   Owner sign-in in the clone window is acceptable only when the owner
   is present and asks for it. Never enter credentials yourself.
6. **Split screen**: resize/move with `MoveWindow`/`SetWindowPos`:
   terminal (OpenCode) left half, Chrome right half. Capture a
   full-screen screenshot as evidence.
7. **Cleanup**: close only the clone Chrome. The owner's original
   Chrome was never closed or reconfigured.

## Why a full-copy clone user-data-dir

- Chrome 159 (and >= 136) prints
  `DevTools remote debugging requires a non-default data directory`
  and refuses `--remote-debugging-port` on
  `%LOCALAPPDATA%\Google\Chrome\User Data`.
- The copy preserves the login encryption key: copy `Local State`
  (holds the DPAPI-encrypted cookie key) into the clone root.
- **Copy** the active profile directory (`Default`) into the clone
  root. Do **not** junction/symlink it. A junction makes the clone
  and the original write the same physical files (Preferences,
  Cookies, Local Storage) while each Chrome believes it owns an
  independent user-data-dir; on shutdown the clone rewrites the
  shared profile without the original account state. The original
  profile then loses `account_info` and every web session that
  depends on it.

Clone layout (Windows example):

```text
%LOCALAPPDATA%\opencode-remote-chrome-userdata\   <- clone root (no spaces)
  Local State                                       <- copied (cookie key)
  Default\                                          <- full copy of ...\User Data\Default
```

macOS equivalent: `~/Library/Application Support/opencode-remote-chrome-userdata`
with `Local State` copied and `Default` copied from
`~/Library/Application Support/Google/Chrome/Default`.

Linux equivalent: `~/.config/opencode-remote-chrome-userdata`
with `Local State` copied and `Default` copied from
`~/.config/google-chrome/Default`.

## Launch the isolated clone (Windows PowerShell)

This runs **concurrently** with the owner's Chrome. Do not close the
owner's window first.

```powershell
$clone = "$env:LOCALAPPDATA\opencode-remote-chrome-userdata"
$src   = "$env:LOCALAPPDATA\Google\Chrome\User Data"
New-Item -ItemType Directory -Force $clone | Out-Null
Copy-Item "$src\Local State" "$clone\Local State" -Force
Copy-Item "$src\Default" "$clone\Default" -Recurse -Force
# Remove lock/singleton files from the copy (the original keeps running):
Remove-Item "$clone\Default\SingletonLock","$clone\Default\SingletonCookie","$clone\Default\SingletonSocket" -Force -ErrorAction SilentlyContinue

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$url    = "https://chatgpt.com"
Start-Process $chrome -ArgumentList @(
  "--remote-debugging-port=9222",
  "--user-data-dir=`"$clone`"",
  "--profile-directory=Default",
  "--no-first-run",
  "--window-position=960,0",
  "--window-size=960,1040",
  $url
)
```

Copying a live profile can hit locked files (Cookies database,
databases). Copy what succeeds; locked transient files are not
critical for proving the CDP endpoint. If `Cookies` cannot be copied
while the original runs, the clone simply starts logged out, which
is acceptable for the injection proof.

On macOS:

```bash
clone="$HOME/Library/Application Support/opencode-remote-chrome-userdata"
src="$HOME/Library/Application Support/Google/Chrome"
mkdir -p "$clone"
cp "$src/Local State" "$clone/Local State"
rsync -a --exclude 'Singleton*' "$src/Default/" "$clone/Default/"
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$clone" \
  --profile-directory=Default \
  --no-first-run \
  "https://chatgpt.com"
```

On Linux: same shape with `~/.config/google-chrome` as `$src` and
`google-chrome` (or `chromium`) as the binary.

## Verify the endpoint

```powershell
Invoke-RestMethod http://127.0.0.1:9222/json/version
Invoke-RestMethod http://127.0.0.1:9222/json/list |
  Select-Object type, title, url
```

Expect `Browser: Chrome/<version>` and a `page` target whose `url`
matches the page you launched. If `/json/*` returns 404 on the HTTP
port but `/json/version` works, use the browser websocket URL from
`/json/version` (`webSocketDebuggerUrl`) and `Target.getTargets`.

## Inject into the DOM (Node, no dependencies)

Node >= 20 ships a global `WebSocket` and `fetch`. This snippet reads
`document.title`, proves the session state, injects a temporary proof
banner, and reads it back:

```js
const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.find(t => t.type === 'page' && t.url.includes('chatgpt.com'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 1;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const i = id++;
  pending.set(i, resolve);
  ws.send(JSON.stringify({ id: i, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

console.log(await evaluate('document.title'));
console.log(await evaluate(`(() => {
  document.getElementById('__dw_proof__')?.remove();
  const el = document.createElement('div');
  el.id = '__dw_proof__';
  el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#DC2626;color:#fff;font:600 16px system-ui;padding:10px 18px;border-radius:999px';
  el.textContent = 'CDP DOM INJECT OK';
  document.documentElement.appendChild(el);
  return el.textContent;
})()`));
console.log(await evaluate(`document.getElementById('__dw_proof__')?.textContent || null`));
ws.close();
```

Rules:

- Always read back what you wrote (`getElementById(...)?.textContent`).
  A banner you cannot read back is not proof.
- Prefer `Runtime.evaluate` with `returnByValue: true` for values and
  DOM writes. For typing, prefer CDP `Input.insertText` or dispatching
  real input events after focusing the element; synthetic
  `element.value = ...` plus `dispatchEvent` often does not trigger
  framework handlers (React controlled inputs).
- Remove proof banners when done:
  `document.getElementById('__dw_proof__')?.remove()`.

## Split screen (agent left, browser right)

1. Force the Chrome window to the foreground (Alt-tap +
   `AttachThreadInput` + `SetForegroundWindow`, or simply minimize
   the occluding terminal first).
2. `MoveWindow`/`SetWindowPos`:
   - Terminal (OpenCode window): left half of the work area.
   - Chrome window: right half (`x = workWidth/2`).
3. Screenshot the **full screen** (`CopyFromScreen` of the whole
   virtual screen) so both halves are visible in one evidence image.
   A window-only `PrintWindow` capture cannot prove a split layout.

## Fallbacks when CDP is unavailable

- **UI Automation (Windows)**: `ExpandCollapsePattern.Expand()`,
  `InvokePattern.Invoke()`, `ValuePattern.SetValue(text)` on the
  prompt `Edit`, `SelectionItemPattern.Select()` on tabs. This works
  without any debugging port and was how ChatGPT project navigation
  and prompt submission were done before CDP. UIA exposes the Chrome
  shell (tabs, omnibox) reliably; page internals appear as
  accessibility elements (Edit/Button/List) but not as DOM.
- **Screenshots**: `PrintWindow` renders an occluded window;
  `CopyFromScreen` needs the window visible/foreground. Use
  `PrintWindow` for proof when the terminal would cover the browser.
- **Playwright profile** (`opencode-playwright-profile`,
  `--remote-debugging-pipe`): fully CDP-controllable, but it is a
  *different* profile/account. Never present its page as the owner's
  desktop page.

## Pitfalls

- **Default-dir refusal**: `--remote-debugging-port` on the default
  user-data-dir is ignored/refused on modern Chrome. Use the clone.
- **Shared profile via junction/symlink corrupts the original**
  (2026-12-22 incident): a clone whose `Default` points at the live
  profile rewrites the owner's `Preferences` on exit (account_info
  dropped), logging the owner out of ChatGPT/Google in the original
  Chrome. Full copy only, and run the clone **without** closing the
  original. There is no backup of the pre-clone `Preferences` on
  that machine; recovery required a manual owner re-login.
- **Login not preserved**: copied `Local State` + copied profile
  still redirected ChatGPT to `/auth/login?next=...` in the
  2026-12-22 proof. Treat "login preserved" as unverified until
  `/json/list` shows the app URL *without* an auth redirect and
  `Runtime.evaluate` reads an authenticated page. Owner sign-in in
  the clone window is acceptable only when the owner is present.
- **Profile lock**: two Chromes on the same real profile fight over
  `SingletonLock`. The full-copy clone has its own lock files; strip
  copied `Singleton*` files before launch. The clone must never
  share files with the original.
- **Foreground lock**: a background process cannot steal focus
  reliably. Minimize the terminal, use the Alt-tap +
  `AttachThreadInput` force-foreground trick, and verify with
  `GetForegroundWindow()` before sending keystrokes. Keystrokes sent
  to the wrong window land in the terminal (observed 2026-12-22:
  paste into OpenCode instead of ChatGPT).
- **Wrong element**: sidebar micro-buttons share names with main
  controls (e.g. `New chat in mmch` 20x20 button vs prompt `Edit`
  401x26). Always match by control type **and** size/rect before
  `SetValue`/`Invoke`.
- **Cleanup**: close only the clone Chrome. Delete the clone root
  only when the owner agrees; it is a full copy and safe to remove.

## Fleet distribution (how every new session knows this)

- This file is the canonical runbook in the `dev-workflow` repo.
- `MANAGED_RULE_BLOCK` in `managed/rollout.cjs` carries a mandatory
  pointer rule; `node managed/rollout.cjs --rules-only` (or a full
  rollout) syncs it into `~/.codex/AGENTS.md`,
  `~/.config/opencode/AGENTS.md`, and `.gemini/GEMINI.md` on
  HELLOWORLD, Mac, and MMCH, and force-restarts the fleet.
- `workflow-guidance.js` carries the matching MCP guidance rule, so
  sessions connected to the server also see it after a release.
- The portable helper scripts live next to this guide's source in the
  repo under `scripts/desktop-chrome-cdp/` (Windows `.ps1`, Node
  `.mjs`); run the same steps on macOS/Linux with the shell variants
  above. No per-device edits are needed: paths derive from
  `%LOCALAPPDATA%` / `$HOME`, never from hard-coded hostnames.

## Provenance

Proven live on 2026-12-22 (HELLOWORLD, Chrome 159.0.8154.113) in two
steps: (1) a junction-based clone proved the CDP mechanics
(`--remote-debugging-port=9222` -> `/json/version` OK ->
`Runtime.evaluate` banner injected and read back) but corrupted the
shared live profile, which is why this guide now mandates full-copy;
(2) the corrected full-copy concurrent clone re-proved the endpoint
and DOM injection while the owner's original Chrome kept running
untouched.
