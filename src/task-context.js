/**
 * @zettly-code DWF-TASK-CONTEXT-001
 * @purpose Provide one bounded, structured task-context contract shared by start_task, refine_with_ai, Zettly sync and status rendering.
 */

const MAX_CONTEXT_CHARS = 2400;
const MAX_FINDINGS = 5;
const MAX_EVIDENCE = 5;
const MAX_CONSTRAINTS = 5;
const MAX_RELATED_FILES = 20;
const MAX_RELATED_TODOS = 10;
const MAX_ITEM_CHARS = 300;
const MAX_SOLUTION_CHARS = 1000;
const MAX_FILE_CHARS = 240;

const SECRET_FILE_RE = /(?:^|\/)\.env$|\.(?:pem|key|p12|pfx)$/i;

/**
 * @zettly-code DWF-TASK-CONTEXT-002
 * @purpose Trim, de-duplicate and bound a list of short context items.
 */
function cleanItems(value, field, maxItems, maxChars) {
  if (value === undefined || value === null) return { ok: true, items: [] };
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list)) return { ok: false, error: `'context.${field}' must be a string or an array of strings.` };
  if (list.length > maxItems) return { ok: false, error: `'context.${field}' accepts at most ${maxItems} items.` };
  const seen = new Set();
  const items = [];
  for (const entry of list) {
    if (typeof entry !== 'string') return { ok: false, error: `'context.${field}' items must be strings.` };
    const text = entry.trim().replace(/\s+/g, ' ');
    if (text.length < 3 || text.length > maxChars) {
      return { ok: false, error: `'context.${field}' items must be 3-${maxChars} characters each.` };
    }
    const key = text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      items.push(text);
    }
  }
  return { ok: true, items };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-003
 * @purpose Normalize related file paths to safe repository-relative references.
 */
function cleanRelatedFiles(value) {
  if (value === undefined || value === null) return { ok: true, items: [] };
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list)) return { ok: false, error: `'context.relatedFiles' must be a string or an array of strings.` };
  if (list.length > MAX_RELATED_FILES) return { ok: false, error: `'context.relatedFiles' accepts at most ${MAX_RELATED_FILES} files.` };
  const seen = new Set();
  const items = [];
  for (const entry of list) {
    if (typeof entry !== 'string') return { ok: false, error: `'context.relatedFiles' items must be strings.` };
    const raw = entry.trim().replace(/\\+/g, '/');
    const path = raw.replace(/^\.\//, '');
    if (
      path.length < 1 ||
      path.length > MAX_FILE_CHARS ||
      path.startsWith('/') ||
      /^[a-zA-Z]:\//.test(path) ||
      path.split('/').includes('..') ||
      SECRET_FILE_RE.test(path)
    ) {
      return { ok: false, error: `'context.relatedFiles' must contain safe repository-relative paths up to ${MAX_FILE_CHARS} characters; absolute paths, parent traversal and secret files are rejected.` };
    }
    const key = path.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      items.push(path);
    }
  }
  return { ok: true, items };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-004
 * @purpose Validate related Todo references without fetching remote content.
 */
