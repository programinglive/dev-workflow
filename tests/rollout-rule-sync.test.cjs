const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('device-entry prefers canonical DEVWF_MONITOR_URL and DEVWF_RELEASE_URL from opencode.json', () => {
  const entrySource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'device-entry.cjs'), 'utf8');
  assert.match(
    entrySource,
    /DEVWF_MONITOR_URL/,
    'device-entry must enforce canonical DEVWF_MONITOR_URL from opencode.json over stale client configs',
  );
  assert.match(
    entrySource,
    /DEVWF_RELEASE_URL/,
    'device-entry must support DEVWF_RELEASE_URL configuration',
  );
});

test('workflow-guidance exports CLI-First, Mandatory Mermaid Flow, Pareto Priority, Business-Process-First / Daily Sentry Zero, and PR Reversibility rules without private host assumptions', () => {
  const guidanceSource = fs.readFileSync(path.join(__dirname, '..', 'workflow-guidance.js'), 'utf8');
  assert.match(guidanceSource, /CLI-First/);
  assert.match(guidanceSource, /Mandatory Mermaid Flow Design Gate/);
  assert.match(guidanceSource, /Pareto 80\/20 Priority-First Execution/);
  assert.match(guidanceSource, /Business-Process-First Hierarchy/);
  assert.match(guidanceSource, /Daily Sentry Zero/);
  assert.match(guidanceSource, /UI\/UX polish, cosmetics, and localization \(i18n\) ALWAYS LAST/);
  assert.match(guidanceSource, /PR\/MR Reversibility & Release-Safety Gate/);
  assert.match(guidanceSource, /Mobile-First Web Architecture/);
});

test('managed rollout rule block mandates calendar work-log placement', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /Calendar work log/);
  assert.match(rolloutSource, /due_date/);
  assert.match(rolloutSource, /Asia\/Jakarta/);
});

test('managed rollout rule block enforces Mobile-First Web Architecture', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /Mobile-First Web Architecture/);
  assert.match(rolloutSource, /360-390px/);
  assert.match(rolloutSource, /44x44px/);
});

test('managed rollout rule block mandates SSH config Host aliases (never bare hostname with assumed local user)', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /SSH targets: always use the ~\/\.ssh\/config Host alias/);
  assert.match(rolloutSource, /never a bare hostname/);
  assert.match(rolloutSource, /ssh -G <alias>/);
  assert.match(rolloutSource, /timeless-fatmawati-pos/);
  assert.match(rolloutSource, /ministry-pos/);
});

test('managed rollout rule block enforces Business-Process-First, Daily Sentry Zero, and UI/UX-Last priority hierarchy', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /Business-Process-First Hierarchy/);
  assert.match(rolloutSource, /Daily Sentry Zero/);
  assert.match(rolloutSource, /UI\/UX Polish, Cosmetics & Localization \(i18n\) ALWAYS LAST/);
});

test('managed rollout and guidance mandate the desktop Chrome CDP runbook with full-copy clone', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /Desktop Chrome CDP \/ DOM injection \(mandatory runbook\)/);
  assert.match(rolloutSource, /full-copy clone/);
  assert.match(rolloutSource, /never a junction\/symlink to the live profile/);
  assert.match(rolloutSource, /docs\/guides\/desktop-chrome-cdp\.md/);

  const guidanceSource = fs.readFileSync(path.join(__dirname, '..', 'workflow-guidance.js'), 'utf8');
  assert.match(guidanceSource, /Desktop Chrome CDP \/ DOM injection/);
  assert.match(guidanceSource, /DESKTOP_CHROME_CDP_RULE/);
  assert.match(guidanceSource, /full-copy clone/);
});

test('managed rollout and guidance mandate the Obscura browser selection rule', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /Obscura/);
  assert.match(rolloutSource, /docs\/guides\/obscura-browser\.md/);

  const guidanceSource = fs.readFileSync(path.join(__dirname, '..', 'workflow-guidance.js'), 'utf8');
  assert.match(guidanceSource, /OBSCURA_BROWSER_RULE/);
  assert.match(guidanceSource, /Obscura/);
  assert.match(guidanceSource, /--dump text/);
});

test('Obscura browser guide exists documenting pin, pilot results, limits and rollback', () => {
  const guide = fs.readFileSync(path.join(__dirname, '..', 'docs', 'guides', 'obscura-browser.md'), 'utf8');
  assert.match(guide, /v0\.2\.9/);
  assert.match(guide, /checksum/i);
  assert.match(guide, /Smoke 5/);
  assert.match(guide, /rollback/i);
  // Claude closing-review tightening (2026-12-27): truncation and recall caveats must be explicit.
  assert.match(guide, /reaching the budget limit must be treated as truncated/);
  assert.match(guide, /numbers, prices, versions, and "not on the page" claims/);
  assert.match(guide, /Rollback tested/);
  assert.match(guide, /Security advisory/);
});

test('desktop Chrome CDP runbook and helpers exist and forbid shared-profile clones', () => {
  const guide = fs.readFileSync(path.join(__dirname, '..', 'docs', 'guides', 'desktop-chrome-cdp.md'), 'utf8');
  assert.match(guide, /full-copy/i);
  assert.match(guide, /Runtime\.evaluate/);
  assert.match(guide, /127\.0\.0\.1:9222/);

  const launcher = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'desktop-chrome-cdp', 'launch-clone.ps1'), 'utf8');
  assert.match(launcher, /remote-debugging-port/);
  assert.doesNotMatch(launcher, /ItemType Junction/);

  const injector = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'desktop-chrome-cdp', 'inject.mjs'), 'utf8');
  assert.match(injector, /Runtime\.evaluate/);
});
