import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('active install instruction uses the current npm package name', () => {
  const readme = read('README.md');
  assert.match(readme, /npm install -g @programinglive\/dev-workflow\n/);
  assert.doesNotMatch(readme, /npm install -g @programinglive\/dev-workflow-mcp-server/);
});

test('legacy npm package migration is documented and unpublish stays gated', () => {
  const readme = read('README.md');
  const spec = read('docs/superpowers/specs/2026-11-29-legacy-npm-package-removal-design.md');
  assert.match(readme, /### Legacy npm package/);
  assert.match(spec, /UNPUBLISH_GATED/);
  assert.match(spec, /@programinglive\/dev-workflow-mcp-server/);
});

test('package manifest publishes the current name', () => {
  const manifest = JSON.parse(read('package.json'));
  assert.equal(manifest.name, '@programinglive/dev-workflow');
});
