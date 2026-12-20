import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTaskContext, mergeTaskContext, renderTaskContext, summarizeTaskContext } from '../src/task-context.js';
import { getToolList } from '../tools/definitions.js';
import { handleRefineWithAi } from '../tools/handler-modules/refine-with-ai.js';
import { syncZettlyTask, assignWorkflowIdentity } from '../zettly-workflow.js';

test('normalizeTaskContext accepts missing context and dedupes bounded items', () => {
  assert.deepEqual(normalizeTaskContext(undefined), { ok: true, context: null });
  assert.deepEqual(normalizeTaskContext({}), { ok: true, context: null });

  const result = normalizeTaskContext({
    findings: ['Gateway retired the old model', 'gateway retired the old model'],
    solution: 'Point the allowlist at currently served free models and add a drift guard.',
    relatedFiles: ['tools\\definitions.js', './zettly-workflow.js'],
    evidence: ['GET /v1/models returned 95 models'],
    constraints: ['Keep the old start_task payload valid'],
    relatedTodos: [1721, 1721],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.context.findings, ['Gateway retired the old model']);
  assert.deepEqual(result.context.relatedFiles, ['tools/definitions.js', 'zettly-workflow.js']);
  assert.deepEqual(result.context.relatedTodos, [1721]);
});

test('normalizeTaskContext rejects unsafe paths, unknown fields and oversized rendered context', () => {
  assert.equal(normalizeTaskContext({ relatedFiles: ['../outside.js'] }).ok, false);
  assert.equal(normalizeTaskContext({ relatedFiles: ['/tmp/secret.js'] }).ok, false);
  assert.equal(normalizeTaskContext({ relatedFiles: ['.env'] }).ok, false);
  assert.equal(normalizeTaskContext({ relatedFiles: ['C:\\work\\secret.js'] }).ok, false);
  assert.equal(normalizeTaskContext({ unexpected: 'value' }).ok, false);

  const oversized = {
    findings: Array.from({ length: 5 }, (_, i) => `finding-${i}-` + 'x'.repeat(280)),
    solution: 'solution-' + 'y'.repeat(990),
    evidence: Array.from({ length: 5 }, (_, i) => `evidence-${i}-` + 'z'.repeat(280)),
  };
  const result = normalizeTaskContext(oversized);
  assert.equal(result.ok, false);
  assert.match(result.error, /2400/);
});

test('mergeTaskContext unions findings and files, replaces solution, and stays bounded', () => {
  const first = normalizeTaskContext({
    findings: ['First observation'],
    solution: 'First proposed solution for the task.',
    relatedFiles: ['a.js'],
  }).context;
  const update = normalizeTaskContext({
    findings: ['Second observation'],
    solution: 'Second proposed solution for the task.',
    relatedFiles: ['b.js'],
    relatedTodos: [42],
  }).context;

  const merged = mergeTaskContext(first, update);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.context.findings, ['First observation', 'Second observation']);
  assert.equal(merged.context.solution, 'Second proposed solution for the task.');
  assert.deepEqual(merged.context.relatedFiles, ['a.js', 'b.js']);
  assert.deepEqual(merged.context.relatedTodos, [42]);
});

test('render and summarize include findings, solution and merged related files', () => {
  const context = normalizeTaskContext({
    findings: ['Old identifiers are delisted'],
    solution: 'Use the eleven currently served free models.',
    relatedFiles: ['config/coding_agent.php'],
    evidence: ['verify-models returned ok'],
    constraints: ['No paid fallback'],
  }).context;

  const rendered = renderTaskContext(context, ['docs/KENARI_MODEL.md']);
  assert.match(rendered, /Findings:\n- Old identifiers are delisted/);
  assert.match(rendered, /Solution: Use the eleven currently served free models\./);
  assert.match(rendered, /Related files: config\/coding_agent\.php, docs\/KENARI_MODEL\.md/);
  assert.match(rendered, /Evidence:/);
  assert.match(rendered, /Constraints:/);

  const summary = summarizeTaskContext(context, ['docs/KENARI_MODEL.md']);
  assert.match(summary, /^Task context: 1 finding; solution:/);
  assert.ok(summary.length <= 360);
});

test('start_task and refine_with_ai expose context without making it required', () => {
  const tools = Object.fromEntries(getToolList().map((tool) => [tool.name, tool]));
  assert.ok(tools.start_task.inputSchema.properties.context);
  assert.ok(tools.refine_with_ai.inputSchema.properties.context);
  assert.deepEqual(tools.start_task.inputSchema.required, ['description', 'type', 'definitionOfDone', 'plan']);
  assert.equal(tools.start_task.inputSchema.properties.context.additionalProperties, false);
});

