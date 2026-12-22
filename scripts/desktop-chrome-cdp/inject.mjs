/**
 * @zettly-code DW-DESKTOP-CHROME-CDP-001
 * @purpose Inject and verify a proof banner in the CDP-attached page DOM.
 * @bug-fix CDP-PROFILE-CORRUPTION-001
 * @root-cause DOM injection was attempted through a shared junction profile instead of an isolated CDP clone.
 * @fix Connect to the full-copy clone target, Runtime.evaluate the banner, and read it back.
 * @tests tests/rollout-rule-sync.test.cjs
 *
 * CDP DOM injection helper (Node >= 20, no dependencies). Connects to the
 * page target on 127.0.0.1:9222, reads document.title, injects a temporary
 * proof banner via Runtime.evaluate, reads it back.
 * Usage: node scripts/desktop-chrome-cdp/inject.mjs [urlSubstring] [port]
 */
const urlSub = process.argv[2] || 'chatgpt.com';
const port = Number(process.argv[3] || 9222);

const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
const targets = await listRes.json();
const page = targets.find((t) => t.type === 'page' && t.url.includes(urlSub));
if (!page) {
  console.error('NO_PAGE_TARGET', JSON.stringify(targets.map((t) => t.url)));
  process.exit(1);
}
console.log('PAGE', page.title, page.url);

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let nextId = 1;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.error) throw new Error(JSON.stringify(r.error));
  if (r.result?.exceptionDetails) {
    throw new Error('EXCEPTION ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  }
  return r.result?.result?.value;
}

console.log('TITLE:', await evaluate('document.title'));
console.log('HREF:', await evaluate('location.href'));
const state = await evaluate(`(() => {
  const t = document.body ? document.body.innerText.slice(0, 4000) : '';
  return {
    len: t.length,
    hasLoginWall: /Log in|Sign up/i.test(t.slice(0, 800)),
    hasPrompt: /Ask ChatGPT/.test(t)
  };
})()`);
console.log('PAGE_STATE:', JSON.stringify(state));

const banner = await evaluate(`(() => {
  const id = '__dw_cdp_proof_banner__';
  document.getElementById(id)?.remove();
  const el = document.createElement('div');
  el.id = id;
  el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#DC2626;color:#fff;font:600 16px/1.4 system-ui,sans-serif;padding:10px 18px;border-radius:999px;box-shadow:0 8px 30px rgba(0,0,0,.35)';
  el.textContent = 'CDP DOM INJECT OK - Runtime.evaluate via 127.0.0.1:${port}';
  document.documentElement.appendChild(el);
  return el.textContent;
})()`);
console.log('BANNER:', banner);
console.log('BANNER_CHECK:', await evaluate(`document.getElementById('__dw_cdp_proof_banner__')?.textContent || null`));

ws.close();
console.log('INJECT_DONE');