function cleanRelatedTodos(value) {
  if (value === undefined || value === null) return { ok: true, items: [] };
  if (!Array.isArray(value)) return { ok: false, error: `'context.relatedTodos' must be an array of positive integers.` };
  if (value.length > MAX_RELATED_TODOS) return { ok: false, error: `'context.relatedTodos' accepts at most ${MAX_RELATED_TODOS} ids.` };
  const items = [];
  for (const entry of value) {
    if (!Number.isSafeInteger(entry) || entry < 1) return { ok: false, error: `'context.relatedTodos' items must be positive integers.` };
    if (!items.includes(entry)) items.push(entry);
  }
  return { ok: true, items };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-005
 * @purpose Render the normalized context as compact, token-bounded plain text.
 */
export function renderTaskContext(context, extraRelatedFiles = []) {
  const files = [...new Set([...(context?.relatedFiles || []), ...(extraRelatedFiles || [])])].slice(0, MAX_RELATED_FILES);
  const lines = [];
  if (context?.findings?.length) lines.push('Findings:', ...context.findings.map((item) => `- ${item}`));
  if (context?.solution) lines.push(`Solution: ${context.solution}`);
  if (files.length) lines.push(`Related files: ${files.join(', ')}`);
  if (context?.evidence?.length) lines.push('Evidence:', ...context.evidence.map((item) => `- ${item}`));
  if (context?.constraints?.length) lines.push('Constraints:', ...context.constraints.map((item) => `- ${item}`));
  if (context?.relatedTodos?.length) lines.push(`Related Todos: ${context.relatedTodos.map((id) => `#${id}`).join(', ')}`);
  return lines.join('\n');
}

/**
 * @zettly-code DWF-TASK-CONTEXT-006
 * @purpose Validate an optional structured task context and enforce the total rendered-size budget.
 */
export function normalizeTaskContext(input) {
  if (input === undefined || input === null) return { ok: true, context: null };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: `'context' must be an object with findings, solution, relatedFiles, evidence, constraints and/or relatedTodos.` };
  }
  const allowed = new Set(['findings', 'solution', 'relatedFiles', 'evidence', 'constraints', 'relatedTodos']);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) return { ok: false, error: `'context' has unsupported field(s): ${unknown.join(', ')}.` };

  const findings = cleanItems(input.findings, 'findings', MAX_FINDINGS, MAX_ITEM_CHARS);
  if (!findings.ok) return findings;
  const evidence = cleanItems(input.evidence, 'evidence', MAX_EVIDENCE, MAX_ITEM_CHARS);
  if (!evidence.ok) return evidence;
  const constraints = cleanItems(input.constraints, 'constraints', MAX_CONSTRAINTS, MAX_ITEM_CHARS);
  if (!constraints.ok) return constraints;
  const relatedFiles = cleanRelatedFiles(input.relatedFiles);
  if (!relatedFiles.ok) return relatedFiles;
  const relatedTodos = cleanRelatedTodos(input.relatedTodos);
  if (!relatedTodos.ok) return relatedTodos;

  let solution = '';
  if (input.solution !== undefined && input.solution !== null) {
    if (typeof input.solution !== 'string') return { ok: false, error: `'context.solution' must be a string.` };
    solution = input.solution.trim().replace(/\s+/g, ' ');
    if (solution.length < 10 || solution.length > MAX_SOLUTION_CHARS) {
      return { ok: false, error: `'context.solution' must be 10-${MAX_SOLUTION_CHARS} characters.` };
    }
  }

  const context = {};
  if (findings.items.length) context.findings = findings.items;
  if (solution) context.solution = solution;
  if (relatedFiles.items.length) context.relatedFiles = relatedFiles.items;
  if (evidence.items.length) context.evidence = evidence.items;
  if (constraints.items.length) context.constraints = constraints.items;
  if (relatedTodos.items.length) context.relatedTodos = relatedTodos.items;
  if (Object.keys(context).length === 0) return { ok: true, context: null };

  if (renderTaskContext(context).length > MAX_CONTEXT_CHARS) {
    return { ok: false, error: `'context' renders to more than ${MAX_CONTEXT_CHARS} characters. Summarize it before retrying.` };
  }
  return { ok: true, context };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-007
 * @purpose Merge a refinement context into the existing task context without duplicating items.
 */
export function mergeTaskContext(existing, update) {
  if (!update) return { ok: true, context: existing || null };
  const merged = {
    ...(existing || {}),
    findings: [...new Set([...(existing?.findings || []), ...(update.findings || [])])].slice(0, MAX_FINDINGS),
    relatedFiles: [...new Set([...(existing?.relatedFiles || []), ...(update.relatedFiles || [])])].slice(0, MAX_RELATED_FILES),
    evidence: [...new Set([...(existing?.evidence || []), ...(update.evidence || [])])].slice(0, MAX_EVIDENCE),
    constraints: [...new Set([...(existing?.constraints || []), ...(update.constraints || [])])].slice(0, MAX_CONSTRAINTS),
    relatedTodos: [...new Set([...(existing?.relatedTodos || []), ...(update.relatedTodos || [])])].slice(0, MAX_RELATED_TODOS),
  };
  if (update.solution) merged.solution = update.solution;
  for (const key of Object.keys(merged)) {
    if (Array.isArray(merged[key]) && merged[key].length === 0) delete merged[key];
  }
  if (Object.keys(merged).length === 0) return { ok: true, context: null };
  if (renderTaskContext(merged).length > MAX_CONTEXT_CHARS) {
    return { ok: false, error: `Combined 'context' renders to more than ${MAX_CONTEXT_CHARS} characters. Summarize earlier context before retrying.` };
  }
  return { ok: true, context: merged };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-008
 * @purpose Produce a short status/chat-pack summary of the structured context.
 */
export function summarizeTaskContext(context, extraRelatedFiles = []) {
  const rendered = renderTaskContext(context, extraRelatedFiles);
  if (!rendered) return '';
  const files = [...new Set([...(context?.relatedFiles || []), ...(extraRelatedFiles || [])])];
  const parts = [];
  const findings = context?.findings?.length || 0;
  if (findings) parts.push(`${findings} finding${findings === 1 ? '' : 's'}`);
  if (context?.solution) parts.push(`solution: ${context.solution.slice(0, 160)}`);
  if (files.length) parts.push(`files: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` (+${files.length - 6})` : ''}`);
  return `Task context: ${parts.join('; ')}`.slice(0, 360);
}

export const TASK_CONTEXT_LIMITS = Object.freeze({
  maxContextChars: MAX_CONTEXT_CHARS,
  maxFindings: MAX_FINDINGS,
  maxEvidence: MAX_EVIDENCE,
  maxConstraints: MAX_CONSTRAINTS,
  maxRelatedFiles: MAX_RELATED_FILES,
  maxRelatedTodos: MAX_RELATED_TODOS,
  maxItemChars: MAX_ITEM_CHARS,
  maxSolutionChars: MAX_SOLUTION_CHARS,
  maxFileChars: MAX_FILE_CHARS,
});