test('refine_with_ai merges structured context and rejects invalid context without mutation', async () => {
  const workflow = {
    state: {
      currentPhase: 'coding',
      workflowTaskId: 'task-1',
      taskDescription: 'Fix checkout',
      taskContext: normalizeTaskContext({ findings: ['Existing finding'], relatedFiles: ['a.js'] }).context,
      plan: [{ id: 'plan-1', text: 'Reproduce failure', status: 'open' }],
      definitionOfDone: [{ id: 'dod-1', text: 'Regression passes', status: 'open', evidence: '', revision: 0 }],
      dodRevision: 0,
      zettly: { todoId: 541 },
    },
    saved: 0,
    async save() { this.saved++; return { verified: true }; },
  };
  const refined = {
    taskId: 'task-1',
    newContext: 'The failure only happens for expired coupons at guest checkout.',
    description: 'Fix checkout rejection for expired coupons while preserving prior behavior.',
    plan: ['Reproduce failure', 'Implement fix', 'Run regression suite'],
    definitionOfDone: ['Regression passes'],
    context: {
      findings: ['Expired coupon path returns a generic error'],
      solution: 'Branch expired-coupon errors before generic checkout failure handling.',
      relatedFiles: ['src/checkout.js'],
    },
  };

  const response = await handleRefineWithAi(refined, workflow);
  assert.equal(response.isError, undefined);
  assert.deepEqual(workflow.state.taskContext.findings, ['Existing finding', 'Expired coupon path returns a generic error']);
  assert.deepEqual(workflow.state.taskContext.relatedFiles, ['a.js', 'src/checkout.js']);
  assert.match(response.content[0].text, /Task context:/);

  const before = structuredClone(workflow.state);
  const invalid = await handleRefineWithAi({ ...refined, newContext: 'Another distinct context for invalid input.', context: { relatedFiles: ['../escape.js'] } }, workflow);
  assert.equal(invalid.isError, true);
  assert.deepEqual(workflow.state, before);
});

test('Zettly sync renders structured context and documentation files into the Todo block', async () => {
  const tasks = new Map();
  const client = {
    async request(method, route, body) {
      if (route === '/todos' && method === 'GET') return { data: [...tasks.values()] };
      if (method === 'GET' && route.startsWith('/todos?filter=')) {
        const filter = route.split('filter=')[1].split('&')[0];
        return { data: [...tasks.values()].filter((todo) => (filter === 'completed' ? todo.is_completed === true : todo.is_completed !== true)) };
      }
      if (route === '/todos' && method === 'POST') {
        const todo = { ...body, id: tasks.size + 1, is_completed: false };
        tasks.set(todo.id, todo);
        return { data: structuredClone(todo) };
      }
      if (route.startsWith('/todos/')) {
        const id = Number(route.split('/').pop());
        const todo = tasks.get(id);
        if (!todo) throw Object.assign(new Error('Zettly HTTP 404'), { status: 404 });
        if (method === 'PATCH') Object.assign(todo, body);
        return { data: structuredClone(todo) };
      }
      throw new Error(`Unexpected mock route ${method} ${route}`);
    },
  };
  const workflow = {
    state: {
      taskDescription: 'Refresh Kenari allowlist',
      taskType: 'bugfix',
      projectDir: '/repo/zettly',
      taskStartedAt: '2026-12-15T00:00:00Z',
      currentPhase: 'coding',
      taskContext: normalizeTaskContext({
        findings: ['Nine configured models were delisted'],
        solution: 'Use only models returned by the live gateway free list.',
        relatedFiles: ['config/coding_agent.php'],
        evidence: ['verify-models initially failed'],
        constraints: ['No paid-model fallback'],
        relatedTodos: [1688],
      }).context,
      documentationFiles: ['docs/KENARI_MODEL.md'],
      definitionOfDone: [{ id: 'dod-1', text: 'Allowlist matches gateway', status: 'open' }],
      plan: [{ id: 'plan-1', text: 'Update allowlist', status: 'open' }],
      zettlyOutbox: [],
    },
    async save() { return { verified: true }; },
  };

  assignWorkflowIdentity(workflow.state, null, {});
  const result = await syncZettlyTask(workflow, { env: { DEVWF_ZETTLY_SYNC: '1' }, client });
  assert.equal(result.ok, true);
  const description = tasks.get(1).description;
  assert.match(description, /<h4>Task context<\/h4>/);
  assert.match(description, /Nine configured models were delisted/);
  assert.match(description, /Solution: Use only models returned/);
  assert.match(description, /Related files: config\/coding_agent\.php, docs\/KENARI_MODEL\.md/);
  assert.match(description, /Related Todos: #1688/);
});
